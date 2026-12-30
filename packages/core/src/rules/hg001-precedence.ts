import type { Finding } from "../types.js";
import type { ParsedFileRecord, RuleContext } from "./context.js";

const AGENTS_IMPORT_RE = /(?:^|[\s(`"'])@(?:\.\/)?AGENTS\.md(?=$|[\s)`"',;:])/m;

export function runHg001(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];
  const byDir = new Map<string, { claude?: ParsedFileRecord; agents?: ParsedFileRecord }>();

  for (const record of ctx.files) {
    if (record.baseName !== "CLAUDE.md" && record.baseName !== "AGENTS.md") {
      continue;
    }
    // Only pair directory-level CLAUDE.md with AGENTS.md (not .claude/CLAUDE.md)
    if (record.posixDir === ".claude" || record.posixDir.endsWith("/.claude")) {
      continue;
    }
    const entry = byDir.get(record.posixDir) ?? {};
    if (record.baseName === "CLAUDE.md") {
      entry.claude = record;
    } else {
      entry.agents = record;
    }
    byDir.set(record.posixDir, entry);
  }

  for (const entry of byDir.values()) {
    if (!entry.claude || !entry.agents) {
      continue;
    }
    if (AGENTS_IMPORT_RE.test(entry.claude.file.text)) {
      continue;
    }

    const isTinyClaude = entry.claude.sizeBytes < 50;
    const claudePath = entry.claude.file.relativePath;
    const agentsPath = entry.agents.file.relativePath;

    const message = isTinyClaude
      ? `${claudePath} (${entry.claude.sizeBytes} bytes, under 50 bytes) coexists with ${agentsPath} without importing @AGENTS.md: Claude Code ignores ${agentsPath} completely, while OpenCode prioritizes ${agentsPath} over ${claudePath}.`
      : `${claudePath} and ${agentsPath} coexist in the same directory without importing @AGENTS.md: Claude Code gives precedence to ${claudePath} (ignoring ${agentsPath}), whereas OpenCode gives precedence to ${agentsPath} over ${claudePath}.`;

    findings.push({
      ruleId: "HG-001",
      title: "Conflicting CLAUDE.md and AGENTS.md precedence",
      category: "precedence",
      severity: "medium",
      confidence: "certain",
      affectedHarnesses: ["claude-code", "opencode"],
      location: entry.agents.lineIndex.lineLocation(agentsPath, 1),
      message,
      rationale:
        "Claude Code treats CLAUDE.md as authoritative and does not merge sibling AGENTS.md unless explicitly imported via @AGENTS.md. OpenCode 2.x resolves AGENTS.md ahead of CLAUDE.md, causing divergent agent behavior across harnesses.",
      remediation: `Import @AGENTS.md inside ${claudePath} or consolidate instructions into a single canonical file.`,
      shadowedBy: claudePath,
      evidence: `${claudePath} (${entry.claude.sizeBytes} B) shadows ${agentsPath} in Claude Code; ${agentsPath} shadows ${claudePath} in OpenCode`,
    });
  }

  return findings;
}
