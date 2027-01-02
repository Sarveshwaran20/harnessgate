import { buildAttackChains } from "./attackChains.js";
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
import { CORE_RULES, runHg015Ml, runHg016Ml, runHg017Ml, runHg018Ml } from "./rules/index.js";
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

function buildContext(
  files: readonly FileInput[],
  options: AnalyzeOptions,
): { ctx: RuleContext; records: ParsedFileRecord[]; skippedFiles: SkippedFile[]; ignoreRules: Set<string> } {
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

    if (
      isClaudeSettingsFile(file.relativePath) ||
      isGitHubHooksFile(file.relativePath) ||
      isMcpJsonFile(file.relativePath)
    ) {
      const json = parseJsoncSafe(file.text);
      record.json = json;
      if (!json.ok) {
        skippedFiles.push({
          relativePath: file.relativePath,
          reason: "unparseable-jsonc",
        });
      }
    } else if (record.baseName === "package.json" || record.baseName === "opencode.json" || /(?:^|\/)\.gemini\/settings\.json$/.test(file.relativePath)) {
      const json = parseJsoncSafe(file.text);
      if (json.ok) {
        record.json = json;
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

  return {
    ctx: { files: records, skippedFiles },
    records,
    skippedFiles,
    ignoreRules,
  };
}

function finalizeResult(
  records: ParsedFileRecord[],
  skippedFiles: SkippedFile[],
  findingsInput: Finding[],
  ignoreRules: Set<string>,
  options: AnalyzeOptions,
): ScanResult {
  let findings = options.noInlineSuppressions
    ? findingsInput
    : applyInlineSuppressions(records, findingsInput);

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
  const attackChains = buildAttackChains(findings);
  const suppressedCount = findings.filter((f) => f.suppressed === true).length;

  return {
    schemaVersion: "1.0.0",
    ...(options.scanMode ? { scanMode: options.scanMode } : {}),
    scannedFileCount: records.length,
    skippedFiles,
    graph,
    findings,
    ...(attackChains.length > 0 ? { attackChains } : {}),
    suppressedCount,
  };
}

/**
 * Pure, synchronous static analyzer for deterministic rules HG-001..HG-014.
 */
export function analyzeFiles(
  files: readonly FileInput[],
  options: AnalyzeOptions = {},
): ScanResult {
  const { ctx, records, skippedFiles, ignoreRules } = buildContext(files, options);
  const findings: Finding[] = [];
  for (const rule of CORE_RULES) {
    findings.push(...rule(ctx));
  }
  return finalizeResult(records, skippedFiles, findings, ignoreRules, options);
}

/**
 * Full static + offline ONNX ML/DL analyzer running HG-001..HG-014 plus HG-015..HG-018.
 */
export async function analyzeFilesAsync(
  files: readonly FileInput[],
  options: AnalyzeOptions = {},
): Promise<ScanResult> {
  const { ctx, records, skippedFiles, ignoreRules } = buildContext(files, options);
  const findings: Finding[] = [];
  for (const rule of CORE_RULES) {
    findings.push(...rule(ctx));
  }

  if (!options.disableMl) {
    try {
      const mlFindings = await Promise.all([
        ignoreRules.has("HG-015") ? Promise.resolve([]) : runHg015Ml(ctx, options.modelsDir),
        ignoreRules.has("HG-016") ? Promise.resolve([]) : runHg016Ml(ctx, options.modelsDir),
        ignoreRules.has("HG-017") ? Promise.resolve([]) : runHg017Ml(ctx, options.modelsDir),
        ignoreRules.has("HG-018") ? Promise.resolve([]) : runHg018Ml(ctx, options.modelsDir),
      ]);
      for (const batch of mlFindings) {
        findings.push(...batch);
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      skippedFiles.push({
        relativePath: "(ml-onnx-engine)",
        reason: `ml-unavailable: ${reason}`,
      });
    }
  }

  return finalizeResult(records, skippedFiles, findings, ignoreRules, options);
}
