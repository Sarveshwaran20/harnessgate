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
  type ParsedRulesOptions,
  type ParsedScanOptions,
} from "./cli.js";
export {
  createTheme,
  formatBytes,
  formatSeverityBadge,
  renderBar,
  renderBoxSection,
  renderLogoBanner,
  runWithAsciiAnimation,
  type AnsiTheme,
} from "./ui.js";

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("/index.js") ||
    process.argv[1].endsWith("\\index.js") ||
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
