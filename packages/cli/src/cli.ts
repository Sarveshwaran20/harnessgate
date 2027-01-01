import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline/promises";
import {
  CollectorError,
  DEFAULT_MAX_FILE_BYTES,
  RULE_METADATA,
  analyzeFilesAsync,
  collectFiles,
  getMlSessions,
  resolveModelsDir,
  sanitizeText,
  toSarif,
  type Finding,
  type ScanResult,
  type Severity,
} from "@harnessgate/core";
import {
  createTheme,
  formatSeverityBadge,
  renderBoxSection,
  renderLogoBanner,
  type AnsiTheme,
} from "./ui.js";

export const CLI_VERSION = "0.1.0";

export type OutputFormat = "table" | "json" | "sarif";
export type FailOnThreshold = Severity | "none";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  prompt?: (question: string) => Promise<string>;
  isInteractiveTty?: boolean;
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
  deep: boolean;
  noBanner: boolean;
  noColor: boolean;
}

export interface ParsedRulesOptions {
  format: "table" | "json";
  ruleId?: string;
  noBanner: boolean;
  noColor: boolean;
}

export interface ParsedDoctorOptions {
  format: "table" | "json";
  noBanner: boolean;
  noColor: boolean;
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

export function getHelpText(noColor = false, noBanner = false): string {
  const theme = createTheme(noColor);
  const parts: string[] = [];
  if (!noBanner) {
    parts.push(renderLogoBanner(CLI_VERSION, theme));
    parts.push("");
  }
  parts.push(
    [
      "Usage:",
      "  harnessgate                             Launch interactive CLI menu (in terminal)",
      "  harnessgate interactive                 Launch interactive CLI menu",
      "  harnessgate scan [path] [options]       Scan repository AI agent configs",
      "  harnessgate rules [options]             Inspect all static & ONNX-ML rules",
      "  harnessgate doctor [options]            Verify runtime, ONNX models & status",
      "",
      "Scan Options:",
      "  --deep, --vibe                          Scan .env, package.json, CI & source code too",
      "  --format <table|json|sarif>             Output format (default: table)",
      "  --min-severity <level>                  Display filter: info|low|medium|high|critical",
      "  --fail-on <level|none>                  CI failure threshold (default: high)",
      "  --ignore-rule <ID>                      Ignore rule ID (repeatable, e.g. HG-014)",
      "  --max-file-bytes <n>                    Max file size in bytes (default: 2097152)",
      "  --no-inline-suppressions                Ignore harnessgate-disable-next-line comments",
      "  --no-ml                                 Disable offline ONNX ML rules (HG-015..HG-018)",
      "  --no-banner                             Suppress ASCII logo banner",
      "  --no-color                              Disable ANSI colors",
      "  -h, --help                              Show help",
      "  -v, --version                           Show version",
      "",
      "Exit codes:",
      "  0  Clean (threshold not met)",
      "  1  Threshold met (--fail-on)",
      "  2  Invalid flag, unreadable path, or fatal error",
    ].join("\n"),
  );
  return parts.join("\n");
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
  action: "help" | "version" | "scan" | "rules" | "doctor" | "interactive";
  noColor?: boolean;
  noBanner?: boolean;
  options?: ParsedScanOptions;
  rulesOptions?: ParsedRulesOptions;
  doctorOptions?: ParsedDoctorOptions;
} {
  if (argv.length === 0) {
    throw new CliUsageError('Missing command. Run `harnessgate scan [path]`, `harnessgate interactive`, or `--help`.');
  }

  const globalNoColor = argv.includes("--no-color");
  const globalNoBanner = argv.includes("--no-banner");

  if (argv.includes("--help") || argv.includes("-h")) {
    return { action: "help", noColor: globalNoColor, noBanner: globalNoBanner };
  }
  if (argv.includes("--version") || argv.includes("-v")) {
    return { action: "version" };
  }

  const command = argv[0];
  if (command === "interactive" || command === "ui") {
    return { action: "interactive", noColor: globalNoColor, noBanner: globalNoBanner };
  }
  if (command === "rules") {
    let format: "table" | "json" = "table";
    let ruleId: string | undefined;
    let noBanner = false;
    let noColor = false;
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
        case "--no-banner":
          if (arg.includes("=")) throw new CliUsageError("--no-banner does not take a value.");
          noBanner = true;
          break;
        case "--no-color":
          if (arg.includes("=")) throw new CliUsageError("--no-color does not take a value.");
          noColor = true;
          break;
        default:
          throw new CliUsageError(`Unknown flag "${flagName}".`);
      }
    }
    return { action: "rules", rulesOptions: { format, ruleId, noBanner, noColor } };
  }

  if (command === "doctor") {
    let format: "table" | "json" = "table";
    let noBanner = false;
    let noColor = false;
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      const flagName = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
      switch (flagName) {
        case "--format": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--format");
          i = nextIdx;
          if (value !== "table" && value !== "json") {
            throw new CliUsageError(`Invalid --format "${value}" for doctor. Expected table or json.`);
          }
          format = value;
          break;
        }
        case "--no-banner":
          if (arg.includes("=")) throw new CliUsageError("--no-banner does not take a value.");
          noBanner = true;
          break;
        case "--no-color":
          if (arg.includes("=")) throw new CliUsageError("--no-color does not take a value.");
          noColor = true;
          break;
        default:
          throw new CliUsageError(`Unknown flag "${flagName}".`);
      }
    }
    return { action: "doctor", doctorOptions: { format, noBanner, noColor } };
  }

  if (command !== "scan") {
    throw new CliUsageError(`Unknown command "${command}". Expected "scan", "rules", or "doctor".`);
  }

  let targetPath: string | undefined;
  let format: OutputFormat = "table";
  let minSeverity: Severity | undefined;
  let failOn: FailOnThreshold = "high";
  const ignoreRules: string[] = [];
  let maxFileBytes = DEFAULT_MAX_FILE_BYTES;
  let noInlineSuppressions = false;
  let disableMl = false;
  let deep = false;
  let noBanner = false;
  let noColor = false;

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

      case "--no-inline-suppressions":
        if (arg.includes("=")) {
          throw new CliUsageError("--no-inline-suppressions does not take a value.");
        }
        noInlineSuppressions = true;
        break;

      case "--no-ml":
        if (arg.includes("=")) {
          throw new CliUsageError("--no-ml does not take a value.");
        }
        disableMl = true;
        break;

      case "--deep":
      case "--vibe":
        if (arg.includes("=")) {
          throw new CliUsageError(`${flagName} does not take a value.`);
        }
        deep = true;
        break;

      case "--no-banner":
        if (arg.includes("=")) {
          throw new CliUsageError("--no-banner does not take a value.");
        }
        noBanner = true;
        break;

      case "--no-color":
        if (arg.includes("=")) {
          throw new CliUsageError("--no-color does not take a value.");
        }
        noColor = true;
        break;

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
      deep,
      noBanner,
      noColor,
    },
  };
}

function meetsSeverity(severity: Severity, threshold: Severity): boolean {
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[threshold];
}

function formatTable(
  result: ScanResult,
  displayedFindings: Finding[],
  scannedPaths: readonly string[],
  opts: ParsedScanOptions,
  scanMode: "harness" | "project",
  autoFallback: boolean,
  elapsedMs: number,
  theme: AnsiTheme,
): string {
  const lines: string[] = [];

  if (!opts.noBanner) {
    lines.push(renderLogoBanner(CLI_VERSION, theme));
    lines.push("");
  }

  if (autoFallback) {
    lines.push(
      theme.enabled
        ? `${theme.cyan}[INFO]${theme.reset} No CLAUDE.md/AGENTS.md/.mcp.json found — switched to Vibe/Project Scan (.env, package.json, CI & source code).`
        : "[INFO] No CLAUDE.md/AGENTS.md/.mcp.json found — switched to Vibe/Project Scan (.env, package.json, CI & source code).",
    );
    lines.push("");
  }

  if (displayedFindings.length === 0) {
    const cleanMsg = theme.enabled
      ? `${theme.green}${theme.bold}[OK]${theme.reset} No findings matched the display filter.`
      : "[OK] No findings matched the display filter.";
    lines.push(cleanMsg);
  } else {
    for (const f of displayedFindings) {
      const badge = formatSeverityBadge(f.severity, theme);
      const loc = `${f.location.file}:${f.location.line}:${f.location.column}`;
      const supBadge =
        f.suppressed && f.suppression
          ? ` [SUPPRESSED at ${f.suppression.location.file}:${f.suppression.location.line}]`
          : f.suppressed
            ? " [SUPPRESSED]"
            : "";
      const supRendered =
        supBadge && theme.enabled ? `${theme.magenta}${supBadge}${theme.reset}` : supBadge;
      const ruleRendered = theme.enabled ? `${theme.bold}${f.ruleId}${theme.reset}` : f.ruleId;
      const locRendered = theme.enabled ? `${theme.cyan}${loc}${theme.reset}` : loc;

      lines.push(`${badge} ${ruleRendered}  ${locRendered}${supRendered}`);
      lines.push(`  ${sanitizeText(f.message)}`);
      if (f.evidence) {
        const evLabel = theme.enabled ? `${theme.dim}Evidence:${theme.reset}` : "Evidence:";
        lines.push(`  ${evLabel} ${sanitizeText(f.evidence)}`);
      }
      const fixLabel = theme.enabled ? `${theme.green}Fix:${theme.reset}     ` : "Fix:     ";
      lines.push(`  ${fixLabel} ${sanitizeText(f.remediation)}`);
    }
  }

  const totalFindings = result.findings.length;
  const suppressedCount = result.suppressedCount ?? result.findings.filter((f) => f.suppressed).length;
  const activeCount = totalFindings - suppressedCount;

  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of result.findings) {
    counts[f.severity]++;
  }

  const modeLabel = scanMode === "project" ? "Vibe/Project + AI Configs" : "AI Harness Configs";
  const summaryRows = [
    `Target:   ${sanitizeText(opts.targetPath)} (${modeLabel}, ${opts.disableMl ? "Static only" : "Static + ONNX-ML"}) in ${elapsedMs.toFixed(1)} ms`,
    `Severity: critical=${counts.critical}  high=${counts.high}  medium=${counts.medium}  low=${counts.low}  info=${counts.info}`,
    `Summary: scanned ${result.scannedFileCount} file(s), ${totalFindings} finding(s) (${activeCount} active, ${suppressedCount} suppressed), ${result.skippedFiles.length} skipped.`,
  ];

  lines.push("");
  if (scannedPaths.length > 0) {
    const shown = scannedPaths.slice(0, 20).map((p) => `  - ${sanitizeText(p)}`);
    if (scannedPaths.length > 20) {
      shown.push(`  ... and ${scannedPaths.length - 20} more file(s)`);
    }
    lines.push(renderBoxSection(`Scanned Files (${scannedPaths.length})`, shown, theme));
    lines.push("");
  }
  lines.push(renderBoxSection("Scan Summary", summaryRows, theme));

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

async function runDoctor(opts: ParsedDoctorOptions, io: CliIo): Promise<number> {
  const theme = createTheme(opts.noColor);
  const modelsDir = resolveModelsDir();
  const artifactNames = [
    "hg015-prompt-injection.onnx",
    "hg015-vocab.txt",
    "hg016-command-risk.onnx",
    "hg017-secret-obfuscation.onnx",
    "hg017-scaler.json",
    "hg018-permission-escalation.onnx",
    "hg018-scaler.json",
  ];

  const artifacts = artifactNames.map((name) => {
    const full = path.join(modelsDir, name);
    const stat = fs.existsSync(full) ? fs.statSync(full) : undefined;
    return {
      name,
      exists: Boolean(stat),
      sizeBytes: stat ? stat.size : 0,
    };
  });

  let onnxReady = false;
  let loadMs = 0;
  let onnxError: string | undefined;
  const t0 = performance.now();
  try {
    await getMlSessions(modelsDir);
    onnxReady = true;
    loadMs = performance.now() - t0;
  } catch (err) {
    onnxError = err instanceof Error ? err.message : String(err);
  }

  const ruleCount = Object.keys(RULE_METADATA).length;
  const payload = {
    cliVersion: CLI_VERSION,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    ruleCount,
    modelsDir,
    onnxReady,
    onnxLoadMs: Number(loadMs.toFixed(1)),
    onnxError,
    artifacts,
  };

  if (opts.format === "json") {
    io.stdout(JSON.stringify(payload, null, 2));
    return onnxReady ? 0 : 2;
  }

  const out: string[] = [];
  if (!opts.noBanner) {
    out.push(renderLogoBanner(CLI_VERSION, theme));
    out.push("");
  }

  const statusTag = onnxReady
    ? theme.enabled
      ? `${theme.green}${theme.bold}READY${theme.reset}`
      : "READY"
    : theme.enabled
      ? `${theme.red}${theme.bold}ERROR${theme.reset}`
      : "ERROR";

  const envRows = [
    `Node Runtime: ${process.version} (${process.platform}/${process.arch})`,
    `Rule Engine:  ${ruleCount} rules (HG-001..HG-014 + HG-019 static, HG-015..HG-018 ONNX-ML)`,
    `ONNX Runtime: ${statusTag}${onnxReady ? ` (4 sessions loaded in ${loadMs.toFixed(1)} ms)` : ` (${onnxError ?? "unavailable"})`}`,
    `Models Dir:   ${modelsDir}`,
  ];
  out.push(renderBoxSection("HarnessGate Doctor", envRows, theme));
  out.push("");

  const modelRows = artifacts.map((a) => {
    const kb = (a.sizeBytes / 1024).toFixed(1);
    const mark = a.exists ? "[OK]" : "[MISSING]";
    return `${mark} ${a.name.padEnd(36)} ${kb.padStart(10)} KB`;
  });
  out.push(renderBoxSection("Offline ML Artifacts", modelRows, theme));

  io.stdout(out.join("\n"));
  return onnxReady ? 0 : 2;
}

async function defaultPrompt(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

async function runInteractiveWizard(
  io: CliIo,
  noBanner = false,
  noColor = false,
): Promise<number> {
  const theme = createTheme(noColor);
  const ask = io.prompt ?? defaultPrompt;

  if (!noBanner) {
    io.stdout(renderLogoBanner(CLI_VERSION, theme));
    io.stdout("");
  }

  io.stdout(
    renderBoxSection(
      "Interactive Menu",
      [
        "1) Scan any folder or repository (--deep)",
        "2) Scan built-in vulnerable test fixture (fixtures/trojan-unicode-shadow)",
        "3) Scan built-in clean test fixture (fixtures/benign-monorepo)",
        "4) Show all 19 security rules (static + ONNX-ML)",
        "5) Run HarnessGate doctor (check ONNX models & runtime)",
        "6) Exit",
      ],
      theme,
    ),
  );

  const choice = (await ask("Choose an option [1-6] (default 1): ")).trim() || "1";
  const flagArgs = [...(noColor ? ["--no-color"] : []), "--no-banner"];

  switch (choice) {
    case "1": {
      const target = (await ask("Enter repository/folder path to scan [.]: ")).trim() || ".";
      const mlAnswer = (await ask("Enable offline ONNX ML models HG-015..HG-018? [Y/n]: "))
        .trim()
        .toLowerCase();
      const extraFlags = mlAnswer === "n" || mlAnswer === "no" ? ["--no-ml"] : [];
      return runCli(
        ["scan", target, "--deep", "--fail-on", "none", ...extraFlags, ...flagArgs],
        io,
      );
    }
    case "2":
      return runCli(
        ["scan", "fixtures/trojan-unicode-shadow", "--fail-on", "none", ...flagArgs],
        io,
      );
    case "3":
      return runCli(
        ["scan", "fixtures/benign-monorepo", "--fail-on", "none", ...flagArgs],
        io,
      );
    case "4":
      return runCli(["rules", ...flagArgs], io);
    case "5":
      return runCli(["doctor", ...flagArgs], io);
    case "6":
      return 0;
    default:
      io.stderr(`Unknown option "${sanitizeText(choice)}". Expected 1-6.`);
      return 2;
  }
}

export async function runCli(
  argv: string[],
  io: CliIo = {
    stdout: (t) => process.stdout.write(`${t}\n`),
    stderr: (t) => process.stderr.write(`${t}\n`),
  },
): Promise<number> {
  const interactiveTty =
    io.isInteractiveTty ?? (Boolean(process.stdin?.isTTY) && Boolean(process.stdout?.isTTY));
  if (argv.length === 0 && interactiveTty) {
    return runInteractiveWizard(io);
  }

  let parsed: ReturnType<typeof parseCliArgs>;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: ${sanitizeText(message)}`);
    return 2;
  }

  if (parsed.action === "interactive") {
    return runInteractiveWizard(io, Boolean(parsed.noBanner), Boolean(parsed.noColor));
  }

  if (parsed.action === "help") {
    io.stdout(getHelpText(Boolean(parsed.noColor), Boolean(parsed.noBanner)));
    return 0;
  }

  if (parsed.action === "version") {
    io.stdout(CLI_VERSION);
    return 0;
  }

  if (parsed.action === "doctor") {
    return runDoctor(parsed.doctorOptions!, io);
  }

  if (parsed.action === "rules") {
    const rOpts = parsed.rulesOptions!;
    const allRules = Object.values(RULE_METADATA).sort((a, b) => a.id.localeCompare(b.id));
    const filtered = rOpts.ruleId ? allRules.filter((r) => r.id === rOpts.ruleId) : allRules;
    if (rOpts.ruleId && filtered.length === 0) {
      io.stderr(`Error: Unknown rule ID "${sanitizeText(rOpts.ruleId)}".`);
      return 2;
    }

    const mlRules = new Set(["HG-015", "HG-016", "HG-017", "HG-018"]);
    const enriched = filtered.map((r) => ({
      ...r,
      engine: mlRules.has(r.id) ? "onnx-ml" : "deterministic",
    }));

    if (rOpts.format === "json") {
      io.stdout(JSON.stringify(enriched, null, 2));
      return 0;
    }

    const theme = createTheme(rOpts.noColor);
    const lines: string[] = [];
    if (!rOpts.noBanner) {
      lines.push(renderLogoBanner(CLI_VERSION, theme));
      lines.push("");
    }
    const rows: string[] = [];
    for (const r of enriched) {
      const badge = r.engine === "onnx-ml" ? "[ONNX-ML]" : "[STATIC] ";
      const idStr = theme.enabled ? `${theme.bold}${r.id}${theme.reset}` : r.id;
      rows.push(`${idStr}  ${badge}  ${r.defaultLevel.toUpperCase().padEnd(7)}  ${r.name}`);
      rows.push(`        ${r.shortDescription}`);
      if (rOpts.ruleId) {
        rows.push(`        Details: ${r.fullDescription}`);
      }
    }
    lines.push(
      renderBoxSection(
        `HarnessGate Rules Catalog (${enriched.length} rule${enriched.length === 1 ? "" : "s"})`,
        rows,
        theme,
      ),
    );
    io.stdout(lines.join("\n"));
    return 0;
  }

  const opts = parsed.options!;
  const start = performance.now();
  let result: ScanResult;
  let scannedPaths: string[] = [];
  let scanMode: "harness" | "project" = opts.deep ? "project" : "harness";
  let autoFallback = false;
  try {
    let collected = collectFiles(opts.targetPath, {
      maxFileBytes: opts.maxFileBytes,
      mode: scanMode,
    });
    if (!opts.deep && collected.files.length === 0) {
      const projectCollected = collectFiles(opts.targetPath, {
        maxFileBytes: opts.maxFileBytes,
        mode: "project",
      });
      if (projectCollected.files.length > 0 || projectCollected.skippedFiles.length > collected.skippedFiles.length) {
        collected = projectCollected;
        scanMode = "project";
        autoFallback = true;
      }
    }
    scannedPaths = collected.files.map((f) => f.relativePath).sort();
    result = await analyzeFilesAsync(collected.files, {
      maxFileBytes: opts.maxFileBytes,
      ignoreRules: opts.ignoreRules,
      noInlineSuppressions: opts.noInlineSuppressions,
      disableMl: opts.disableMl,
      skippedFiles: collected.skippedFiles,
      scanMode,
    });
  } catch (err) {
    const message =
      err instanceof CollectorError || err instanceof Error ? err.message : String(err);
    io.stderr(`Fatal error: ${sanitizeText(message)}`);
    return 2;
  }
  const elapsedMs = performance.now() - start;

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

  const theme = createTheme(opts.noColor);
  switch (opts.format) {
    case "json":
      io.stdout(JSON.stringify(displayResult, null, 2));
      break;
    case "sarif":
      io.stdout(JSON.stringify(toSarif(displayResult), null, 2));
      break;
    case "table":
      io.stdout(
        formatTable(
          result,
          displayedFindings,
          scannedPaths,
          opts,
          scanMode,
          autoFallback,
          elapsedMs,
          theme,
        ),
      );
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
