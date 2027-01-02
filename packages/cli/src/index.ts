#!/usr/bin/env node
import { runCli } from "./cli.js";

export {
  CLI_VERSION,
  CliUsageError,
  getHelpText,
  parseCliArgs,
  runCli,
  type CliIo,
  type FailOnThreshold,
  type OutputFormat,
  type ParsedDoctorOptions,
  type ParsedDiffOptions,
  type ParsedFixOptions,
  type ParsedGuardOptions,
  type ParsedRulesOptions,
  type ParsedScanOptions,
  type ParsedUndoOptions,
} from "./cli.js";
export {
  collectGitDiffScope,
  filterDiffScanResult,
  findingHitsDiffScope,
  isValidGitRef,
  type DiffMode,
  type DiffSecurityReport,
  type GitDiffOptions,
  type GitDiffScope,
} from "./diff.js";
export { applySafeFixes, planSafeFixes, type FixPlanResult, type PlannedFixEdit } from "./fix.js";
export {
  applyApprovedAiProposals,
  generateAiFixProposals,
  listAiPatchBackups,
  undoLastAiPatch,
  type AiFixProposal,
  type AiPatchBackupEntry,
  type AiPatchBackupSnapshot,
} from "./aiFixer.js";
export { renderHtmlReport, renderMarkdownReport } from "./report.js";
export { runWatchMode, type WatchOptions } from "./watch.js";
export {
  getGuardStatus,
  installPreCommitGuard,
  removePreCommitGuard,
  type GuardStatusResult,
} from "./guard.js";
export {
  cloneGithubRepo,
  detectOsFolderPicker,
  discoverLocalFolders,
  isDirectGithubTarget,
  listGithubRepos,
  openOsFolderPicker,
  parseGithubRepoSpec,
  type GithubCloneResult,
  type GithubRepoCandidate,
  type GithubRepoListResult,
  type GithubRepoSpec,
  type LocalFolderCandidate,
  type OsFolderPickerKind,
} from "./sourceAccess.js";
export {
  animateLogoReveal,
  createTheme,
  formatBytes,
  formatSeverityBadge,
  getTerminalBoxWidth,
  renderBar,
  renderBoxSection,
  renderCleanMenu,
  renderLogoBanner,
  runWithAsciiAnimation,
  stripAnsi,
  visibleLength,
  type AnimationPreset,
  type AnsiTheme,
  type MenuEntry,
} from "./ui.js";

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("/index.js") ||
    process.argv[1].endsWith("\\index.js") ||
    process.argv[1].endsWith("/sentinelx") ||
    process.argv[1].endsWith("\\sentinelx") ||
    process.argv[1].endsWith("/harnessgate") ||
    process.argv[1].endsWith("\\harnessgate"));

if (isDirectExecution) {
  runCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (err) => {
      process.stderr.write(`Fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 2;
    },
  );
}
