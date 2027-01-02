import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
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
} from "@sentinelx/core";
import {
  applyApprovedAiProposals,
  generateAiFixProposals,
  undoLastAiPatch,
} from "./aiFixer.js";
import {
  collectGitDiffScope,
  filterDiffScanResult,
  type GitDiffScope,
} from "./diff.js";
import { getGuardStatus, installPreCommitGuard, removePreCommitGuard } from "./guard.js";
import { renderHtmlReport, renderMarkdownReport } from "./report.js";
import { runWatchMode, type WatchOptions } from "./watch.js";
import {
  cloneGithubRepo,
  detectOsFolderPicker,
  discoverLocalFolders,
  isDirectGithubTarget,
  listGithubRepos,
  openOsFolderPicker,
  parseGithubRepoSpec,
} from "./sourceAccess.js";
import {
  animateLogoReveal,
  createTheme,
  formatBytes,
  formatSeverityBadge,
  renderBar,
  renderBoxSection,
  renderCleanMenu,
  renderLogoBanner,
  runWithAsciiAnimation,
  type AnsiTheme,
} from "./ui.js";

export const CLI_VERSION = "0.1.0";

export type OutputFormat = "table" | "json" | "sarif" | "html" | "md";
export type FailOnThreshold = Severity | "none";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  prompt?: (question: string) => Promise<string>;
  isInteractiveTty?: boolean;
}

export interface ParsedScanOptions {
  targetPath: string;
  githubRepo?: string | undefined;
  yes?: boolean | undefined;
  displayTarget?: string | undefined;
  format: OutputFormat;
  outFile?: string | undefined;
  minSeverity?: Severity | undefined;
  failOn: FailOnThreshold;
  ignoreRules: string[];
  maxFileBytes: number;
  noInlineSuppressions: boolean;
  disableMl: boolean;
  deep: boolean;
  withFix: boolean;
  noBanner: boolean;
  noColor: boolean;
}

export interface ParsedUndoOptions {
  targetPath: string;
  deep: boolean;
  maxFileBytes: number;
  noBanner: boolean;
  noColor: boolean;
}

export interface ParsedRulesOptions {
  format: "table" | "json";
  ruleId?: string | undefined;
  noBanner: boolean;
  noColor: boolean;
}

export interface ParsedDoctorOptions {
  format: "table" | "json";
  noBanner: boolean;
  noColor: boolean;
}

export interface ParsedFixOptions {
  targetPath: string;
  apply: boolean;
  deep: boolean;
  maxFileBytes: number;
  noBanner: boolean;
  noColor: boolean;
}

export interface ParsedGuardOptions {
  subAction: "install" | "status" | "uninstall";
  targetPath: string;
  noBanner: boolean;
  noColor: boolean;
}

export interface ParsedDiffOptions {
  targetPath: string;
  staged: boolean;
  baseRef?: string | undefined;
  format: "table" | "json" | "sarif";
  minSeverity?: Severity | undefined;
  failOn: FailOnThreshold;
  ignoreRules: string[];
  maxFileBytes: number;
  noInlineSuppressions: boolean;
  disableMl: boolean;
  withFix: boolean;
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
const VALID_FORMATS = new Set<string>(["table", "json", "sarif", "html", "md"]);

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
      "  sentinelx                             Launch interactive CLI menu (in terminal)",
      "  sentinelx interactive                 Launch interactive CLI menu",
      "  sentinelx scan [path] [options]       Scan repository configs & vibe code",
      "  sentinelx diff [path] [options]       Scan only git changes & newly unlocked chains",
      "  sentinelx fix [path] [--apply]        Preview or apply safe AI security fixes",
      "  sentinelx undo [path]                 Roll back the latest AI fix backup",
      "  sentinelx watch [path] [options]      Live file-watcher security watchdog",
      "  sentinelx guard <install|status|uninstall> [path]",
      "                                        Manage git pre-commit prevention hook",
      "  sentinelx rules [options]             Inspect all static & ONNX-ML rules",
      "  sentinelx doctor [options]            Verify runtime, ONNX models & status",
      "",
      "Scan Options:",
      "  --github <repo>                       Scan a GitHub repo (owner/repo or URL)",
      "  -y, --yes                             Skip interactive clone confirmation prompt",
      "  --deep, --vibe                        Scan .env, package.json, CI & source code too",
      "  --fix                                 After scanning, run AI fixer & ask to patch",
      "  --format <table|json|sarif|html|md>   Output format (default: table)",
      "  --out <file>                          Write report/output directly to file",
      "  --min-severity <level>                Display filter: info|low|medium|high|critical",
      "  --fail-on <level|none>                CI failure threshold (default: high)",
      "  --ignore-rule <ID>                    Ignore rule ID (repeatable, e.g. HG-014)",
      "  --max-file-bytes <n>                  Max file size in bytes (default: 2097152)",
      "  --no-inline-suppressions              Ignore sentinelx-disable-next-line comments",
      "  --no-ml                               Disable offline ONNX ML rules (HG-015..HG-018)",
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
  action: "help" | "version" | "scan" | "diff" | "rules" | "doctor" | "fix" | "undo" | "watch" | "guard" | "interactive";
  noColor?: boolean;
  noBanner?: boolean;
  options?: ParsedScanOptions;
  diffOptions?: ParsedDiffOptions;
  rulesOptions?: ParsedRulesOptions;
  doctorOptions?: ParsedDoctorOptions;
  fixOptions?: ParsedFixOptions;
  undoOptions?: ParsedUndoOptions;
  watchOptions?: WatchOptions;
  guardOptions?: ParsedGuardOptions;
} {
  if (argv.length === 0) {
    throw new CliUsageError('Missing command. Run `sentinelx scan [path]`, `sentinelx interactive`, or `--help`.');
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

  if (command === "fix") {
    let targetPath: string | undefined;
    let apply = false;
    let deep = false;
    let maxFileBytes = DEFAULT_MAX_FILE_BYTES;
    let noBanner = false;
    let noColor = false;
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (!arg.startsWith("-")) {
        if (targetPath !== undefined) throw new CliUsageError(`Unexpected extra argument "${arg}".`);
        targetPath = arg;
        continue;
      }
      const flagName = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
      switch (flagName) {
        case "--apply":
        case "--write":
          if (arg.includes("=")) throw new CliUsageError(`${flagName} does not take a value.`);
          apply = true;
          break;
        case "--deep":
        case "--vibe":
          if (arg.includes("=")) throw new CliUsageError(`${flagName} does not take a value.`);
          deep = true;
          break;
        case "--max-file-bytes": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--max-file-bytes");
          i = nextIdx;
          const parsed = Number(value);
          if (!Number.isInteger(parsed) || parsed <= 0) {
            throw new CliUsageError(`Invalid --max-file-bytes "${value}".`);
          }
          maxFileBytes = parsed;
          break;
        }
        case "--no-banner":
          noBanner = true;
          break;
        case "--no-color":
          noColor = true;
          break;
        default:
          throw new CliUsageError(`Unknown flag "${flagName}".`);
      }
    }
    return {
      action: "fix",
      fixOptions: { targetPath: targetPath ?? ".", apply, deep, maxFileBytes, noBanner, noColor },
    };
  }

  if (command === "guard") {
    let subAction: "install" | "status" | "uninstall" = "status";
    let targetPath: string | undefined;
    let subSet = false;
    let noBanner = false;
    let noColor = false;
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (!arg.startsWith("-")) {
        if (!subSet && (arg === "install" || arg === "status" || arg === "uninstall")) {
          subAction = arg;
          subSet = true;
          continue;
        }
        if (targetPath !== undefined) throw new CliUsageError(`Unexpected extra argument "${arg}".`);
        targetPath = arg;
        continue;
      }
      const flagName = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
      switch (flagName) {
        case "--no-banner":
          noBanner = true;
          break;
        case "--no-color":
          noColor = true;
          break;
        default:
          throw new CliUsageError(`Unknown flag "${flagName}".`);
      }
    }
    return {
      action: "guard",
      guardOptions: { subAction, targetPath: targetPath ?? ".", noBanner, noColor },
    };
  }

  if (command === "undo") {
    let targetPath: string | undefined;
    let deep = false;
    let maxFileBytes = DEFAULT_MAX_FILE_BYTES;
    let noBanner = false;
    let noColor = false;
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (!arg.startsWith("-")) {
        if (targetPath !== undefined) throw new CliUsageError(`Unexpected extra argument "${arg}".`);
        targetPath = arg;
        continue;
      }
      const flagName = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
      switch (flagName) {
        case "--deep":
        case "--vibe":
          deep = true;
          break;
        case "--max-file-bytes": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--max-file-bytes");
          i = nextIdx;
          const parsed = Number(value);
          if (!Number.isInteger(parsed) || parsed <= 0) {
            throw new CliUsageError(`Invalid --max-file-bytes "${value}".`);
          }
          maxFileBytes = parsed;
          break;
        }
        case "--no-banner":
          noBanner = true;
          break;
        case "--no-color":
          noColor = true;
          break;
        default:
          throw new CliUsageError(`Unknown flag "${flagName}".`);
      }
    }
    return {
      action: "undo",
      undoOptions: { targetPath: targetPath ?? ".", deep, maxFileBytes, noBanner, noColor },
    };
  }

  if (command === "watch") {
    let targetPath: string | undefined;
    let deep = false;
    let disableMl = false;
    let once = false;
    let maxFileBytes = DEFAULT_MAX_FILE_BYTES;
    let noBanner = false;
    let noColor = false;
    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (!arg.startsWith("-")) {
        if (targetPath !== undefined) throw new CliUsageError(`Unexpected extra argument "${arg}".`);
        targetPath = arg;
        continue;
      }
      const flagName = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
      switch (flagName) {
        case "--deep":
        case "--vibe":
          deep = true;
          break;
        case "--no-ml":
          disableMl = true;
          break;
        case "--once":
          once = true;
          break;
        case "--max-file-bytes": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--max-file-bytes");
          i = nextIdx;
          const parsed = Number(value);
          if (!Number.isInteger(parsed) || parsed <= 0) {
            throw new CliUsageError(`Invalid --max-file-bytes "${value}".`);
          }
          maxFileBytes = parsed;
          break;
        }
        case "--no-banner":
          noBanner = true;
          break;
        case "--no-color":
          noColor = true;
          break;
        default:
          throw new CliUsageError(`Unknown flag "${flagName}".`);
      }
    }
    return {
      action: "watch",
      watchOptions: { targetPath: targetPath ?? ".", deep, maxFileBytes, disableMl, noBanner, noColor, once },
    };
  }

  if (command === "diff") {
    let targetPath: string | undefined;
    let staged = false;
    let baseRef: string | undefined;
    let format: "table" | "json" | "sarif" = "table";
    let minSeverity: Severity | undefined;
    let failOn: FailOnThreshold = "high";
    const ignoreRules: string[] = [];
    let maxFileBytes = DEFAULT_MAX_FILE_BYTES;
    let noInlineSuppressions = false;
    let disableMl = false;
    let withFix = false;
    let noBanner = false;
    let noColor = false;

    for (let i = 1; i < argv.length; i++) {
      const arg = argv[i]!;
      if (!arg.startsWith("-")) {
        if (targetPath !== undefined) throw new CliUsageError(`Unexpected extra argument "${arg}".`);
        targetPath = arg;
        continue;
      }
      const flagName = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
      switch (flagName) {
        case "--staged":
        case "--cached":
          if (arg.includes("=")) throw new CliUsageError(`${flagName} does not take a value.`);
          staged = true;
          break;
        case "--base": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--base");
          i = nextIdx;
          if (!value.trim()) throw new CliUsageError("--base requires a git branch/commit reference.");
          baseRef = value.trim();
          break;
        }
        case "--format": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--format");
          i = nextIdx;
          if (value !== "table" && value !== "json" && value !== "sarif") {
            throw new CliUsageError(`Invalid --format "${value}" for diff. Expected table, json, or sarif.`);
          }
          format = value;
          break;
        }
        case "--min-severity": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--min-severity");
          i = nextIdx;
          if (!VALID_SEVERITIES.has(value)) throw new CliUsageError(`Invalid --min-severity "${value}".`);
          minSeverity = value as Severity;
          break;
        }
        case "--fail-on": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--fail-on");
          i = nextIdx;
          if (value !== "none" && !VALID_SEVERITIES.has(value)) throw new CliUsageError(`Invalid --fail-on "${value}".`);
          failOn = value as FailOnThreshold;
          break;
        }
        case "--ignore-rule": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--ignore-rule");
          i = nextIdx;
          if (!value.trim()) throw new CliUsageError("--ignore-rule requires a non-empty rule ID.");
          ignoreRules.push(value.trim());
          break;
        }
        case "--max-file-bytes": {
          const { value, nextIdx } = takeFlagValue(argv, i, "--max-file-bytes");
          i = nextIdx;
          const parsed = Number(value);
          if (!Number.isInteger(parsed) || parsed <= 0) {
            throw new CliUsageError(`Invalid --max-file-bytes "${value}".`);
          }
          maxFileBytes = parsed;
          break;
        }
        case "--no-inline-suppressions":
          noInlineSuppressions = true;
          break;
        case "--no-ml":
          disableMl = true;
          break;
        case "--deep":
        case "--vibe":
          // diff always enables project context so code + AI config changes are checked
          break;
        case "--fix":
          withFix = true;
          break;
        case "--no-banner":
          noBanner = true;
          break;
        case "--no-color":
          noColor = true;
          break;
        default:
          throw new CliUsageError(`Unknown flag "${flagName}".`);
      }
    }
    return {
      action: "diff",
      diffOptions: {
        targetPath: targetPath ?? ".",
        staged,
        baseRef,
        format,
        minSeverity,
        failOn,
        ignoreRules,
        maxFileBytes,
        noInlineSuppressions,
        disableMl,
        withFix,
        noBanner,
        noColor,
      },
    };
  }

  if (command !== "scan") {
    throw new CliUsageError(
      `Unknown command "${command}". Expected "scan", "diff", "fix", "undo", "watch", "guard", "rules", or "doctor".`,
    );
  }

  let targetPath: string | undefined;
  let githubRepo: string | undefined;
  let yes = false;
  let format: OutputFormat = "table";
  let outFile: string | undefined;
  let minSeverity: Severity | undefined;
  let failOn: FailOnThreshold = "high";
  const ignoreRules: string[] = [];
  let maxFileBytes = DEFAULT_MAX_FILE_BYTES;
  let noInlineSuppressions = false;
  let disableMl = false;
  let deep = false;
  let withFix = false;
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
          throw new CliUsageError(`Invalid --format "${value}". Expected table, json, sarif, html, or md.`);
        }
        format = value as OutputFormat;
        break;
      }

      case "--out": {
        const { value, nextIdx } = takeFlagValue(argv, i, "--out");
        i = nextIdx;
        if (!value.trim()) {
          throw new CliUsageError("--out requires a non-empty file path.");
        }
        outFile = value;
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

      case "--fix":
        if (arg.includes("=")) {
          throw new CliUsageError("--fix does not take a value.");
        }
        withFix = true;
        break;

      case "--github": {
        const { value, nextIdx } = takeFlagValue(argv, i, "--github");
        i = nextIdx;
        if (!value.trim()) {
          throw new CliUsageError("--github requires owner/repo or a GitHub URL.");
        }
        githubRepo = value.trim();
        break;
      }

      case "-y":
      case "--yes":
        if (arg.includes("=")) {
          throw new CliUsageError(`${flagName} does not take a value.`);
        }
        yes = true;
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

  if (githubRepo && targetPath) {
    throw new CliUsageError("Specify either a local path or --github <repo>, not both.");
  }
  if (!githubRepo && targetPath && isDirectGithubTarget(targetPath)) {
    githubRepo = targetPath;
  }

  return {
    action: "scan",
    options: {
      targetPath: targetPath ?? ".",
      githubRepo,
      yes,
      format,
      outFile,
      minSeverity,
      failOn,
      ignoreRules,
      maxFileBytes,
      noInlineSuppressions,
      disableMl,
      deep,
      withFix,
      noBanner,
      noColor,
    },
  };
}

function meetsSeverity(severity: Severity, threshold: Severity): boolean {
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[threshold];
}

interface ScannedFileSummary {
  relativePath: string;
  sizeBytes: number;
  lines: number;
}

function getRiskVerdict(
  counts: Record<Severity, number>,
  activeCount: number,
  theme: AnsiTheme,
): { label: string; hint: string } {
  if (activeCount === 0) {
    return {
      label: theme.enabled ? `${theme.bgGreen} CLEAN ${theme.reset}` : "CLEAN",
      hint: "No active issues found.",
    };
  }
  if (counts.critical > 0) {
    return {
      label: theme.enabled ? `${theme.bgRed} CRITICAL RISK ${theme.reset}` : "CRITICAL RISK",
      hint: "Fix critical issues before running tools or builds.",
    };
  }
  if (counts.high > 0) {
    return {
      label: theme.enabled ? `${theme.bgOrange} HIGH RISK ${theme.reset}` : "HIGH RISK",
      hint: "Fix high-severity issues before running or committing.",
    };
  }
  if (counts.medium > 0) {
    return {
      label: theme.enabled ? `${theme.bgYellow} MEDIUM RISK ${theme.reset}` : "MEDIUM RISK",
      hint: "Review these medium warnings when you have a moment.",
    };
  }
  return {
    label: theme.enabled ? `${theme.bgBlue} LOW / INFO ${theme.reset}` : "LOW / INFO",
    hint: "Only minor notes found.",
  };
}

function formatTable(
  result: ScanResult,
  displayedFindings: Finding[],
  scannedMeta: readonly ScannedFileSummary[],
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
        ? `${theme.aqua}[INFO]${theme.reset} No CLAUDE.md/AGENTS.md/.mcp.json found, scanning project files (.env, package.json, source code).`
        : "[INFO] No CLAUDE.md/AGENTS.md/.mcp.json found, scanning project files (.env, package.json, source code).",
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
      const catRendered = theme.enabled ? `${theme.purple}(${f.category})${theme.reset}` : `(${f.category})`;

      lines.push(`${badge} ${ruleRendered} ${catRendered}  ${locRendered}${supRendered}`);
      lines.push(`  ${sanitizeText(f.message)}`);
      const whyLabel = theme.enabled ? `${theme.aqua}Why:${theme.reset}      ` : "Why:     ";
      lines.push(`  ${whyLabel} ${sanitizeText(f.rationale)}`);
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

  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  const byRule = new Map<string, { count: number; maxSev: Severity; category: string }>();
  const byFile = new Map<string, number>();

  for (const f of result.findings) {
    counts[f.severity]++;
    byFile.set(f.location.file, (byFile.get(f.location.file) ?? 0) + 1);
    const prev = byRule.get(f.ruleId);
    if (!prev) {
      byRule.set(f.ruleId, { count: 1, maxSev: f.severity, category: f.category });
    } else {
      prev.count++;
      if (SEVERITY_RANK[f.severity] > SEVERITY_RANK[prev.maxSev]) {
        prev.maxSev = f.severity;
      }
    }
  }

  lines.push("");
  if (scannedMeta.length > 0) {
    const shownMeta = scannedMeta.slice(0, 20);
    const nameWidth = Math.min(44, Math.max(26, ...shownMeta.map((m) => m.relativePath.length)));
    const fileRows = shownMeta.map((m) => {
      const fCount = byFile.get(m.relativePath) ?? 0;
      const issueLabel =
        fCount > 0
          ? theme.enabled
            ? `${theme.yellow}${fCount} issue(s)${theme.reset}`
            : `${fCount} issue(s)`
          : theme.enabled
            ? `${theme.green}clean${theme.reset}`
            : "clean";
      return `- ${sanitizeText(m.relativePath).padEnd(nameWidth)}  ${String(m.lines).padStart(4)} lines  ${formatBytes(m.sizeBytes).padStart(8)}  [${issueLabel}]`;
    });
    if (scannedMeta.length > 20) {
      fileRows.push(`... and ${scannedMeta.length - 20} more scanned file(s)`);
    }
    lines.push(renderBoxSection(`Scanned Files (${scannedMeta.length})`, fileRows, theme));
    lines.push("");
  }

  if (byRule.size > 0) {
    const maxRuleCount = Math.max(...Array.from(byRule.values()).map((r) => r.count));
    const ruleRows = Array.from(byRule.entries())
      .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
      .map(([ruleId, info]) => {
        const barColor =
          info.maxSev === "critical"
            ? theme.red
            : info.maxSev === "high"
              ? theme.orange
              : info.maxSev === "medium"
                ? theme.yellow
                : theme.cyan;
        const bar = renderBar(info.count, maxRuleCount, 16, barColor, theme);
        const meta = RULE_METADATA[ruleId];
        const shortName = meta ? meta.name : info.category;
        return `${ruleId.padEnd(7)} ${bar} ${String(info.count).padStart(2)}x  ${shortName} (${info.category})`;
      });
    lines.push(renderBoxSection("Breakdown by Rule & Category", ruleRows, theme));
    lines.push("");
  }

  if (result.attackChains && result.attackChains.length > 0) {
    const chainRows: string[] = [];
    for (let idx = 0; idx < result.attackChains.length; idx++) {
      const ch = result.attackChains[idx]!;
      const sevBadge = formatSeverityBadge(ch.severity, theme);
      const idStr = theme.enabled ? `${theme.bold}${ch.id}${theme.reset}` : ch.id;
      chainRows.push(`${idStr} ${sevBadge}  ${sanitizeText(ch.title)}`);
      for (let sIdx = 0; sIdx < ch.steps.length; sIdx++) {
        const st = ch.steps[sIdx]!;
        const prefix = sIdx === 0 ? "  Path:     " : `  ${" ".repeat(Math.min(10, 8 + sIdx * 2))}└─> `;
        chainRows.push(`${prefix}${sanitizeText(st.file)}:${st.line} [${st.ruleId}] (${sanitizeText(st.role)})`);
      }
      const harnesses = ch.affectedHarnesses.join(", ");
      const assets = ch.reachableAssets.join(", ");
      chainRows.push(`  Radius:   harnesses=[${harnesses}] | assets=[${assets}]`);
      chainRows.push(`  Break at: ${sanitizeText(ch.breakerFix)}`);
      if (idx < result.attackChains.length - 1) {
        chainRows.push("");
      }
    }
    lines.push(
      renderBoxSection(
        `Attack Chains & Blast Radius (${result.attackChains.length})`,
        chainRows,
        theme,
      ),
    );
    lines.push("");
  }

  const verdict = getRiskVerdict(counts, activeCount, theme);
  const modeLabel = scanMode === "project" ? "Project + AI Configs" : "AI Configs";
  const sevBar = theme.enabled
    ? `${theme.red}CRIT=${counts.critical}${theme.reset}  ${theme.orange}HIGH=${counts.high}${theme.reset}  ${theme.yellow}MED=${counts.medium}${theme.reset}  ${theme.cyan}LOW=${counts.low}${theme.reset}  ${theme.gray}INFO=${counts.info}${theme.reset}`
    : `critical=${counts.critical}  high=${counts.high}  medium=${counts.medium}  low=${counts.low}  info=${counts.info}`;

  const shownTarget = opts.displayTarget ?? opts.targetPath;
  const summaryRows = [
    `Verdict:  ${verdict.label}  -- ${verdict.hint}`,
    `Target:   ${sanitizeText(shownTarget)} (${modeLabel}, ${opts.disableMl ? "Rules only" : "Rules + local ML"})`,
    `Timing:   ${elapsedMs.toFixed(1)} ms | Filter: min=${opts.minSeverity ?? "all"}, fail-on=${opts.failOn}`,
    `Severity: ${sevBar}`,
    `Summary: scanned ${result.scannedFileCount} file(s), ${totalFindings} finding(s) (${activeCount} active, ${suppressedCount} suppressed), ${result.skippedFiles.length} skipped.`,
  ];

  lines.push(renderBoxSection("Summary", summaryRows, theme));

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
    "hg020-code-fixer.onnx",
    "hg020-scaler.json",
    "hg020-classes.json",
    "hg020-gen-encoder.onnx",
    "hg020-gen-decoder.onnx",
    "hg020-gen-vocab.json",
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
    `Rule Engine:  ${ruleCount} rules (HG-001..HG-014 + HG-019 static, HG-015..HG-018 ONNX-ML + HG-020 AI Fixer)`,
    `ONNX Runtime: ${statusTag}${onnxReady ? ` (7 sessions loaded in ${loadMs.toFixed(1)} ms)` : ` (${onnxError ?? "unavailable"})`}`,
    `Models Dir:   ${modelsDir}`,
  ];
  out.push(renderBoxSection("SentinelX Doctor", envRows, theme));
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

type WizardTargetResolution =
  | { status: "ok"; kind: "local"; targetPath: string }
  | { status: "ok"; kind: "github"; repoSpec: string }
  | { status: "cancelled" }
  | { status: "error"; message: string };

function isPermissionGranted(raw: string): boolean {
  const ans = raw.trim().toLowerCase();
  return ans === "y" || ans === "yes";
}

async function promptLocalFolderAccess(
  ask: (question: string) => Promise<string>,
  io: CliIo,
  theme: AnsiTheme,
  purpose: "read-only" | "read-write",
  canLaunchGuiPicker: boolean,
): Promise<WizardTargetResolution> {
  const permQuestion =
    purpose === "read-only"
      ? "  Allow SentinelX read-only access to your local folders? [y/N]: "
      : "  Allow SentinelX access to your local folders? [y/N]: ";
  const permAns = await ask(permQuestion);
  if (!isPermissionGranted(permAns)) {
    io.stdout("  Local folder access was not granted. Cancelled.");
    return { status: "cancelled" };
  }

  const candidates = discoverLocalFolders(process.cwd());
  const entries = [
    ...(canLaunchGuiPicker
      ? [{ key: "0", label: "Open folder picker", hint: "select folder via OS dialog" }]
      : []),
    ...candidates.map((c, idx) => ({
      key: String(idx + 1),
      label: c.label,
      hint: `${c.displayPath} (${c.hint})`,
    })),
  ];

  io.stdout("");
  io.stdout(renderCleanMenu("Local Folders", entries, theme));
  io.stdout("");

  const rangePrompt = canLaunchGuiPicker
    ? `  Choose folder [0-${candidates.length}] (1): `
    : `  Choose folder [1-${candidates.length}] (1): `;
  const pick = (await ask(rangePrompt)).trim();

  if (!pick) {
    const first = candidates[0];
    if (!first) {
      return { status: "error", message: "No accessible local folder found." };
    }
    return { status: "ok", kind: "local", targetPath: first.fullPath };
  }

  if (pick === "0" && canLaunchGuiPicker) {
    const chosen = openOsFolderPicker(process.cwd());
    if (!chosen) {
      io.stdout("  No folder selected in picker. Cancelled.");
      return { status: "cancelled" };
    }
    return { status: "ok", kind: "local", targetPath: chosen };
  }

  if (/^\d+$/.test(pick)) {
    const idx = Number(pick) - 1;
    const chosen = candidates[idx];
    if (chosen) {
      return { status: "ok", kind: "local", targetPath: chosen.fullPath };
    }
    return { status: "error", message: `Invalid folder selection "${pick}".` };
  }

  // Allow direct pasted folder path as a fallback if it exists
  const resolved = path.resolve(pick);
  if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
    return { status: "ok", kind: "local", targetPath: resolved };
  }
  return { status: "error", message: `Invalid or inaccessible folder "${sanitizeText(pick)}".` };
}

async function promptGithubRepoAccess(
  ask: (question: string) => Promise<string>,
  io: CliIo,
  theme: AnsiTheme,
): Promise<WizardTargetResolution> {
  const permAns = await ask(
    "  Allow SentinelX read-only access to GitHub repos (via gh CLI / git)? [y/N]: ",
  );
  if (!isPermissionGranted(permAns)) {
    io.stdout("  GitHub access was not granted. Cancelled.");
    return { status: "cancelled" };
  }

  const ghList = listGithubRepos(12);
  let repoInput = "";

  if (ghList.repos.length > 0) {
    const entries = [
      ...ghList.repos.map((r, idx) => ({
        key: String(idx + 1),
        label: r.nameWithOwner,
        hint: r.isPrivate ? "private" : "public",
      })),
      { key: "0", label: "Other repository", hint: "enter owner/repo or GitHub URL" },
    ];
    io.stdout("");
    io.stdout(renderCleanMenu("GitHub Repositories", entries, theme));
    io.stdout("");

    const pick = (await ask(`  Select repository [0-${ghList.repos.length}] or enter owner/repo: `)).trim();
    if (/^\d+$/.test(pick)) {
      const idx = Number(pick);
      if (idx === 0) {
        repoInput = (await ask("  GitHub repo (owner/repo or https://github.com/owner/repo): ")).trim();
      } else {
        const chosen = ghList.repos[idx - 1];
        if (!chosen) {
          return { status: "error", message: `Invalid repository selection "${pick}".` };
        }
        repoInput = chosen.nameWithOwner;
      }
    } else {
      repoInput = pick;
    }
  } else {
    io.stdout("");
    io.stdout(
      theme.enabled
        ? `  ${theme.gray}${ghList.authenticated ? "No repositories returned from gh CLI." : "gh CLI is not signed in — public owner/repo & URLs work directly; run 'gh auth login' for private repos."}${theme.reset}`
        : `  ${ghList.authenticated ? "No repositories returned from gh CLI." : "gh CLI is not signed in — public owner/repo & URLs work directly; run 'gh auth login' for private repos."}`,
    );
    repoInput = (await ask("  GitHub repo (owner/repo or https://github.com/owner/repo): ")).trim();
  }

  const spec = parseGithubRepoSpec(repoInput);
  if (!spec) {
    return {
      status: "error",
      message: `Invalid GitHub repository "${sanitizeText(repoInput)}". Expected owner/repo or https://github.com/owner/repo.`,
    };
  }
  return { status: "ok", kind: "github", repoSpec: spec.fullName };
}

async function promptTargetSource(
  ask: (question: string) => Promise<string>,
  io: CliIo,
  theme: AnsiTheme,
  options: { allowGithub: boolean; purpose: "read-only" | "read-write"; canLaunchGuiPicker: boolean },
): Promise<WizardTargetResolution> {
  if (!options.allowGithub) {
    return promptLocalFolderAccess(ask, io, theme, options.purpose, options.canLaunchGuiPicker);
  }

  io.stdout("");
  io.stdout(
    renderCleanMenu(
      "Target Source",
      [
        { key: "1", label: "Local folder", hint: "request local folder access" },
        { key: "2", label: "GitHub repository", hint: "request GitHub access & scan" },
      ],
      theme,
    ),
  );
  io.stdout("");

  const sourceChoice = (await ask("  Select source [1-2] (1): ")).trim().toLowerCase() || "1";
  if (sourceChoice === "2" || sourceChoice === "github" || sourceChoice === "gh") {
    return promptGithubRepoAccess(ask, io, theme);
  }
  if (sourceChoice === "1" || sourceChoice === "local") {
    return promptLocalFolderAccess(ask, io, theme, options.purpose, options.canLaunchGuiPicker);
  }
  return { status: "error", message: `Unknown source "${sanitizeText(sourceChoice)}". Expected 1 or 2.` };
}

async function runInteractiveWizard(
  io: CliIo,
  noBanner = false,
  noColor = false,
  interactiveTty = false,
): Promise<number> {
  const theme = createTheme(noColor);
  const ask = io.prompt ?? defaultPrompt;
  const canLaunchGuiPicker = !io.prompt && detectOsFolderPicker() !== null;

  if (!noBanner) {
    await animateLogoReveal(CLI_VERSION, theme, io.stdout, interactiveTty);
    io.stdout("");
  }

  io.stdout(
    renderCleanMenu(
      "Commands",
      [
        { key: "1", label: "Scan target", hint: "local folder or GitHub" },
        { key: "2", label: "Git diff gate", hint: "scan changed lines only" },
        { key: "3", label: "Export report", hint: "HTML / Markdown" },
        { key: "4", label: "Fix with AI", hint: "preview & approve" },
        { key: "5", label: "Undo last fix", hint: "restore backup" },
        { key: "6", label: "Watch live", hint: "on-save checks" },
        { key: "7", label: "Git guard", hint: "pre-commit hook" },
        { key: "8", label: "Rules", hint: "HG-001..HG-019" },
        { key: "9", label: "Doctor", hint: "ONNX diagnostics" },
        { key: "0", label: "Exit" },
      ],
      theme,
    ),
  );
  io.stdout("");

  const choice = (await ask("  Select [0-9] (1): ")).trim() || "1";
  const flagArgs = [...(noColor ? ["--no-color"] : []), "--no-banner"];

  switch (choice) {
    case "1": {
      const resolved = await promptTargetSource(ask, io, theme, {
        allowGithub: true,
        purpose: "read-only",
        canLaunchGuiPicker,
      });
      if (resolved.status === "cancelled") return 0;
      if (resolved.status === "error") {
        io.stderr(resolved.message);
        return 2;
      }

      const mlAnswer = (await ask("  Local ML [Y/n]: "))
        .trim()
        .toLowerCase();
      const extraFlags = mlAnswer === "n" || mlAnswer === "no" ? ["--no-ml"] : [];

      if (resolved.kind === "github") {
        return runCli(
          ["scan", "--github", resolved.repoSpec, "--yes", "--deep", "--fail-on", "none", ...extraFlags, ...flagArgs],
          io,
        );
      }

      const scanExit = await runCli(
        ["scan", resolved.targetPath, "--deep", "--fail-on", "none", ...extraFlags, ...flagArgs],
        io,
      );
      if (scanExit === 0 || scanExit === 1) {
        const fixAns = (await ask("  Run AI fixer? [Y/n]: "))
          .trim()
          .toLowerCase();
        if (fixAns !== "n" && fixAns !== "no") {
          return runCli(["fix", resolved.targetPath, "--deep", ...flagArgs], io);
        }
      }
      return scanExit;
    }
    case "2": {
      const resolved = await promptTargetSource(ask, io, theme, {
        allowGithub: false,
        purpose: "read-only",
        canLaunchGuiPicker,
      });
      if (resolved.status === "cancelled") return 0;
      if (resolved.status === "error") {
        io.stderr(resolved.message);
        return 2;
      }
      if (resolved.kind !== "local") return 2;

      const scopeAns = (
        await ask("  Diff scope [1=working, 2=staged, 3=base branch] (1): ")
      )
        .trim()
        .toLowerCase();
      const diffArgs = ["diff", resolved.targetPath, "--fail-on", "none", ...flagArgs];
      if (scopeAns === "2" || scopeAns === "staged") {
        diffArgs.push("--staged");
      } else if (scopeAns === "3" || scopeAns === "base") {
        const baseRef = (await ask("  Base branch/ref [main]: ")).trim() || "main";
        diffArgs.push("--base", baseRef);
      }
      return runCli(diffArgs, io);
    }
    case "3": {
      const resolved = await promptTargetSource(ask, io, theme, {
        allowGithub: true,
        purpose: "read-only",
        canLaunchGuiPicker,
      });
      if (resolved.status === "cancelled") return 0;
      if (resolved.status === "error") {
        io.stderr(resolved.message);
        return 2;
      }

      const fmtAns = ((await ask("  Format [html/md] (html): ")).trim().toLowerCase() || "html") === "md" ? "md" : "html";
      const defaultOut = fmtAns === "md" ? "sentinelx-audit.md" : "sentinelx-audit.html";
      const outPath = (await ask(`  Output [${defaultOut}]: `)).trim() || defaultOut;
      const targetArgs =
        resolved.kind === "github"
          ? ["--github", resolved.repoSpec, "--yes"]
          : [resolved.targetPath];
      return runCli(
        ["scan", ...targetArgs, "--deep", "--format", fmtAns, "--out", outPath, "--fail-on", "none", ...flagArgs],
        io,
      );
    }
    case "4": {
      const resolved = await promptTargetSource(ask, io, theme, {
        allowGithub: false,
        purpose: "read-write",
        canLaunchGuiPicker,
      });
      if (resolved.status === "cancelled") return 0;
      if (resolved.status === "error") {
        io.stderr(resolved.message);
        return 2;
      }
      if (resolved.kind !== "local") return 2;
      return runCli(["fix", resolved.targetPath, "--deep", ...flagArgs], io);
    }
    case "5": {
      const resolved = await promptTargetSource(ask, io, theme, {
        allowGithub: false,
        purpose: "read-write",
        canLaunchGuiPicker,
      });
      if (resolved.status === "cancelled") return 0;
      if (resolved.status === "error") {
        io.stderr(resolved.message);
        return 2;
      }
      if (resolved.kind !== "local") return 2;
      return runCli(["undo", resolved.targetPath, "--deep", ...flagArgs], io);
    }
    case "6": {
      const resolved = await promptTargetSource(ask, io, theme, {
        allowGithub: false,
        purpose: "read-only",
        canLaunchGuiPicker,
      });
      if (resolved.status === "cancelled") return 0;
      if (resolved.status === "error") {
        io.stderr(resolved.message);
        return 2;
      }
      if (resolved.kind !== "local") return 2;
      return runCli(["watch", resolved.targetPath, "--deep", ...flagArgs], io);
    }
    case "7": {
      const resolved = await promptTargetSource(ask, io, theme, {
        allowGithub: false,
        purpose: "read-write",
        canLaunchGuiPicker,
      });
      if (resolved.status === "cancelled") return 0;
      if (resolved.status === "error") {
        io.stderr(resolved.message);
        return 2;
      }
      if (resolved.kind !== "local") return 2;
      const actionAns = (await ask("  Action [install/status/uninstall] (install): "))
        .trim()
        .toLowerCase() || "install";
      return runCli(["guard", actionAns, resolved.targetPath, ...flagArgs], io);
    }
    case "8":
      return runCli(["rules", ...flagArgs], io);
    case "9":
      return runCli(["doctor", ...flagArgs], io);
    case "0":
      return 0;
    default:
      io.stderr(`Unknown option "${sanitizeText(choice)}". Expected 0-9.`);
      return 2;
  }
}

async function collectAndScanTarget(
  targetPath: string,
  options: { maxFileBytes: number; deep: boolean; ignoreRules: string[]; noInlineSuppressions: boolean; disableMl: boolean },
) {
  let scanMode: "harness" | "project" = options.deep ? "project" : "harness";
  let autoFallback = false;
  let collected = collectFiles(targetPath, {
    maxFileBytes: options.maxFileBytes,
    mode: scanMode,
  });
  if (!options.deep && collected.files.length === 0) {
    const projectCollected = collectFiles(targetPath, {
      maxFileBytes: options.maxFileBytes,
      mode: "project",
    });
    if (
      projectCollected.files.length > 0 ||
      projectCollected.skippedFiles.length > collected.skippedFiles.length
    ) {
      collected = projectCollected;
      scanMode = "project";
      autoFallback = true;
    }
  }
  const result = await analyzeFilesAsync(collected.files, {
    maxFileBytes: options.maxFileBytes,
    ignoreRules: options.ignoreRules,
    noInlineSuppressions: options.noInlineSuppressions,
    disableMl: options.disableMl,
    skippedFiles: collected.skippedFiles,
    scanMode,
  });
  return { collected, result, scanMode, autoFallback };
}

async function runAiFixWorkflow(
  fOpts: ParsedFixOptions,
  io: CliIo,
  interactiveTty: boolean,
): Promise<number> {
  const theme = createTheme(fOpts.noColor);
  const shouldAnimate = interactiveTty && !fOpts.noBanner;
  if (!fOpts.noBanner) {
    await animateLogoReveal(CLI_VERSION, theme, io.stdout, shouldAnimate);
    io.stdout("");
  }

  let initial;
  try {
    initial = await runWithAsciiAnimation(
      shouldAnimate,
      theme,
      async (setPhase) => {
        setPhase(`Scanning ${fOpts.targetPath} for security issues...`);
        return collectAndScanTarget(fOpts.targetPath, {
          maxFileBytes: fOpts.maxFileBytes,
          deep: fOpts.deep,
          ignoreRules: [],
          noInlineSuppressions: false,
          disableMl: false,
        });
      },
      "scan",
    );
  } catch (err) {
    io.stderr(`Fatal error: ${sanitizeText(err instanceof Error ? err.message : String(err))}`);
    return 2;
  }

  const activeInitial = initial.result.findings.filter((f) => !f.suppressed);
  if (activeInitial.length === 0) {
    io.stdout(
      renderBoxSection(
        "AI Security Fixer",
        [`Scanned ${initial.result.scannedFileCount} file(s) in ${fOpts.targetPath}: no active issues found.`],
        theme,
      ),
    );
    return 0;
  }

  const proposals = await runWithAsciiAnimation(
    shouldAnimate,
    theme,
    async (setPhase) => {
      setPhase(
        `Decoding fixes for ${activeInitial.length} issue(s) with hg020-seq2seq...`,
      );
      return generateAiFixProposals(fOpts.targetPath, activeInitial);
    },
    "neural",
  );
  if (proposals.length === 0) {
    io.stdout(
      renderBoxSection(
        "AI Security Fixer",
        [`Found ${activeInitial.length} issue(s), no file patches generated.`],
        theme,
      ),
    );
    return 0;
  }

  const ask = io.prompt ?? defaultPrompt;
  const approved: typeof proposals = [];
  let approveAll = fOpts.apply;
  let aborted = false;

  for (let idx = 0; idx < proposals.length; idx++) {
    const p = proposals[idx]!;
    const confStr = `${(p.confidence * 100).toFixed(1)}%`;
    const beforeRow = `- before:    ${p.beforeLine.trim()}`;
    const afterRow =
      p.afterLine !== undefined
        ? `+ after:     ${p.afterLine.trim()}`
        : "+ fix note:  Manual code refactor recommended for this line.";
    const rows = [
      `Issue:       [${p.finding.ruleId}] ${p.relativePath}:${p.line} (${p.finding.severity.toUpperCase()})`,
      `What failed: ${sanitizeText(p.finding.message)}`,
      `Explanation: ${p.explanation}`,
      `AI Model:    hg020-code-fixer (seq2seq) -> ${p.strategy} (${confStr} confidence)`,
      theme.enabled ? `${theme.red}${beforeRow}${theme.reset}` : beforeRow,
      theme.enabled
        ? `${p.afterLine !== undefined ? theme.green : theme.yellow}${afterRow}${theme.reset}`
        : afterRow,
    ];
    io.stdout(renderBoxSection(`Issue ${idx + 1} of ${proposals.length}`, rows, theme));
    io.stdout("");

    if (!p.canApply) {
      continue;
    }

    if (approveAll) {
      approved.push(p);
      continue;
    }

    if (interactiveTty && !aborted) {
      const reply = (
        await ask(`Allow SentinelX to modify ${p.relativePath}:${p.line}? [y/n/a(ll)/q(uit)]: `)
      )
        .trim()
        .toLowerCase();
      if (reply === "a" || reply === "all") {
        approveAll = true;
        approved.push(p);
      } else if (reply === "y" || reply === "yes") {
        approved.push(p);
      } else if (reply === "q" || reply === "quit") {
        aborted = true;
      }
    }
  }

  if (approved.length === 0) {
    const msg =
      interactiveTty && !fOpts.apply
        ? "No changes written (permission not granted). Your files were left untouched."
        : "Dry-run preview only. Run interactively or pass --apply to grant permission and write fixes.";
    io.stdout(renderBoxSection("AI Fix Summary", [msg], theme));
    return 0;
  }

  const { modifiedFiles, verified } = await runWithAsciiAnimation(
    shouldAnimate,
    theme,
    async (setPhase) => {
      setPhase(`Applying ${approved.length} approved fix(es)...`);
      const mod = applyApprovedAiProposals(fOpts.targetPath, approved);
      setPhase("Running live verification re-scan...");
      const ver = await collectAndScanTarget(fOpts.targetPath, {
        maxFileBytes: fOpts.maxFileBytes,
        deep: fOpts.deep,
        ignoreRules: [],
        noInlineSuppressions: false,
        disableMl: false,
      });
      return { modifiedFiles: mod, verified: ver };
    },
    "verify",
  );

  const beforeCount = activeInitial.length;
  const afterCount = verified.result.findings.filter((f) => !f.suppressed).length;
  const statusStr =
    afterCount === 0
      ? theme.enabled
        ? `${theme.bgGreen} CLEAN ${theme.reset}`
        : "CLEAN"
      : `${afterCount} remaining issue(s)`;

  const liveRows = [
    `Modified files (${modifiedFiles.length}): ${modifiedFiles.join(", ")}`,
    `Before fixes:   ${beforeCount} active issue(s)`,
    `Live Re-Scan:   ${afterCount} active issue(s)  [${statusStr}]`,
    `Undo anytime:   sentinelx undo "${fOpts.targetPath}"`,
  ];
  for (const rem of verified.result.findings.filter((f) => !f.suppressed).slice(0, 5)) {
    liveRows.push(`  - [${rem.ruleId}] ${rem.location.file}:${rem.location.line} -- ${sanitizeText(rem.message)}`);
  }

  io.stdout(renderBoxSection("Applied Fixes & Live Verification Re-Scan", liveRows, theme));
  return 0;
}

async function runUndoWorkflow(
  uOpts: ParsedUndoOptions,
  io: CliIo,
  interactiveTty: boolean,
): Promise<number> {
  const theme = createTheme(uOpts.noColor);
  const shouldAnimate = interactiveTty && !uOpts.noBanner;
  if (!uOpts.noBanner) {
    await animateLogoReveal(CLI_VERSION, theme, io.stdout, shouldAnimate);
    io.stdout("");
  }

  let restored: { backupId: string; restoredFiles: string[] } | null;
  try {
    restored = undoLastAiPatch(uOpts.targetPath);
  } catch (err) {
    io.stderr(`Fatal error: ${sanitizeText(err instanceof Error ? err.message : String(err))}`);
    return 2;
  }

  if (!restored) {
    io.stdout(
      renderBoxSection(
        "Patch Rollback (Undo)",
        [`No saved SentinelX backup found under ${sanitizeText(uOpts.targetPath)}/.sentinelx/backups.`],
        theme,
      ),
    );
    return 0;
  }

  const verified = await runWithAsciiAnimation(
    shouldAnimate,
    theme,
    async (setPhase) => {
      setPhase("Restored files, running verification scan...");
      return collectAndScanTarget(uOpts.targetPath, {
        maxFileBytes: uOpts.maxFileBytes,
        deep: uOpts.deep,
        ignoreRules: [],
        noInlineSuppressions: false,
        disableMl: false,
      });
    },
    "verify",
  );
  const afterCount = verified.result.findings.filter((f) => !f.suppressed).length;

  io.stdout(
    renderBoxSection(
      "Patch Rollback (Undo)",
      [
        `Backup ID:      ${restored.backupId}`,
        `Restored (${restored.restoredFiles.length}):   ${restored.restoredFiles.join(", ")}`,
        `Current scan:   ${afterCount} active finding(s) across ${verified.result.scannedFileCount} file(s)`,
      ],
      theme,
    ),
  );
  return 0;
}

async function runDiffWorkflow(
  dOpts: ParsedDiffOptions,
  io: CliIo,
  interactiveTty: boolean,
): Promise<number> {
  const theme = createTheme(dOpts.noColor);
  const shouldAnimate = interactiveTty && !dOpts.noBanner && dOpts.format === "table";

  let scope: GitDiffScope;
  try {
    scope = collectGitDiffScope(dOpts.targetPath, {
      staged: dOpts.staged,
      baseRef: dOpts.baseRef,
    });
  } catch (err) {
    io.stderr(`Fatal error: ${sanitizeText(err instanceof Error ? err.message : String(err))}`);
    return 2;
  }

  const modeLabel =
    scope.mode === "base" && scope.baseRef
      ? `${scope.baseRef}...HEAD`
      : scope.mode === "staged"
        ? "staged changes"
        : "working changes + untracked";

  if (scope.changedFiles.length === 0) {
    const emptyReport = {
      schemaVersion: "1.0.0",
      targetPath: dOpts.targetPath,
      mode: scope.mode,
      ...(scope.baseRef ? { baseRef: scope.baseRef } : {}),
      changedFiles: [],
      addedLineCount: 0,
      scannedFileCount: 0,
      newFindings: [],
      suppressedInDiff: [],
      unlockedChains: [],
      preExistingCount: 0,
    };
    if (dOpts.format === "json") {
      io.stdout(JSON.stringify(emptyReport, null, 2));
      return 0;
    }
    if (dOpts.format === "sarif") {
      const emptyScan: ScanResult = {
        schemaVersion: "1.0.0",
        scanMode: "project",
        scannedFileCount: 0,
        skippedFiles: [],
        graph: {
          harnesses: {
            "claude-code": [],
            codex: [],
            cursor: [],
            copilot: [],
            opencode: [],
            "gemini-cli": [],
            generic: [],
          },
        },
        findings: [],
        suppressedCount: 0,
      };
      io.stdout(JSON.stringify(toSarif(emptyScan), null, 2));
      return 0;
    }
    const out: string[] = [];
    if (!dOpts.noBanner) {
      out.push(renderLogoBanner(CLI_VERSION, theme));
      out.push("");
    }
    out.push(
      renderBoxSection(
        "Git Diff Security Gate",
        [
          `Mode:    ${modeLabel}`,
          `Target:  ${sanitizeText(dOpts.targetPath)}`,
          "Status:  No modified or untracked files in git diff — 0 security regressions.",
        ],
        theme,
      ),
    );
    io.stdout(out.join("\n"));
    return 0;
  }

  const start = performance.now();
  let scanned;
  try {
    scanned = await runWithAsciiAnimation(
      shouldAnimate,
      theme,
      async (setPhase) => {
        setPhase(`Auditing ${scope.changedFiles.length} changed file(s) across repo context...`);
        return collectAndScanTarget(dOpts.targetPath, {
          maxFileBytes: dOpts.maxFileBytes,
          deep: true,
          ignoreRules: dOpts.ignoreRules,
          noInlineSuppressions: dOpts.noInlineSuppressions,
          disableMl: dOpts.disableMl,
        });
      },
      "scan",
    );
  } catch (err) {
    io.stderr(`Fatal error: ${sanitizeText(err instanceof Error ? err.message : String(err))}`);
    return 2;
  }

  const elapsedMs = performance.now() - start;
  const diffReport = filterDiffScanResult(scanned.result, scope);
  const displayedNewFindings = dOpts.minSeverity
    ? diffReport.newFindings.filter((f) => meetsSeverity(f.severity, dOpts.minSeverity!))
    : diffReport.newFindings;

  if (dOpts.format === "json") {
    io.stdout(
      JSON.stringify(
        {
          schemaVersion: "1.0.0",
          targetPath: dOpts.targetPath,
          ...diffReport,
          newFindings: displayedNewFindings,
        },
        null,
        2,
      ),
    );
  } else if (dOpts.format === "sarif") {
    const sarifScan: ScanResult = {
      ...scanned.result,
      findings: displayedNewFindings,
      ...(diffReport.unlockedChains.length > 0 ? { attackChains: diffReport.unlockedChains } : {}),
    };
    io.stdout(JSON.stringify(toSarif(sarifScan), null, 2));
  } else {
    const out: string[] = [];
    if (!dOpts.noBanner) {
      out.push(renderLogoBanner(CLI_VERSION, theme));
      out.push("");
    }

    if (displayedNewFindings.length === 0) {
      const okMsg = theme.enabled
        ? `${theme.green}${theme.bold}[OK]${theme.reset} No new security regressions detected inside changed diff lines.`
        : "[OK] No new security regressions detected inside changed diff lines.";
      out.push(okMsg);
    } else {
      for (const f of displayedNewFindings) {
        const badge = formatSeverityBadge(f.severity, theme);
        const loc = `${f.location.file}:${f.location.line}:${f.location.column}`;
        const tag = theme.enabled ? `${theme.yellow}[NEW IN DIFF]${theme.reset}` : "[NEW IN DIFF]";
        out.push(`${badge} ${f.ruleId} (${f.category})  ${loc}  ${tag}`);
        out.push(`  ${sanitizeText(f.message)}`);
        if (f.evidence) {
          out.push(`  Evidence: ${sanitizeText(f.evidence)}`);
        }
        out.push(`  Fix:      ${sanitizeText(f.remediation)}`);
      }
    }

    out.push("");
    const fileRows = scope.changedFiles.slice(0, 20).map((f) => {
      const count = diffReport.newFindings.filter((item) => item.location.file === f).length;
      const lineSpec = scope.changedLinesByFile.get(f);
      const lineDesc = lineSpec === "all" ? "new file" : `${lineSpec?.size ?? 0} line(s) touched`;
      const badge = count > 0 ? `${count} new issue(s)` : "clean";
      return `- ${sanitizeText(f)} (${lineDesc})  [${badge}]`;
    });
    if (scope.changedFiles.length > 20) {
      fileRows.push(`... and ${scope.changedFiles.length - 20} more changed file(s)`);
    }
    out.push(renderBoxSection(`Changed Files (${scope.changedFiles.length})`, fileRows, theme));

    if (diffReport.unlockedChains.length > 0) {
      out.push("");
      const chainRows: string[] = [];
      for (const ch of diffReport.unlockedChains) {
        chainRows.push(`${ch.id} [${ch.severity.toUpperCase()}]  ${sanitizeText(ch.title)}`);
        for (let i = 0; i < ch.steps.length; i++) {
          const st = ch.steps[i]!;
          const prefix = i === 0 ? "  Path:     " : `  ${" ".repeat(Math.min(10, 8 + i * 2))}└─> `;
          chainRows.push(`${prefix}${sanitizeText(st.file)}:${st.line} [${st.ruleId}]`);
        }
        chainRows.push(`  Break at: ${sanitizeText(ch.breakerFix)}`);
      }
      out.push(
        renderBoxSection(
          `Newly Unlocked Attack Chains (${diffReport.unlockedChains.length})`,
          chainRows,
          theme,
        ),
      );
    }

    out.push("");
    const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    for (const f of diffReport.newFindings) {
      counts[f.severity]++;
    }
    const verdict = getRiskVerdict(counts, diffReport.newFindings.length, theme);
    out.push(
      renderBoxSection(
        "Git Diff Security Gate",
        [
          `Verdict:     ${verdict.label}  -- ${verdict.hint}`,
          `Mode:        ${modeLabel} (${scope.changedFiles.length} file(s), +${scope.addedLineCount} line(s))`,
          `Diff Issues: CRIT=${counts.critical}  HIGH=${counts.high}  MED=${counts.medium}  LOW=${counts.low}  INFO=${counts.info}`,
          `Baseline:    ${diffReport.preExistingCount} pre-existing issue(s) outside diff excluded; ${diffReport.suppressedInDiff.length} suppressed in diff.`,
          `Timing:      ${elapsedMs.toFixed(1)} ms | fail-on=${dOpts.failOn}`,
        ],
        theme,
      ),
    );
    io.stdout(out.join("\n"));
  }

  if (dOpts.withFix && dOpts.format === "table" && diffReport.newFindings.length > 0) {
    io.stdout("");
    await runAiFixWorkflow(
      {
        targetPath: dOpts.targetPath,
        apply: false,
        deep: true,
        maxFileBytes: dOpts.maxFileBytes,
        noBanner: true,
        noColor: dOpts.noColor,
      },
      io,
      interactiveTty,
    );
  }

  if (dOpts.failOn === "none") {
    return 0;
  }
  const thresholdMet = diffReport.newFindings.some((f) =>
    meetsSeverity(f.severity, dOpts.failOn as Severity),
  );
  return thresholdMet ? 1 : 0;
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
    return runInteractiveWizard(io, false, false, interactiveTty);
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
    return runInteractiveWizard(
      io,
      Boolean(parsed.noBanner),
      Boolean(parsed.noColor),
      interactiveTty,
    );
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

  if (parsed.action === "fix") {
    return runAiFixWorkflow(parsed.fixOptions!, io, interactiveTty);
  }

  if (parsed.action === "undo") {
    return runUndoWorkflow(parsed.undoOptions!, io, interactiveTty);
  }

  if (parsed.action === "diff") {
    return runDiffWorkflow(parsed.diffOptions!, io, interactiveTty);
  }

  if (parsed.action === "watch") {
    return runWatchMode(parsed.watchOptions!, io);
  }

  if (parsed.action === "guard") {
    const gOpts = parsed.guardOptions!;
    const theme = createTheme(gOpts.noColor);
    const cliEntry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "index.js");
    const out: string[] = [];
    if (!gOpts.noBanner) {
      out.push(renderLogoBanner(CLI_VERSION, theme));
      out.push("");
    }

    try {
      if (gOpts.subAction === "install") {
        const res = installPreCommitGuard(gOpts.targetPath, cliEntry);
        out.push(
          renderBoxSection(
            "Pre-Commit Prevention Guard",
            [
              res.alreadyInstalled
                ? `Guard already installed cleanly at: ${res.hookPath}`
                : `Installed SentinelX pre-commit guard at: ${res.hookPath}`,
              "Blocks commits when HIGH or CRITICAL findings (secrets, hooks, eval, TLS bypass, Trojan Unicode) are present.",
            ],
            theme,
          ),
        );
      } else if (gOpts.subAction === "uninstall") {
        const res = removePreCommitGuard(gOpts.targetPath);
        out.push(
          renderBoxSection(
            "Pre-Commit Prevention Guard",
            [
              res.removed
                ? `Removed SentinelX guard from: ${res.hookPath}`
                : "No SentinelX pre-commit guard was installed.",
            ],
            theme,
          ),
        );
      } else {
        const st = getGuardStatus(gOpts.targetPath);
        out.push(
          renderBoxSection(
            "Pre-Commit Prevention Guard",
            [
              `Git repo found: ${st.gitDirFound ? "yes" : "no"}`,
              `Guard active:   ${st.installed ? "YES (pre-commit protected)" : "NO"}`,
              ...(st.hookPath ? [`Hook path:      ${st.hookPath}`] : []),
            ],
            theme,
          ),
        );
      }
      io.stdout(out.join("\n"));
      return 0;
    } catch (err) {
      io.stderr(`Fatal error: ${sanitizeText(err instanceof Error ? err.message : String(err))}`);
      return 2;
    }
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
        `SentinelX Rules Catalog (${enriched.length} rule${enriched.length === 1 ? "" : "s"})`,
        rows,
        theme,
      ),
    );
    io.stdout(lines.join("\n"));
    return 0;
  }

  const opts = parsed.options!;
  const theme = createTheme(opts.noColor);
  const shouldAnimate = interactiveTty && !opts.noBanner && opts.format === "table";

  let effectiveTargetPath = opts.targetPath;
  let effectiveDisplayTarget = opts.displayTarget ?? opts.targetPath;
  let cleanupRemote: (() => void) | undefined;

  if (opts.githubRepo) {
    const spec = parseGithubRepoSpec(opts.githubRepo);
    if (!spec) {
      io.stderr(
        `Fatal error: Invalid GitHub repository "${sanitizeText(opts.githubRepo)}". Expected owner/repo or https://github.com/owner/repo.`,
      );
      return 2;
    }

    if (interactiveTty && !opts.yes) {
      const ask = io.prompt ?? defaultPrompt;
      const consent = await ask(
        `  Allow SentinelX read-only clone of github:${spec.fullName}? [y/N]: `,
      );
      if (!isPermissionGranted(consent)) {
        io.stdout("  GitHub access was not granted. Scan cancelled.");
        return 0;
      }
    }

    try {
      const cloned = await runWithAsciiAnimation(
        shouldAnimate,
        theme,
        async (setPhase) => {
          setPhase(`Cloning github:${spec.fullName} (read-only snapshot)...`);
          return cloneGithubRepo(spec.fullName);
        },
        "scan",
      );
      effectiveTargetPath = cloned.localPath;
      effectiveDisplayTarget = opts.displayTarget ?? `github:${cloned.repoSpec}`;
      cleanupRemote = cloned.cleanup;
    } catch (err) {
      io.stderr(`Fatal error: ${sanitizeText(err instanceof Error ? err.message : String(err))}`);
      return 2;
    }
  }

  const effectiveOpts: ParsedScanOptions = {
    ...opts,
    targetPath: effectiveTargetPath,
    displayTarget: effectiveDisplayTarget,
  };

  const start = performance.now();
  let result: ScanResult;
  let scannedMeta: ScannedFileSummary[] = [];
  let scanMode: "harness" | "project" = opts.deep ? "project" : "harness";
  let autoFallback = false;
  try {
    try {
      result = await runWithAsciiAnimation(shouldAnimate, theme, async (setPhase) => {
        setPhase("Finding files to check...");
        let collected = collectFiles(effectiveTargetPath, {
          maxFileBytes: opts.maxFileBytes,
          mode: scanMode,
        });
        if (!opts.deep && collected.files.length === 0) {
          setPhase("No AI configs found, scanning project files...");
          const projectCollected = collectFiles(effectiveTargetPath, {
            maxFileBytes: opts.maxFileBytes,
            mode: "project",
          });
          if (
            projectCollected.files.length > 0 ||
            projectCollected.skippedFiles.length > collected.skippedFiles.length
          ) {
            collected = projectCollected;
            scanMode = "project";
            autoFallback = true;
          }
        }
        scannedMeta = [...collected.files]
          .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
          .map((f) => ({
            relativePath: f.relativePath,
            sizeBytes: f.sizeBytes ?? Buffer.byteLength(f.text, "utf8"),
            lines: f.text.length === 0 ? 0 : f.text.split(/\r?\n/).length,
          }));

        setPhase(
          opts.disableMl
            ? "Running security checks (HG-001..014, HG-019)..."
            : "Checking files with rules + local ML models...",
        );
        return analyzeFilesAsync(collected.files, {
          maxFileBytes: opts.maxFileBytes,
          ignoreRules: opts.ignoreRules,
          noInlineSuppressions: opts.noInlineSuppressions,
          disableMl: opts.disableMl,
          skippedFiles: collected.skippedFiles,
          scanMode,
        });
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

    let renderedOutput: string;
    switch (opts.format) {
      case "json":
        renderedOutput = JSON.stringify(displayResult, null, 2);
        break;
      case "sarif":
        renderedOutput = JSON.stringify(toSarif(displayResult), null, 2);
        break;
      case "html":
        renderedOutput = renderHtmlReport(displayResult, effectiveDisplayTarget, elapsedMs);
        break;
      case "md":
        renderedOutput = renderMarkdownReport(displayResult, effectiveDisplayTarget, elapsedMs);
        break;
      case "table":
        renderedOutput = formatTable(
          result,
          displayedFindings,
          scannedMeta,
          effectiveOpts,
          scanMode,
          autoFallback,
          elapsedMs,
          theme,
        );
        break;
    }

    if (opts.outFile) {
      try {
        const resolvedOut = path.resolve(opts.outFile);
        fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
        fs.writeFileSync(resolvedOut, `${renderedOutput}\n`, "utf8");
        io.stdout(
          renderBoxSection(
            "Report Exported",
            [
              `Format:   ${opts.format.toUpperCase()}`,
              `Output:   ${sanitizeText(opts.outFile)} (${Buffer.byteLength(renderedOutput, "utf8")} bytes)`,
              `Target:   ${sanitizeText(effectiveDisplayTarget)} (${result.scannedFileCount} file(s), ${result.findings.length} finding(s))`,
            ],
            theme,
          ),
        );
      } catch (err) {
        io.stderr(`Fatal error writing --out: ${sanitizeText(err instanceof Error ? err.message : String(err))}`);
        return 2;
      }
    } else {
      io.stdout(renderedOutput);
    }

    if (opts.withFix && opts.format === "table" && result.findings.some((f) => !f.suppressed)) {
      if (opts.githubRepo) {
        io.stdout("");
        io.stdout("Note: Scanned read-only GitHub snapshot; local AI fixes require a local clone.");
      } else {
        io.stdout("");
        await runAiFixWorkflow(
          {
            targetPath: effectiveTargetPath,
            apply: false,
            deep: scanMode === "project",
            maxFileBytes: opts.maxFileBytes,
            noBanner: true,
            noColor: opts.noColor,
          },
          io,
          interactiveTty,
        );
        return 0;
      }
    }

    if (opts.failOn === "none") {
      return 0;
    }

    const thresholdMet = result.findings.some(
      (f) => !f.suppressed && meetsSeverity(f.severity, opts.failOn as Severity),
    );
    return thresholdMet ? 1 : 0;
  } finally {
    cleanupRemote?.();
  }
}
