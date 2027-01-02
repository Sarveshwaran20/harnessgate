import * as fs from "node:fs";
import * as path from "node:path";
import { analyzeFilesAsync, collectFiles, sanitizeText, type ScanResult, type Severity } from "@sentinelx/core";
import { createTheme, formatSeverityBadge, renderBoxSection, renderLogoBanner } from "./ui.js";

export interface WatchOptions {
  targetPath: string;
  deep: boolean;
  maxFileBytes: number;
  disableMl: boolean;
  noBanner: boolean;
  noColor: boolean;
  once?: boolean | undefined;
  signal?: AbortSignal | undefined;
}

const IGNORED_WATCH_SEGMENTS = new Set([".git", "node_modules", ".sentinelx", ".harnessgate", ".venv", "dist"]);

function formatTimeStamp(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function summarizeWatchDelta(
  prevIds: Set<string>,
  result: ScanResult,
): { newFindings: Array<{ key: string; ruleId: string; severity: Severity; file: string; line: number; message: string }>; resolvedCount: number; nextIds: Set<string> } {
  const nextIds = new Set<string>();
  const active = result.findings.filter((f) => !f.suppressed);
  const newFindings: Array<{ key: string; ruleId: string; severity: Severity; file: string; line: number; message: string }> = [];

  for (const f of active) {
    const key = `${f.ruleId}|${f.location.file}|${f.location.line}|${f.message}`;
    nextIds.add(key);
    if (!prevIds.has(key)) {
      newFindings.push({
        key,
        ruleId: f.ruleId,
        severity: f.severity,
        file: f.location.file,
        line: f.location.line,
        message: f.message,
      });
    }
  }

  let resolvedCount = 0;
  for (const oldKey of prevIds) {
    if (!nextIds.has(oldKey)) resolvedCount++;
  }
  return { newFindings, resolvedCount, nextIds };
}

async function runSingleWatchScan(options: WatchOptions): Promise<{
  result: ScanResult;
  scanMode: "harness" | "project";
  elapsedMs: number;
}> {
  const t0 = performance.now();
  let scanMode: "harness" | "project" = options.deep ? "project" : "harness";
  let collected = collectFiles(options.targetPath, {
    maxFileBytes: options.maxFileBytes,
    mode: scanMode,
  });
  if (!options.deep && collected.files.length === 0) {
    const proj = collectFiles(options.targetPath, {
      maxFileBytes: options.maxFileBytes,
      mode: "project",
    });
    if (proj.files.length > 0 || proj.skippedFiles.length > collected.skippedFiles.length) {
      collected = proj;
      scanMode = "project";
    }
  }
  const result = await analyzeFilesAsync(collected.files, {
    maxFileBytes: options.maxFileBytes,
    disableMl: options.disableMl,
    skippedFiles: collected.skippedFiles,
    scanMode,
  });
  return { result, scanMode, elapsedMs: performance.now() - t0 };
}

export async function runWatchMode(
  options: WatchOptions,
  io: { stdout: (text: string) => void; stderr: (text: string) => void },
): Promise<number> {
  const theme = createTheme(options.noColor);
  let rootReal: string;
  try {
    rootReal = fs.realpathSync(options.targetPath);
    if (!fs.statSync(rootReal).isDirectory()) {
      io.stderr(`Error: Watch target "${sanitizeText(options.targetPath)}" must be a directory.`);
      return 2;
    }
  } catch (err) {
    io.stderr(`Fatal error: ${sanitizeText(err instanceof Error ? err.message : String(err))}`);
    return 2;
  }

  if (!options.noBanner) {
    io.stdout(renderLogoBanner("0.1.0", theme));
    io.stdout("");
  }

  const initial = await runSingleWatchScan(options);
  const initialActive = initial.result.findings.filter((f) => !f.suppressed);
  let knownIds = new Set(
    initialActive.map((f) => `${f.ruleId}|${f.location.file}|${f.location.line}|${f.message}`),
  );

  io.stdout(
    renderBoxSection(
      "Live Security Watchdog",
      [
        `Watching:   ${sanitizeText(options.targetPath)} (${initial.scanMode === "project" ? "Project + AI Configs" : "AI Configs"})`,
        `Baseline:   ${initial.result.scannedFileCount} file(s), ${initialActive.length} active finding(s) in ${initial.elapsedMs.toFixed(1)} ms`,
        options.once
          ? "Mode:       Single watch snapshot (--once)"
          : "Controls:   Save any file to re-scan automatically | Press Ctrl+C to exit",
      ],
      theme,
    ),
  );

  if (options.once) {
    return 0;
  }

  return new Promise<number>((resolve) => {
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    let scanning = false;
    let dirty = false;
    let lastTriggerFile = "";
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      try {
        watcher.close();
      } catch {
        // Ignore close errors
      }
      process.off("SIGINT", onStopSignal);
      process.off("SIGTERM", onStopSignal);
      io.stdout("");
      io.stdout(
        renderBoxSection(
          "Watchdog Stopped",
          ["Live security monitoring ended cleanly."],
          theme,
        ),
      );
      resolve(0);
    };

    const onStopSignal = () => cleanup();
    process.on("SIGINT", onStopSignal);
    process.on("SIGTERM", onStopSignal);
    if (options.signal) {
      if (options.signal.aborted) {
        cleanup();
        return;
      }
      options.signal.addEventListener("abort", cleanup, { once: true });
    }

    const triggerScan = async () => {
      if (closed) return;
      if (scanning) {
        dirty = true;
        return;
      }
      scanning = true;
      dirty = false;
      try {
        const next = await runSingleWatchScan(options);
        const { newFindings, resolvedCount, nextIds } = summarizeWatchDelta(knownIds, next.result);
        knownIds = nextIds;
        const ts = formatTimeStamp();
        const activeCount = next.result.findings.filter((f) => !f.suppressed).length;
        const changedNote = lastTriggerFile ? ` (${sanitizeText(lastTriggerFile)})` : "";

        if (newFindings.length === 0 && resolvedCount === 0) {
          io.stdout(
            `[${ts}] Re-scanned${changedNote}: ${activeCount} active finding(s) (${next.elapsedMs.toFixed(0)} ms)`,
          );
        } else {
          io.stdout(
            `[${ts}] Update${changedNote}: +${newFindings.length} new, -${resolvedCount} resolved -> ${activeCount} active`,
          );
          for (const nf of newFindings) {
            const badge = formatSeverityBadge(nf.severity, theme);
            io.stdout(
              `  ${badge} ${nf.ruleId} ${sanitizeText(nf.file)}:${nf.line} -- ${sanitizeText(nf.message)}`,
            );
          }
        }
      } catch (err) {
        io.stderr(
          `[${formatTimeStamp()}] Watch scan error: ${sanitizeText(err instanceof Error ? err.message : String(err))}`,
        );
      } finally {
        scanning = false;
        if (dirty && !closed) {
          void triggerScan();
        }
      }
    };

    const watcher = fs.watch(rootReal, { recursive: true }, (_eventType, filename) => {
      if (closed) return;
      const rel = typeof filename === "string" ? filename.split(path.sep).join("/") : "";
      if (rel && rel.split("/").some((seg) => IGNORED_WATCH_SEGMENTS.has(seg))) {
        return;
      }
      lastTriggerFile = rel;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void triggerScan();
      }, 220);
    });
  });
}
