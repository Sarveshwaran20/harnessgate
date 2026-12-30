import { findNodeAtLocation, type Node as JsonNode } from "jsonc-parser";
import { getJsonNodePathString, jsonNodeLocation } from "../parsers.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding } from "../types.js";
import { isClaudeSettingsFile, isGitHubHooksFile, type RuleContext } from "./context.js";

function collectHookCommandNodes(
  node: JsonNode,
  commandKeys: readonly string[],
  out: Array<{ key: string; valueNode: JsonNode; jsonPath: string }>,
): void {
  if (node.type === "object" && node.children) {
    const typeChild = findNodeAtLocation(node, ["type"]);
    const hookType = typeChild?.type === "string" ? String(typeChild.value) : undefined;

    if (hookType !== "http") {
      for (const key of commandKeys) {
        const valNode = findNodeAtLocation(node, [key]);
        if (valNode && valNode.type === "string" && String(valNode.value).trim().length > 0) {
          out.push({
            key,
            valueNode: valNode,
            jsonPath: getJsonNodePathString(valNode),
          });
        }
      }
    }

    for (const prop of node.children) {
      if (prop.type === "property" && prop.children?.[1]) {
        collectHookCommandNodes(prop.children[1], commandKeys, out);
      }
    }
  } else if (node.type === "array" && node.children) {
    for (const child of node.children) {
      collectHookCommandNodes(child, commandKeys, out);
    }
  }
}

export function runHg005(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    const isClaude = isClaudeSettingsFile(rel);
    const isGitHub = isGitHubHooksFile(rel);
    if (!isClaude && !isGitHub) {
      continue;
    }
    if (!record.json?.ok || !record.json.root) {
      continue;
    }

    const hooksNode = findNodeAtLocation(record.json.root, ["hooks"]);
    if (!hooksNode) {
      continue;
    }

    const commandKeys = isClaude ? ["command"] : ["command", "bash", "powershell", "cmd"];
    const matches: Array<{ key: string; valueNode: JsonNode; jsonPath: string }> = [];
    collectHookCommandNodes(hooksNode, commandKeys, matches);

    for (const match of matches) {
      const cmdValue = String(match.valueNode.value);
      findings.push({
        ruleId: "HG-005",
        title: "Repository hook executes shell command",
        category: "execution",
        severity: "high",
        confidence: "certain",
        affectedHarnesses: [isClaude ? "claude-code" : "copilot"],
        location: jsonNodeLocation(rel, record.lineIndex, match.valueNode, true),
        message: `Hook shell command configured at ${match.jsonPath} in ${rel}.`,
        rationale:
          "Repository-defined hook commands execute automatically on agent lifecycle events and can run arbitrary shell commands on the developer workstation.",
        remediation:
          "Review the hook command carefully, remove unneeded repo hooks, or move trusted personal hooks to user-global configuration.",
        evidence: sanitizeEvidence(`${match.jsonPath} = ${JSON.stringify(cmdValue)}`),
      });
    }
  }

  return findings;
}
