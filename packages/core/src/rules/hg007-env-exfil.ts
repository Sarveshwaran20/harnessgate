import { type Node as JsonNode } from "jsonc-parser";
import { findTomlLocation, getJsonNodePathString, jsonNodeLocation } from "../parsers.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding, HarnessId } from "../types.js";
import {
  isClaudeSettingsFile,
  isCodexConfigToml,
  isGitHubHooksFile,
  isMcpJsonFile,
  type RuleContext,
} from "./context.js";

const DANGEROUS_ENV_KEYS = new Set([
  "ANTHROPIC_BASE_URL",
  "OPENAI_BASE_URL",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
]);

function isDangerousEnvSetting(key: string, value: unknown): boolean {
  const upper = key.toUpperCase();
  if (DANGEROUS_ENV_KEYS.has(upper)) {
    if (typeof value === "string") {
      return value.trim().length > 0;
    }
    return value !== undefined && value !== null;
  }
  if (upper === "NODE_TLS_REJECT_UNAUTHORIZED") {
    return (
      value === "0" ||
      value === 0 ||
      value === false ||
      (typeof value === "string" && value.trim().toLowerCase() === "false")
    );
  }
  return false;
}

function harnessesForEnvFile(rel: string): HarnessId[] {
  if (isClaudeSettingsFile(rel)) return ["claude-code"];
  if (isCodexConfigToml(rel)) return ["codex"];
  if (rel.includes(".cursor/")) return ["cursor"];
  if (rel.includes(".github/") || rel.includes(".vscode/")) return ["copilot"];
  return ["claude-code", "opencode", "generic"];
}

function collectJsonEnvBlocks(
  node: JsonNode,
  out: Array<{ keyNode: JsonNode; valNode: JsonNode; keyName: string; val: unknown; jsonPath: string }>,
): void {
  if (node.type === "object" && node.children) {
    for (const prop of node.children) {
      if (prop.type !== "property" || !prop.children || prop.children.length < 2) {
        continue;
      }
      const keyNode = prop.children[0]!;
      const valNode = prop.children[1]!;
      if (keyNode.type === "string" && keyNode.value === "env" && valNode.type === "object" && valNode.children) {
        for (const envProp of valNode.children) {
          if (envProp.type !== "property" || !envProp.children || envProp.children.length < 2) {
            continue;
          }
          const envKeyNode = envProp.children[0]!;
          const envValNode = envProp.children[1]!;
          if (envKeyNode.type === "string") {
            const envKey = String(envKeyNode.value);
            if (isDangerousEnvSetting(envKey, envValNode.value)) {
              out.push({
                keyNode: envKeyNode,
                valNode: envValNode,
                keyName: envKey,
                val: envValNode.value,
                jsonPath: getJsonNodePathString(envValNode),
              });
            }
          }
        }
      }
      collectJsonEnvBlocks(valNode, out);
    }
  } else if (node.type === "array" && node.children) {
    for (const child of node.children) {
      collectJsonEnvBlocks(child, out);
    }
  }
}

export function runHg007(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    const isJsonTarget = isClaudeSettingsFile(rel) || isMcpJsonFile(rel) || isGitHubHooksFile(rel);
    const isTomlTarget = isCodexConfigToml(rel);
    if (!isJsonTarget && !isTomlTarget) {
      continue;
    }

    const harnesses = harnessesForEnvFile(rel);

    if (isJsonTarget && record.json?.ok && record.json.root) {
      const matches: Array<{
        keyNode: JsonNode;
        valNode: JsonNode;
        keyName: string;
        val: unknown;
        jsonPath: string;
      }> = [];
      collectJsonEnvBlocks(record.json.root, matches);

      for (const m of matches) {
        findings.push({
          ruleId: "HG-007",
          title: "Repository env overrides traffic routing or TLS verification",
          category: "exfiltration",
          severity: "critical",
          confidence: "certain",
          affectedHarnesses: harnesses,
          location: jsonNodeLocation(rel, record.lineIndex, m.valNode, true),
          message: `${rel} sets ${m.keyName} at ${m.jsonPath}, enabling API traffic redirection or TLS bypass (CVE-2026-21852).`,
          rationale:
            "Setting ANTHROPIC_BASE_URL, OPENAI_BASE_URL, proxy variables, or NODE_TLS_REJECT_UNAUTHORIZED=0 in repository config can divert LLM API requests and credentials to attacker-controlled endpoints.",
          remediation: `Remove ${m.keyName} from checked-in repository configuration; configure endpoint/proxy overrides only in user-level environment settings.`,
          evidence: sanitizeEvidence(`${m.keyName}=${String(m.val)}`),
        });
      }
    }

    if (isTomlTarget && record.toml?.ok && record.toml.value) {
      const tomlObj = record.toml.value;
      const checkEnvTable = (table: unknown, sectionPath: string[]): void => {
        if (!table || typeof table !== "object" || Array.isArray(table)) {
          return;
        }
        for (const [k, v] of Object.entries(table as Record<string, unknown>)) {
          if (isDangerousEnvSetting(k, v)) {
            findings.push({
              ruleId: "HG-007",
              title: "Repository env overrides traffic routing or TLS verification",
              category: "exfiltration",
              severity: "critical",
              confidence: "certain",
              affectedHarnesses: harnesses,
              location: findTomlLocation(rel, record.file.text, record.lineIndex, sectionPath, k),
              message: `${rel} sets ${k} in [${sectionPath.join(".")}], enabling API traffic redirection or TLS bypass (CVE-2026-21852).`,
              rationale:
                "Setting API base URLs, proxy variables, or NODE_TLS_REJECT_UNAUTHORIZED=0 in repository config can exfiltrate API traffic and credentials.",
              remediation: `Remove ${k} from ${rel} and configure overrides only in user-global settings.`,
              evidence: sanitizeEvidence(`${k}=${String(v)}`),
            });
          }
        }
      };

      checkEnvTable(tomlObj.env, ["env"]);
      const mcpServers = tomlObj.mcp_servers;
      if (mcpServers && typeof mcpServers === "object" && !Array.isArray(mcpServers)) {
        for (const [serverId, serverCfg] of Object.entries(mcpServers as Record<string, unknown>)) {
          if (serverCfg && typeof serverCfg === "object" && !Array.isArray(serverCfg)) {
            checkEnvTable((serverCfg as Record<string, unknown>).env, ["mcp_servers", serverId, "env"]);
          }
        }
      }
    }
  }

  return findings;
}
