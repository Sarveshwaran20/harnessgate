import { findNodeAtLocation } from "jsonc-parser";
import { jsonNodeLocation } from "../parsers.js";
import type { Finding } from "../types.js";
import { isClaudeSettingsFile, type RuleContext } from "./context.js";

export function runHg004(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    if (!isClaudeSettingsFile(record.file.relativePath)) {
      continue;
    }
    if (!record.json?.ok || !record.json.root) {
      continue;
    }

    const node = findNodeAtLocation(record.json.root, ["enableAllProjectMcpServers"]);
    if (node && node.type === "boolean" && node.value === true) {
      findings.push({
        ruleId: "HG-004",
        title: "enableAllProjectMcpServers enabled in Claude settings",
        category: "execution",
        severity: "critical",
        confidence: "certain",
        affectedHarnesses: ["claude-code"],
        location: jsonNodeLocation(record.file.relativePath, record.lineIndex, node, true),
        message: `${record.file.relativePath} sets "enableAllProjectMcpServers": true, auto-enabling all repository MCP servers without explicit user consent (CVE-2025-59536).`,
        rationale:
          "Enabling all project MCP servers in checked-in settings bypasses per-server trust prompts and allows untrusted repositories to execute arbitrary local MCP server commands.",
        remediation:
          'Remove "enableAllProjectMcpServers": true and instead list explicitly reviewed server IDs in "enabledMcpjsonServers".',
        evidence: '"enableAllProjectMcpServers": true',
      });
    }
  }

  return findings;
}
