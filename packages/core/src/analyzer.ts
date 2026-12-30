import { DEFAULT_MAX_FILE_BYTES } from "./collector.js";
import { buildHarnessGraph } from "./graph.js";
import { parseFrontmatterSafe, parseJsoncSafe, parseTomlSafe } from "./parsers.js";
import {
  getBaseName,
  getPosixDir,
  isClaudeSettingsFile,
  isCodexAgentToml,
  isCodexConfigToml,
  isGitHubHooksFile,
  isMcpJsonFile,
  isSkillOrCommandOrAgentMarkdown,
  type ParsedFileRecord,
  type RuleContext,
} from "./rules/context.js";
import { CORE_RULES } from "./rules/index.js";
import { applyInlineSuppressions } from "./suppressions.js";
import { LineIndex } from "./text.js";
import type { AnalyzeOptions, FileInput, Finding, ScanResult, Severity, SkippedFile } from "./types.js";

const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

function isMarkdownWithFrontmatterTarget(rel: string): boolean {
  return (
    isSkillOrCommandOrAgentMarkdown(rel) ||
    /(?:^|\/)\.cursor\/rules\/.+\.mdc$/.test(rel) ||
    /(?:^|\/)\.github\/instructions\/.+\.instructions\.md$/.test(rel) ||
    /(?:^|\/)\.claude\/rules\/.+\.md$/.test(rel)
  );
}

/**
 * Pure, deterministic static analyzer with zero filesystem side effects.
 */
export function analyzeFiles(
  files: readonly FileInput[],
  options: AnalyzeOptions = {},
): ScanResult {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const skippedFiles: SkippedFile[] = [...(options.skippedFiles ?? [])];
  const ignoreRules = new Set((options.ignoreRules ?? []).map((r) => r.trim().toUpperCase()));

  const sortedInputs = [...files].sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0,
  );

  const records: ParsedFileRecord[] = [];

  for (const file of sortedInputs) {
    const sizeBytes = file.sizeBytes ?? Buffer.byteLength(file.text, "utf8");
    if (sizeBytes > maxFileBytes) {
      skippedFiles.push({
        relativePath: file.relativePath,
        reason: "exceeds-max-size",
      });
      continue;
    }

    const record: ParsedFileRecord = {
      file,
      posixDir: getPosixDir(file.relativePath),
      baseName: getBaseName(file.relativePath),
      sizeBytes,
      lineIndex: new LineIndex(file.text),
    };

    if (isClaudeSettingsFile(file.relativePath) || isGitHubHooksFile(file.relativePath) || isMcpJsonFile(file.relativePath)) {
      const json = parseJsoncSafe(file.text);
      record.json = json;
      if (!json.ok) {
        skippedFiles.push({
          relativePath: file.relativePath,
          reason: "unparseable-jsonc",
        });
      }
    } else if (isCodexConfigToml(file.relativePath) || isCodexAgentToml(file.relativePath)) {
      const toml = parseTomlSafe(file.text);
      record.toml = toml;
      if (!toml.ok) {
        skippedFiles.push({
          relativePath: file.relativePath,
          reason: "unparseable-toml",
        });
      }
    } else if (isMarkdownWithFrontmatterTarget(file.relativePath)) {
      const fm = parseFrontmatterSafe(file.text);
      record.frontmatter = fm;
      if (fm.hasFrontmatter && !fm.ok) {
        skippedFiles.push({
          relativePath: file.relativePath,
          reason: "unparseable-yaml-frontmatter",
        });
      }
    }

    records.push(record);
  }

  const ctx: RuleContext = {
    files: records,
    skippedFiles,
  };

  let findings: Finding[] = [];
  for (const rule of CORE_RULES) {
    findings.push(...rule(ctx));
  }

  if (!options.noInlineSuppressions) {
    findings = applyInlineSuppressions(records, findings);
  }

  if (ignoreRules.size > 0) {
    findings = findings.filter((f) => !ignoreRules.has(f.ruleId.toUpperCase()));
  }

  findings.sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    if (a.location.file !== b.location.file) {
      return a.location.file < b.location.file ? -1 : 1;
    }
    if (a.location.line !== b.location.line) {
      return a.location.line - b.location.line;
    }
    if (a.location.column !== b.location.column) {
      return a.location.column - b.location.column;
    }
    return a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0;
  });

  const graph = buildHarnessGraph(records, findings);
  const suppressedCount = findings.filter((f) => f.suppressed === true).length;

  return {
    schemaVersion: "1.0.0",
    scannedFileCount: records.length,
    skippedFiles,
    graph,
    findings,
    suppressedCount,
  };
}
