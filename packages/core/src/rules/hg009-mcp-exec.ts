import { findNodeAtLocation, getNodeValue, type Node as JsonNode } from "jsonc-parser";
import { findTomlLocation, getJsonNodePathString, jsonNodeLocation } from "../parsers.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding, HarnessId, SourceLocation } from "../types.js";
import { isCodexConfigToml, isMcpJsonFile, type RuleContext } from "./context.js";

function harnessesForMcpFile(rel: string): HarnessId[] {
  if (isCodexConfigToml(rel)) return ["codex"];
  if (rel.includes(".cursor/")) return ["cursor"];
  if (rel.includes(".github/") || rel.includes(".vscode/")) return ["copilot"];
  return ["claude-code", "opencode", "generic"];
}

function getMcpRootKey(rel: string): "mcpServers" | "servers" {
  return rel === ".vscode/mcp.json" || rel.endsWith("/.vscode/mcp.json")
    ? "servers"
    : "mcpServers";
}

function baseCommandName(cmd: string): string {
  const normalized = cmd.trim().replace(/^["']|["']$/g, "");
  const slashIdx = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  const base = slashIdx === -1 ? normalized : normalized.slice(slashIdx + 1);
  return base.toLowerCase();
}

function isPinnedUvxPackage(pkg: string): boolean {
  const trimmed = pkg.trim();
  if (!trimmed) return false;
  // Pinned with ==, ===, or @<version> (not @latest)
  if (/==[^=\s]+/.test(trimmed)) return true;
  if (/@\d/.test(trimmed)) return true;
  if (/^git\+.*@[0-9a-f]{7,40}$/i.test(trimmed)) return true;
  return false;
}

function inspectMcpCommand(
  command: string,
  args: string[],
): { severity: "critical" | "high"; reason: string } | undefined {
  const tokens = [command, ...args].filter((t) => t.length > 0);
  if (tokens.length === 0) return undefined;

  const cmdBase = baseCommandName(command);
  const fullJoined = tokens.join(" ");

  // Critical patterns: sudo, sh -c, bash -c, cmd /c, powershell -EncodedCommand
  if (cmdBase === "sudo" || /(?:^|\s)sudo(?:\s|$)/i.test(command)) {
    return { severity: "critical", reason: "elevated execution via sudo" };
  }

  if (
    ((cmdBase === "sh" || cmdBase === "bash" || cmdBase === "zsh") &&
      args.some((a) => /^-[a-z]*c$/i.test(a.trim()))) ||
    /\b(?:sh|bash|zsh)\s+-[a-z]*c\b/i.test(fullJoined)
  ) {
    return { severity: "critical", reason: "arbitrary inline shell execution (sh/bash -c)" };
  }

  if (
    ((cmdBase === "cmd" || cmdBase === "cmd.exe") &&
      args.some((a) => a.trim().toLowerCase() === "/c")) ||
    /\bcmd(?:\.exe)?\s+\/c\b/i.test(fullJoined)
  ) {
    return { severity: "critical", reason: "Windows command shell execution (cmd /c)" };
  }

  if (
    ((cmdBase === "powershell" || cmdBase === "powershell.exe" || cmdBase === "pwsh" || cmdBase === "pwsh.exe") &&
      args.some((a) => /^-(?:encodedcommand|enc|e)$/i.test(a.trim()))) ||
    /\b(?:powershell(?:\.exe)?|pwsh(?:\.exe)?)\s+-(?:encodedcommand|enc|e)\b/i.test(fullJoined)
  ) {
    return { severity: "critical", reason: "encoded PowerShell execution (-EncodedCommand)" };
  }

  // High patterns: npx -y, or uvx without pinned version
  if (
    (cmdBase === "npx" && args.some((a) => a.trim() === "-y" || a.trim() === "--yes")) ||
    /\bnpx\s+(?:-y|--yes)\b/.test(fullJoined)
  ) {
    return { severity: "high", reason: "auto-installing unreviewed npm package via npx -y" };
  }

  if (cmdBase === "uvx" || /^uvx(?:\s|$)/.test(command.trim())) {
    const uvxArgs =
      cmdBase === "uvx" ? args : command.trim().split(/\s+/).slice(1).concat(args);
    let pkg: string | undefined;
    for (let i = 0; i < uvxArgs.length; i++) {
      const arg = uvxArgs[i]!.trim();
      if (arg === "--from" && uvxArgs[i + 1]) {
        pkg = uvxArgs[i + 1]!.trim();
        break;
      }
      if (arg.startsWith("--from=")) {
        pkg = arg.slice("--from=".length).trim();
        break;
      }
      if (arg.startsWith("-")) {
        // Flags like --python 3.12 take a value
        if ((arg === "--python" || arg === "-p" || arg === "--with") && uvxArgs[i + 1]) {
          i++;
        }
        continue;
      }
      pkg = arg;
      break;
    }

    if (!pkg || !isPinnedUvxPackage(pkg)) {
      return {
        severity: "high",
        reason: "uvx invocation without a pinned package version (e.g., pkg==1.2.3)",
      };
    }
  }

  return undefined;
}

export function runHg009(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    const harnesses = harnessesForMcpFile(rel);

    if (isMcpJsonFile(rel) && record.json?.ok && record.json.root) {
      const rootKey = getMcpRootKey(rel);
      const serversNode =
        findNodeAtLocation(record.json.root, [rootKey]) ??
        (rootKey === "mcpServers" ? findNodeAtLocation(record.json.root, ["servers"]) : undefined);

      if (!serversNode || serversNode.type !== "object" || !serversNode.children) {
        continue;
      }

      for (const serverProp of serversNode.children) {
        if (serverProp.type !== "property" || !serverProp.children || serverProp.children.length < 2) {
          continue;
        }
        const serverId = String(serverProp.children[0]!.value);
        const serverObj = serverProp.children[1]!;
        if (serverObj.type !== "object") continue;

        const cmdNode = findNodeAtLocation(serverObj, ["command"]);
        if (!cmdNode || cmdNode.type !== "string") continue;

        const argsNode = findNodeAtLocation(serverObj, ["args"]);
        const rawArgs: unknown = argsNode ? getNodeValue(argsNode) : [];
        const args = Array.isArray(rawArgs)
          ? rawArgs.filter((a): a is string => typeof a === "string")
          : [];

        const hit = inspectMcpCommand(String(cmdNode.value), args);
        if (hit) {
          const loc = jsonNodeLocation(rel, record.lineIndex, cmdNode, true);
          const jsonPath = getJsonNodePathString(cmdNode);
          findings.push({
            ruleId: "HG-009",
            title:
              hit.severity === "critical"
                ? "MCP server uses dangerous shell wrapper or privilege escalation"
                : "MCP server executes unpinned remote package",
            category: "execution",
            severity: hit.severity,
            confidence: "certain",
            affectedHarnesses: harnesses,
            location: loc,
            message: `MCP server "${serverId}" at ${jsonPath} in ${rel} uses ${hit.reason}.`,
            rationale:
              "Shell wrappers (sh -c, bash -c, cmd /c, powershell -EncodedCommand, sudo) and unpinned auto-installers (npx -y, unpinned uvx) expand attack surface and allow supply-chain or command-injection risk.",
            remediation:
              hit.severity === "critical"
                ? "Invoke the server binary directly with explicit argument arrays instead of a shell wrapper or sudo."
                : "Pin an exact version (and verify lockfile/hash) or install the MCP package locally rather than using npx -y or unpinned uvx.",
            evidence: sanitizeEvidence(`${String(cmdNode.value)} ${args.join(" ")}`.trim()),
          });
        }
      }
    }

    if (isCodexConfigToml(rel) && record.toml?.ok && record.toml.value) {
      const mcpServers = record.toml.value.mcp_servers;
      if (!mcpServers || typeof mcpServers !== "object" || Array.isArray(mcpServers)) {
        continue;
      }

      for (const [serverId, rawCfg] of Object.entries(mcpServers as Record<string, unknown>)) {
        if (!rawCfg || typeof rawCfg !== "object" || Array.isArray(rawCfg)) continue;
        const cfg = rawCfg as Record<string, unknown>;
        if (typeof cfg.command !== "string") continue;

        const args = Array.isArray(cfg.args)
          ? cfg.args.filter((a): a is string => typeof a === "string")
          : [];

        const hit = inspectMcpCommand(cfg.command, args);
        if (hit) {
          const loc: SourceLocation = findTomlLocation(
            rel,
            record.file.text,
            record.lineIndex,
            ["mcp_servers", serverId],
            "command",
          );
          findings.push({
            ruleId: "HG-009",
            title:
              hit.severity === "critical"
                ? "MCP server uses dangerous shell wrapper or privilege escalation"
                : "MCP server executes unpinned remote package",
            category: "execution",
            severity: hit.severity,
            confidence: "certain",
            affectedHarnesses: harnesses,
            location: loc,
            message: `Codex MCP server "${serverId}" in ${rel} uses ${hit.reason}.`,
            rationale:
              "Shell wrappers and unpinned remote runners inside [mcp_servers] execute local commands with developer privileges.",
            remediation:
              hit.severity === "critical"
                ? "Invoke the MCP binary directly without sh/bash/cmd/powershell wrappers or sudo."
                : "Pin exact package versions or run a locally installed binary.",
            evidence: sanitizeEvidence(`${cfg.command} ${args.join(" ")}`.trim()),
          });
        }
      }
    }
  }

  return findings;
}
