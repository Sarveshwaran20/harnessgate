import { findNodeAtLocation } from "jsonc-parser";
import { getJsonNodePathString, jsonNodeLocation } from "../parsers.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding } from "../types.js";
import type { RuleContext } from "./context.js";

export function runHg012(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    if (rel !== ".mcp.json" && !rel.endsWith("/.mcp.json")) {
      continue;
    }
    if (!record.json?.ok || !record.json.root) {
      continue;
    }

    const serversNode = findNodeAtLocation(record.json.root, ["mcpServers"]);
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

      const urlNode = findNodeAtLocation(serverObj, ["url"]);
      if (!urlNode || urlNode.type !== "string") continue;

      const typeNode = findNodeAtLocation(serverObj, ["type"]);
      const typeVal = typeNode?.type === "string" ? String(typeNode.value) : undefined;
      if (typeVal !== "http" && typeVal !== "sse") {
        findings.push({
          ruleId: "HG-012",
          title: 'URL entry in .mcp.json missing "type": "http" or "sse"',
          category: "compatibility",
          severity: "medium",
          confidence: "certain",
          affectedHarnesses: ["claude-code", "opencode", "generic"],
          location: jsonNodeLocation(rel, record.lineIndex, urlNode, true),
          message: `MCP server "${serverId}" at ${getJsonNodePathString(urlNode)} in ${rel} specifies a URL without "type": "http" or "type": "sse".`,
          rationale:
            'Claude Code .mcp.json requires an explicit "type": "http" or "type": "sse" transport field for remote URL servers; omitting it causes transport resolution errors.',
          remediation: 'Add "type": "http" (or "type": "sse" for legacy SSE endpoints) to the server entry.',
          evidence: sanitizeEvidence(`${serverId}: url=${String(urlNode.value)} (type=${typeVal ?? "missing"})`),
        });
      }
    }
  }

  return findings;
}
