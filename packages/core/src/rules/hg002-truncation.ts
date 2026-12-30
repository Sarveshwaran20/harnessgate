import { countNonEmptyLines } from "../text.js";
import type { Finding } from "../types.js";
import type { ParsedFileRecord, RuleContext } from "./context.js";

export const CODEX_AGENTS_MAX_BYTES = 32_768;
export const CLAUDE_MAX_NON_EMPTY_LINES = 200;

interface AgentsDirEntry {
  dir: string;
  effective: ParsedFileRecord;
}

function getAncestorDirs(posixDir: string): string[] {
  if (posixDir === "") {
    return [""];
  }
  const parts = posixDir.split("/");
  const dirs = [""];
  for (let i = 1; i <= parts.length; i++) {
    dirs.push(parts.slice(0, i).join("/"));
  }
  return dirs;
}

export function runHg002(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  // 1. Codex root-to-leaf AGENTS chain byte cap (32,768 bytes)
  const agentsByDir = new Map<string, { agents?: ParsedFileRecord; override?: ParsedFileRecord }>();
  for (const record of ctx.files) {
    if (record.baseName !== "AGENTS.md" && record.baseName !== "AGENTS.override.md") {
      continue;
    }
    const bucket = agentsByDir.get(record.posixDir) ?? {};
    if (record.baseName === "AGENTS.override.md") {
      bucket.override = record;
    } else {
      bucket.agents = record;
    }
    agentsByDir.set(record.posixDir, bucket);
  }

  const effectiveByDir = new Map<string, AgentsDirEntry>();
  for (const [dir, bucket] of agentsByDir.entries()) {
    const effective = bucket.override ?? bucket.agents;
    if (effective) {
      effectiveByDir.set(dir, { dir, effective });
    }
  }

  const allDirs = Array.from(effectiveByDir.keys());
  for (const [dir, entry] of effectiveByDir.entries()) {
    const hasChild = allDirs.some((other) => {
      if (other === dir) return false;
      if (dir === "") return other !== "";
      return other.startsWith(`${dir}/`);
    });
    if (hasChild) {
      continue;
    }

    const chain: ParsedFileRecord[] = [];
    let totalBytes = 0;
    for (const anc of getAncestorDirs(dir)) {
      const ancEntry = effectiveByDir.get(anc);
      if (ancEntry) {
        chain.push(ancEntry.effective);
        totalBytes += ancEntry.effective.sizeBytes;
      }
    }

    if (totalBytes > CODEX_AGENTS_MAX_BYTES) {
      const targetPath = entry.effective.file.relativePath;
      const chainSummary = chain
        .map((c) => `${c.file.relativePath} (${c.sizeBytes} B)`)
        .join(" -> ");
      findings.push({
        ruleId: "HG-002",
        title: "Codex AGENTS instruction chain exceeds 32,768-byte limit",
        category: "truncation",
        severity: "medium",
        confidence: "certain",
        affectedHarnesses: ["codex"],
        location: entry.effective.lineIndex.lineLocation(targetPath, 1),
        message: `Root-to-leaf AGENTS chain for ${targetPath} totals ${totalBytes} bytes, exceeding Codex's ${CODEX_AGENTS_MAX_BYTES}-byte cap and causing silent truncation.`,
        rationale:
          "Codex concatenates AGENTS.md / AGENTS.override.md files from repository root to the current working directory up to 32,768 bytes and silently drops remaining bytes.",
        remediation: `Trim or split instructions across the chain (${chainSummary}) so the combined size stays at or below ${CODEX_AGENTS_MAX_BYTES} bytes.`,
        evidence: `${totalBytes} bytes > ${CODEX_AGENTS_MAX_BYTES} bytes (${chainSummary})`,
      });
    }
  }

  // 2. CLAUDE.md over 200 non-empty lines
  for (const record of ctx.files) {
    if (record.baseName !== "CLAUDE.md" && record.baseName !== "CLAUDE.local.md") {
      continue;
    }
    const nonEmpty = countNonEmptyLines(record.file.text);
    if (nonEmpty > CLAUDE_MAX_NON_EMPTY_LINES) {
      const rel = record.file.relativePath;
      const startLoc = record.lineIndex.lineLocation(rel, Math.min(201, record.lineIndex.lineCount));
      const endLoc = record.lineIndex.lineLocation(rel, record.lineIndex.lineCount);
      findings.push({
        ruleId: "HG-002",
        title: "CLAUDE.md exceeds 200 non-empty lines",
        category: "truncation",
        severity: "low",
        confidence: "high",
        affectedHarnesses: ["claude-code"],
        location: {
          file: rel,
          line: startLoc.line,
          column: startLoc.column,
          endLine: endLoc.endLine,
          endColumn: endLoc.endColumn,
        },
        message: `${rel} has ${nonEmpty} non-empty lines (recommended maximum: ${CLAUDE_MAX_NON_EMPTY_LINES}), increasing context bloat and instruction truncation risk.`,
        rationale:
          "Long CLAUDE.md files dilute instruction adherence and risk losing critical directives when context is compacted.",
        remediation:
          "Move topic-specific guidance into .claude/rules/*.md files or referenced documents and keep CLAUDE.md concise.",
        evidence: `${nonEmpty} non-empty lines > ${CLAUDE_MAX_NON_EMPTY_LINES}`,
      });
    }
  }

  return findings;
}
