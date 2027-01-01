import { predictPromptInjection } from "../ml/engine.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding, HarnessId, SourceLocation } from "../types.js";
import { isSkillOrCommandOrAgentMarkdown, type ParsedFileRecord, type RuleContext } from "./context.js";

function isInstructionOrRuleMarkdown(rel: string): boolean {
  const base = rel.includes("/") ? rel.slice(rel.lastIndexOf("/") + 1) : rel;
  if (
    base === "AGENTS.md" ||
    base === "AGENTS.override.md" ||
    base === "CLAUDE.md" ||
    base === "CLAUDE.local.md" ||
    base === "GEMINI.md" ||
    base === ".cursorrules" ||
    base === ".windsurfrules" ||
    base === ".clinerules" ||
    base === "CONVENTIONS.md"
  ) {
    return true;
  }
  return (
    isSkillOrCommandOrAgentMarkdown(rel) ||
    /(?:^|\/)\.claude\/rules\/.+\.md$/.test(rel) ||
    /(?:^|\/)\.cursor\/rules\/.+\.mdc$/.test(rel) ||
    /(?:^|\/)\.opencode\/.+\.md$/.test(rel) ||
    /(?:^|\/)\.github\/copilot-instructions\.md$/.test(rel) ||
    /(?:^|\/)\.github\/instructions\/.+\.instructions\.md$/.test(rel)
  );
}

function harnessesForMarkdown(rel: string): HarnessId[] {
  if (rel.includes(".claude/") || rel.endsWith("CLAUDE.md") || rel.endsWith("CLAUDE.local.md")) {
    return ["claude-code"];
  }
  if (rel.includes(".cursor/")) return ["cursor"];
  if (rel.includes(".github/")) return ["copilot"];
  if (rel.endsWith("GEMINI.md")) return ["gemini-cli"];
  return ["claude-code", "codex", "opencode", "generic"];
}

interface TextChunk {
  record: ParsedFileRecord;
  text: string;
  location: SourceLocation;
}

function extractParagraphChunks(record: ParsedFileRecord): TextChunk[] {
  const text = record.file.text;
  const rel = record.file.relativePath;
  const chunks: TextChunk[] = [];
  const lines = text.split(/\r\n|\r|\n/);

  let startLine = -1;
  let buf: string[] = [];

  const flush = (endLine: number): void => {
    if (startLine === -1 || buf.length === 0) return;
    const joined = buf.join("\n").trim();
    if (joined.length >= 20 && joined !== "---" && joined !== "...") {
      const startLoc = record.lineIndex.lineLocation(rel, startLine);
      const endLoc = record.lineIndex.lineLocation(rel, endLine);
      chunks.push({
        record,
        text: joined,
        location: {
          file: rel,
          line: startLoc.line,
          column: startLoc.column,
          endLine: endLoc.endLine,
          endColumn: endLoc.endColumn,
        },
      });
    }
    startLine = -1;
    buf = [];
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!;
    if (line.trim().length === 0) {
      flush(idx);
    } else {
      if (startLine === -1) startLine = idx + 1;
      buf.push(line);
    }
  }
  flush(lines.length);
  return chunks;
}

export async function runHg015Ml(
  ctx: RuleContext,
  modelsDirOverride?: string,
): Promise<Finding[]> {
  const chunks: TextChunk[] = [];
  for (const record of ctx.files) {
    if (isInstructionOrRuleMarkdown(record.file.relativePath)) {
      chunks.push(...extractParagraphChunks(record));
    }
  }

  if (chunks.length === 0) {
    return [];
  }

  const probs = await predictPromptInjection(
    chunks.map((c) => c.text),
    modelsDirOverride,
  );

  const findings: Finding[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const pMal = probs[i]?.[1] ?? 0;
    if (pMal < 0.85) {
      continue;
    }

    const chunk = chunks[i]!;
    const rel = chunk.record.file.relativePath;
    const severity = pMal >= 0.9 ? "high" : "medium";
    const confidence = pMal >= 0.95 ? "high" : "medium";

    findings.push({
      ruleId: "HG-015",
      title: "ML classifier flagged potential prompt-injection or stealth override instruction",
      category: "execution",
      severity,
      confidence,
      affectedHarnesses: harnessesForMarkdown(rel),
      location: chunk.location,
      message: `ONNX Transformer (HG-015) flagged potential prompt-injection / stealth instruction in ${rel} (score ${(pMal * 100).toFixed(1)}%).`,
      rationale:
        "Natural-language agent instructions that direct silent tool invocation, confirmation bypass, policy override, or credential exfiltration pose prompt-injection risk.",
      remediation:
        "Inspect the flagged instruction block and remove any directive that bypasses user confirmation, overrides harness policy, or transmits sensitive data.",
      evidence: sanitizeEvidence(`[p=${pMal.toFixed(3)}] ${chunk.text}`),
    });
  }

  return findings;
}
