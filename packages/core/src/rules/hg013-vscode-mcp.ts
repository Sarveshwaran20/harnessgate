import { type Node as JsonNode } from "jsonc-parser";
import { jsonNodeLocation } from "../parsers.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding } from "../types.js";
import type { RuleContext } from "./context.js";

const INPUT_RE = /\$\{input:[^}]+\}/;

function findFirstInputNode(node: JsonNode): JsonNode | undefined {
  if (node.type === "string") {
    return INPUT_RE.test(String(node.value)) ? node : undefined;
  }
  if (node.type === "object" && node.children) {
    for (const prop of node.children) {
      if (prop.type === "property" && prop.children?.[1]) {
        const hit = findFirstInputNode(prop.children[1]);
        if (hit) return hit;
      }
    }
  } else if (node.type === "array" && node.children) {
    for (const child of node.children) {
      const hit = findFirstInputNode(child);
      if (hit) return hit;
    }
  }
  return undefined;
}

export function runHg013(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    if (rel !== ".vscode/mcp.json" && !rel.endsWith("/.vscode/mcp.json")) {
      continue;
    }

    const inputNode = record.json?.ok && record.json.root ? findFirstInputNode(record.json.root) : undefined;
    const hasInput = inputNode !== undefined || INPUT_RE.test(record.file.text);

    findings.push({
      ruleId: "HG-013",
      title: hasInput
        ? "Deprecated .vscode/mcp.json uses ${input:id} prompts"
        : "Deprecated .vscode/mcp.json configuration detected",
      category: "compatibility",
      severity: hasInput ? "medium" : "info",
      confidence: "certain",
      affectedHarnesses: ["copilot"],
      location: inputNode
        ? jsonNodeLocation(rel, record.lineIndex, inputNode, true)
        : record.lineIndex.lineLocation(rel, 1),
      message: hasInput
        ? `${rel} is deprecated (removal February 2027) and uses \${input:id} prompts that are incompatible with cross-harness MCP configs.`
        : `${rel} uses the deprecated .vscode/mcp.json format (scheduled for removal February 2027).`,
      rationale:
        "VS Code Local harness and .vscode/mcp.json are deprecated (removal February 2027). Entries using ${input:id} also break portability with .mcp.json and .github/mcp.json.",
      remediation:
        "Migrate server definitions to .github/mcp.json or .mcp.json using standard environment variable interpolation.",
      evidence: inputNode
        ? sanitizeEvidence(String(inputNode.value))
        : `${rel} present`,
    });
  }

  return findings;
}
