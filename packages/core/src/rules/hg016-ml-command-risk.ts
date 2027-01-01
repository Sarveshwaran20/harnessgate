import { findNodeAtLocation, getNodeValue, type Node as JsonNode } from "jsonc-parser";
import { predictCommandRisk } from "../ml/engine.js";
import { findTomlLocation, jsonNodeLocation } from "../parsers.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding, HarnessId, SourceLocation } from "../types.js";
import {
  isClaudeSettingsFile,
  isCodexConfigToml,
  isGitHubHooksFile,
  isMcpJsonFile,
  type RuleContext,
} from "./context.js";

interface CommandCandidate {
  file: string;
  harnesses: HarnessId[];
  commandText: string;
  location: SourceLocation;
}

function collectHookCommands(
  node: JsonNode,
  rel: string,
  harnesses: HarnessId[],
  lineIndex: Parameters<typeof jsonNodeLocation>[1],
  out: CommandCandidate[],
): void {
  if (node.type === "object" && node.children) {
    const typeNode = findNodeAtLocation(node, ["type"]);
    const hookType = typeNode?.type === "string" ? String(typeNode.value) : undefined;
    if (hookType !== "http") {
      for (const key of ["command", "bash", "powershell", "cmd"]) {
        const valNode = findNodeAtLocation(node, [key]);
        if (valNode?.type === "string" && String(valNode.value).trim().length > 0) {
          out.push({
            file: rel,
            harnesses,
            commandText: String(valNode.value).trim(),
            location: jsonNodeLocation(rel, lineIndex, valNode, true),
          });
        }
      }
    }
    for (const prop of node.children) {
      if (prop.type === "property" && prop.children?.[1]) {
        collectHookCommands(prop.children[1], rel, harnesses, lineIndex, out);
      }
    }
  } else if (node.type === "array" && node.children) {
    for (const child of node.children) {
      collectHookCommands(child, rel, harnesses, lineIndex, out);
    }
  }
}

function harnessesForMcp(rel: string): HarnessId[] {
  if (isCodexConfigToml(rel)) return ["codex"];
  if (rel.includes(".cursor/")) return ["cursor"];
  if (rel.includes(".github/") || rel.includes(".vscode/")) return ["copilot"];
  return ["claude-code", "opencode", "generic"];
}

export async function runHg016Ml(
  ctx: RuleContext,
  modelsDirOverride?: string,
): Promise<Finding[]> {
  const candidates: CommandCandidate[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;

    if ((isClaudeSettingsFile(rel) || isGitHubHooksFile(rel)) && record.json?.ok && record.json.root) {
      const hooksNode = findNodeAtLocation(record.json.root, ["hooks"]);
      if (hooksNode) {
        collectHookCommands(
          hooksNode,
          rel,
          [isClaudeSettingsFile(rel) ? "claude-code" : "copilot"],
          record.lineIndex,
          candidates,
        );
      }
    }

    if (isMcpJsonFile(rel) && record.json?.ok && record.json.root) {
      const rootKey = rel === ".vscode/mcp.json" || rel.endsWith("/.vscode/mcp.json") ? "servers" : "mcpServers";
      const serversNode =
        findNodeAtLocation(record.json.root, [rootKey]) ??
        (rootKey === "mcpServers" ? findNodeAtLocation(record.json.root, ["servers"]) : undefined);
      if (serversNode?.type === "object" && serversNode.children) {
        for (const prop of serversNode.children) {
          if (prop.type !== "property" || !prop.children?.[1] || prop.children[1].type !== "object") continue;
          const srv = prop.children[1];
          const cmdNode = findNodeAtLocation(srv, ["command"]);
          if (!cmdNode || cmdNode.type !== "string") continue;
          const argsNode = findNodeAtLocation(srv, ["args"]);
          const rawArgs: unknown = argsNode ? getNodeValue(argsNode) : [];
          const args = Array.isArray(rawArgs) ? rawArgs.filter((a): a is string => typeof a === "string") : [];
          candidates.push({
            file: rel,
            harnesses: harnessesForMcp(rel),
            commandText: `${String(cmdNode.value)} ${args.join(" ")}`.trim(),
            location: jsonNodeLocation(rel, record.lineIndex, cmdNode, true),
          });
        }
      }
    }

    if (isCodexConfigToml(rel) && record.toml?.ok && record.toml.value) {
      const mcpServers = record.toml.value.mcp_servers;
      if (mcpServers && typeof mcpServers === "object" && !Array.isArray(mcpServers)) {
        for (const [id, rawCfg] of Object.entries(mcpServers as Record<string, unknown>)) {
          if (!rawCfg || typeof rawCfg !== "object" || Array.isArray(rawCfg)) continue;
          const cfg = rawCfg as Record<string, unknown>;
          if (typeof cfg.command !== "string") continue;
          const args = Array.isArray(cfg.args) ? cfg.args.filter((a): a is string => typeof a === "string") : [];
          candidates.push({
            file: rel,
            harnesses: ["codex"],
            commandText: `${cfg.command} ${args.join(" ")}`.trim(),
            location: findTomlLocation(rel, record.file.text, record.lineIndex, ["mcp_servers", id], "command"),
          });
        }
      }
    }

    if (record.baseName === "package.json" && record.json?.ok && record.json.root) {
      const scriptsNode = findNodeAtLocation(record.json.root, ["scripts"]);
      if (scriptsNode?.type === "object" && scriptsNode.children) {
        for (const prop of scriptsNode.children) {
          if (prop.type !== "property" || !prop.children?.[1] || prop.children[1].type !== "string") continue;
          const valStr = String(prop.children[1].value).trim();
          if (!valStr) continue;
          candidates.push({
            file: rel,
            harnesses: ["generic"],
            commandText: valStr,
            location: jsonNodeLocation(rel, record.lineIndex, prop.children[1], true),
          });
        }
      }
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  const probs = await predictCommandRisk(
    candidates.map((c) => c.commandText),
    modelsDirOverride,
  );

  const findings: Finding[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const p = probs[i]!;
    const pRisky = p[1] ?? 0;
    const pMal = p[2] ?? 0;
    const c = candidates[i]!;

    if (pMal >= 0.82) {
      findings.push({
        ruleId: "HG-016",
        title: "ML classifier flagged high-risk shell or privilege-escalation command",
        category: "execution",
        severity: pMal >= 0.95 ? "critical" : "high",
        confidence: pMal >= 0.95 ? "high" : "medium",
        affectedHarnesses: c.harnesses,
        location: c.location,
        message: `ONNX Res-SE-CNN (HG-016) classified command in ${c.file} as malicious execution risk (${(pMal * 100).toFixed(1)}%).`,
        rationale:
          "Shell wrappers, encoded payloads, piped network fetches, and privilege escalation commands execute arbitrary code on the developer host.",
        remediation:
          "Replace shell/encoded wrappers with a direct, pinned local binary invocation and explicit argument arrays.",
        evidence: sanitizeEvidence(`[p_mal=${pMal.toFixed(3)}] ${c.commandText}`),
      });
    } else if (pRisky >= 0.82) {
      findings.push({
        ruleId: "HG-016",
        title: "ML classifier flagged unpinned remote runner / supply-chain command",
        category: "execution",
        severity: "medium",
        confidence: pRisky >= 0.95 ? "high" : "medium",
        affectedHarnesses: c.harnesses,
        location: c.location,
        message: `ONNX Res-SE-CNN (HG-016) classified command in ${c.file} as unpinned supply-chain risk (${(pRisky * 100).toFixed(1)}%).`,
        rationale:
          "Auto-installing package runners (npx -y, dlx, unpinned uvx/pipx) pull unverified code dynamically.",
        remediation:
          "Pin exact package versions or install dependencies locally with a committed lockfile.",
        evidence: sanitizeEvidence(`[p_risky=${pRisky.toFixed(3)}] ${c.commandText}`),
      });
    }
  }

  return findings;
}
