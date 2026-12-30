#!/usr/bin/env node
import { runCli } from "./cli.js";

export { CLI_VERSION, CliUsageError, getHelpText, parseCliArgs, runCli } from "./cli.js";

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("/index.js") ||
    process.argv[1].endsWith("\\index.js") ||
    process.argv[1].endsWith("/harnessgate") ||
    process.argv[1].endsWith("\\harnessgate"));

if (isDirectExecution) {
  const exitCode = runCli(process.argv.slice(2));
  process.exitCode = exitCode;
}
