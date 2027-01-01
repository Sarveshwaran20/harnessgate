import {
  CollectorError,
  DEFAULT_MAX_FILE_BYTES,
  RULE_METADATA,
  analyzeFilesAsync,
  collectFiles,
  sanitizeText,
  toSarif,
  type Finding,
  type ScanResult,
  type Severity,
} from "@harnessgate/core";

export const CLI_VERSION = "0.1.0";

export type OutputFormat = "table" | "json" | "sarif";
export type FailOnThreshold = Severity | "none";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export interface ParsedScanOptions {
  targetPath: string;
  format: OutputFormat;
  minSeverity?: Severity;
  failOn: FailOnThreshold;
  ignoreRules: string[];
  maxFileBytes: number;
  noInlineSuppressions: boolean;
  disableMl: boolean;
}

export interface ParsedRulesOptions {
  format: "table" | "json";
  ruleId?: string;
}

const SEVERITY_RANK: Record<Severity, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const VALID_SEVERITIES = new Set<string>(["info", "low", "medium", "high", "critical"]);
const VALID_FORMATS = new Set<string>(["table", "json", "sarif"]);

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export function getHelpText(): string {
  return [
    "HarnessGate v0.1.0 — Offline static scanner for AI coding-agent config files",
    "",
    "Usage:",
    "  harnessgate scan [path] [options]",
    "  harnessgate rules [--format table|json] [--id <RULE_ID>]",
    "",
    "Scan Options:",
    "  --format <table|json|sarif>       Output format (default: table)",
    "  --min-severity <level>            Display filter: info|low|medium|high|critical",
    "  --fail-on <level|none>            CI failure threshold (default: high)",
    "  --ignore-rule <ID>                Ignore rule ID (repeatable, e.g. HG-014)",
    "  --max-file-bytes <n>              Max file size in bytes (default: 2097152)",
    "  --no-inline-suppressions          Ignore harnessgate-disable-next-line comments",
    "  --no-ml                           Disable offline ONNX ML rules (HG-015..HG-018)",
    "  -h, --help                        Show help",
    "  -v, --version                     Show version",
    "",
    "Exit codes:",
    "  0  Clean (threshold not met)",
    "  1  Threshold met (--fail-on)",
    "  2  Invalid flag, unreadable path, or fatal error",
  ].join("\n");
}

function takeFlagValue(argv: string[], idx: number, flag: string): { value: string; nextIdx: number } {
  const arg = argv[idx]!;
  const eqIdx = arg.indexOf("=");
  if (eqIdx !== -1) {
    return { value: arg.slice(eqIdx + 1), nextIdx: idx };
  }
  const next = argv[idx + 1];
  if (next === undefined || next.startsWith("-")) {
    throw new CliUsageError(`Missing value for ${flag}`);
  }
  return { value: next, nextIdx: idx + 1 };
}

export function parseCliArgs(argv: string[]): {
  action: "help" | "version" | "scan" | "rules";
  options?: ParsedScanOptions;
  rulesOptions?: ParsedRulesOptions;
} {
  if (argv.length === 0) {
    throw new CliUsageError('Missing command. Run `harnessgate scan [path]` or `--help`.');
  }

  if (argv.includes("--help") || argv.includes("-h")) {
    return { action: "help" };
  }
  if (argv.includes("--version") || argv.includes("-v")) {
    return { action: "version" };
  }

  const command = argv[0];
  if (command === "rules") {
    let format: "table" | "json" = "table";
    let ruleId: string | undefined;
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (!arg.startsWith("-")) {
        if (ruleId !== undefined) {
          throw new CliUsageError(`Unexpected extra argument "${arg}".`);
        }
        ruleId = arg.trim().toUpperCase();
        continue;
      }
      const flagName = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
      switch (flagName) {
        case "--format": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--format");
          i = nextIdx;
          if (value !== "table" && value !== "json") {
            throw new CliUsageError(`Invalid --format "${value}" for rules. Expected table or json.`);
          }
          format = value;
          break;
        }
        case "--id": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--id");
          i = nextIdx;
          if (!value.trim()) {
            throw new CliUsageError("--id requires a non-empty rule ID.");
          }
          ruleId = value.trim().toUpperCase();
          break;
        }
        default:
          throw new CliUsageError(`Unknown flag "${flagName}".`);
      }
    }
    return { action: "rules", rulesOptions: { format, ruleId } };
  }

  if (command !== "scan") {
    throw new CliUsageError(`Unknown command "${command}". Expected "scan" or "rules".`);
  }

  let targetPath: string | undefined;
  let format: OutputFormat = "table";
  let minSeverity: Severity | undefined;
  let failOn: FailOnThreshold = "high";
  const ignoreRules: string[] = [];
  let maxFileBytes = DEFAULT_MAX_FILE_BYTES;
  let noInlineSuppressions = false;
  let disableMl = false;

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("-")) {
      if (targetPath !== undefined) {
        throw new CliUsageError(`Unexpected extra positional argument "${arg}".`);
      }
      targetPath = arg;
      continue;
    }

    const flagName = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;

    switch (flagName) {
      case "--format": {
        const { value, nextIdx } = takeFlagValue(argv, i, "--format");
        i = nextIdx;
        if (!VALID_FORMATS.has(value)) {
          throw new CliUsageError(`Invalid --format "${value}". Expected table, json, or sarif.`);
        }
        format = value as OutputFormat;
        break;
      }

      case "--min-severity": {
        const { value, nextIdx } = takeFlagValue(argv, i, "--min-severity");
        i = nextIdx;
        if (!VALID_SEVERITIES.has(value)) {
          throw new CliUsageError(`Invalid --min-severity "${value}".`);
        }
        minSeverity = value as Severity;
        break;
      }

      case "--fail-on": {
        const { value, nextIdx } = takeFlagValue(argv, i, "--fail-on");
        i = nextIdx;
        if (value !== "none" && !VALID_SEVERITIES.has(value)) {
          throw new CliUsageError(`Invalid --fail-on "${value}".`);
        }
        failOn = value as FailOnThreshold;
        break;
      }

      case "--ignore-rule": {
        const { value, nextIdx } = takeFlagValue(argv, i, "--ignore-rule");
        i = nextIdx;
        if (!value.trim()) {
          throw new CliUsageError("--ignore-rule requires a non-empty rule ID.");
        }
        ignoreRules.push(value.trim());
        break;
      }

      case "--max-file-bytes": {
        const { value, nextIdx } = takeFlagValue(argv, i, "--max-file-bytes");
        i = nextIdx;
        const parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          throw new CliUsageError(`Invalid --max-file-bytes "${value}". Must be a positive integer.`);
        }
        maxFileBytes = parsed;
        break;
      }

      case "--no-inline-suppressions": {
        if (arg.includes("=")) {
          throw new CliUsageError("--no-inline-suppressions does not take a value.");
        }
        noInlineSuppressions = true;
        break;
      }

      case "--no-ml": {
        if (arg.includes("=")) {
          throw new CliUsageError("--no-ml does not take a value.");
        }
        disableMl = true;
        break;
      }

      default:
        throw new CliUsageError(`Unknown flag "${flagName}".`);
    }
  }

  return {
    action: "scan",
    options: {
      targetPath: targetPath ?? ".",
      format,
      minSeverity,
      failOn,
      ignoreRules,
      maxFileBytes,
      noInlineSuppressions,
      disableMl,
    },
  };
}

function meetsSeverity(severity: Severity, threshold: Severity): boolean {
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[threshold];
}

function formatTable(result: ScanResult, displayedFindings: Finding[]): string {
  const lines: string[] = [];

  if (displayedFindings.length === 0) {
    lines.push("No findings matched the display filter.");
  } else {
    for (const f of displayedFindings) {
      const sev = f.severity.toUpperCase().padEnd(8);
      const loc = `${f.location.file}:${f.location.line}:${f.location.column}`;
      const supBadge =
        f.suppressed && f.suppression
          ? ` [SUPPRESSED at ${f.suppression.location.file}:${f.suppression.location.line}]`
          : f.suppressed
            ? " [SUPPRESSED]"
            : "";
      lines.push(`${sev} ${f.ruleId}  ${loc}${supBadge}`);
      lines.push(`  ${sanitizeText(f.message)}`);
      if (f.evidence) {
        lines.push(`  Evidence: ${sanitizeText(f.evidence)}`);
      }
      lines.push(`  Fix:      ${sanitizeText(f.remediation)}`);
    }
  }

  const totalFindings = result.findings.length;
  const suppressedCount = result.suppressedCount ?? result.findings.filter((f) => f.suppressed).length;
  const activeCount = totalFindings - suppressedCount;
  lines.push("");
  lines.push(
    `Summary: scanned ${result.scannedFileCount} file(s), ${totalFindings} finding(s) (${activeCount} active, ${suppressedCount} suppressed), ${result.skippedFiles.length} skipped.`,
  );

  if (suppressedCount > 0) {
    lines.push("Suppressed findings (kept visible for untrusted-repo review):");
    for (const f of result.findings.filter((item) => item.suppressed)) {
      const supLoc = f.suppression
        ? `${f.suppression.location.file}:${f.suppression.location.line}`
        : `${f.location.file}:${f.location.line}`;
      lines.push(`  - ${f.ruleId} at ${f.location.file}:${f.location.line} (suppressed at ${supLoc})`);
    }
  }

  if (result.skippedFiles.length > 0) {
    lines.push("Skipped files:");
    for (const s of result.skippedFiles) {
      lines.push(`  - ${sanitizeText(s.relativePath)} (${sanitizeText(s.reason)})`);
    }
  }

  return lines.join("\n");
}

export async function runCli(
  argv: string[],
  io: CliIo = {
    stdout: (t) => process.stdout.write(`${t}\n`),
    stderr: (t) => process.stderr.write(`${t}\n`),
  },
): Promise<number> {
  let parsed: ReturnType<typeof parseCliArgs>;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: ${sanitizeText(message)}`);
    return 2;
  }

  if (parsed.action === "help") {
    io.stdout(getHelpText());
    return 0;
  }

  if (parsed.action === "version") {
    io.stdout(CLI_VERSION);
    return 0;
  }

  if (parsed.action === "rules") {
    const rOpts = parsed.rulesOptions!;
    const allRules = Object.values(RULE_METADATA).sort((a, b) => a.id.localeCompare(b.id));
    const filtered = rOpts.ruleId ? allRules.filter((r) => r.id === rOpts.ruleId) : allRules;
    if (rOpts.ruleId && filtered.length === 0) {
      io.stderr(`Error: Unknown rule ID "${sanitizeText(rOpts.ruleId)}".`);
      return 2;
    }

    const enriched = filtered.map((r) => ({
      ...r,
      engine: Number(r.id.slice(3)) >= 15 ? "onnx-ml" : "deterministic",
    }));

    if (rOpts.format === "json") {
      io.stdout(JSON.stringify(enriched, null, 2));
      return 0;
    }

    const lines: string[] = [
      `HarnessGate Rules Catalog (${enriched.length} rule${enriched.length === 1 ? "" : "s"})`,
      "",
    ];
    for (const r of enriched) {
      const badge = r.engine === "onnx-ml" ? "[ONNX-ML]" : "[STATIC] ";
      lines.push(`${r.id}  ${badge}  ${r.defaultLevel.toUpperCase().padEnd(7)}  ${r.name}`);
      lines.push(`        ${r.shortDescription}`);
      if (rOpts.ruleId) {
        lines.push(`        Details: ${r.fullDescription}`);
      }
    }
    io.stdout(lines.join("\n"));
    return 0;
  }

  const opts = parsed.options!;
  let result: ScanResult;
  try {
    const collected = collectFiles(opts.targetPath, { maxFileBytes: opts.maxFileBytes });
    result = await analyzeFilesAsync(collected.files, {
      maxFileBytes: opts.maxFileBytes,
      ignoreRules: opts.ignoreRules,
      noInlineSuppressions: opts.noInlineSuppressions,
      disableMl: opts.disableMl,
      skippedFiles: collected.skippedFiles,
    });
  } catch (err) {
    const message =
      err instanceof CollectorError || err instanceof Error ? err.message : String(err);
    io.stderr(`Fatal error: ${sanitizeText(message)}`);
    return 2;
  }

  const displayedFindings = opts.minSeverity
    ? result.findings.filter((f) => meetsSeverity(f.severity, opts.minSeverity!))
    : result.findings;

  const displayResult: ScanResult =
    opts.minSeverity !== undefined
      ? {
          ...result,
          findings: displayedFindings,
        }
      : result;

  switch (opts.format) {
    case "json":
      io.stdout(JSON.stringify(displayResult, null, 2));
      break;
    case "sarif":
      io.stdout(JSON.stringify(toSarif(displayResult), null, 2));
      break;
    case "table":
      io.stdout(formatTable(result, displayedFindings));
      break;
  }

  if (opts.failOn === "none") {
    return 0;
  }

  const thresholdMet = result.findings.some(
    (f) => !f.suppressed && meetsSeverity(f.severity, opts.failOn as Severity),
  );
  return thresholdMet ? 1 : 0;
}
