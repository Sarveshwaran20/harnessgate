import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { AttackChain, Finding, ScanResult } from "@sentinelx/core";

export type DiffMode = "working" | "staged" | "base";

export interface GitDiffOptions {
  staged?: boolean | undefined;
  baseRef?: string | undefined;
}

export interface GitDiffScope {
  repoRoot: string;
  targetRoot: string;
  mode: DiffMode;
  baseRef?: string | undefined;
  changedFiles: string[];
  changedLinesByFile: Map<string, Set<number> | "all">;
  addedLineCount: number;
}

export interface DiffSecurityReport {
  mode: DiffMode;
  baseRef?: string | undefined;
  changedFiles: string[];
  addedLineCount: number;
  scannedFileCount: number;
  newFindings: Finding[];
  suppressedInDiff: Finding[];
  unlockedChains: AttackChain[];
  preExistingCount: number;
}

const SAFE_GIT_REF_RE = /^[A-Za-z0-9._/@~^{}-]{1,128}$/;

export function isValidGitRef(ref: string): boolean {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith("-")) return false;
  if (trimmed.includes("..") || trimmed.includes("\\")) return false;
  return SAFE_GIT_REF_RE.test(trimmed);
}

function runGit(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  try {
    const out = execFileSync("git", ["-C", cwd, "-c", "core.quotePath=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 15_000,
    });
    return { ok: true, stdout: out, stderr: "" };
  } catch (err) {
    const stderr =
      err && typeof err === "object" && "stderr" in err
        ? String((err as { stderr?: unknown }).stderr ?? "")
        : err instanceof Error
          ? err.message
          : String(err);
    return { ok: false, stdout: "", stderr };
  }
}

function hasHeadCommit(repoRoot: string): boolean {
  return runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]).ok;
}

function stripDiffPrefix(rawPath: string): string {
  let clean = rawPath.trim();
  if (clean.startsWith("b/")) {
    clean = clean.slice(2);
  }
  return clean.replace(/\\/g, "/").replace(/^\.\//, "");
}

function addChangedLines(
  changedLinesByFile: Map<string, Set<number> | "all">,
  relPath: string,
  startLine: number,
  count: number,
): number {
  const existing = changedLinesByFile.get(relPath);
  if (existing === "all") return 0;
  const set = existing ?? new Set<number>();
  changedLinesByFile.set(relPath, set);

  let added = 0;
  if (count <= 0) {
    // Pure deletion or empty edit marker: keep file tracked as modified without line noise
    return 0;
  }
  for (let l = startLine; l < startLine + count; l++) {
    if (!set.has(l)) {
      set.add(l);
      added++;
    }
  }
  return added;
}

export function collectGitDiffScope(
  targetPath: string,
  options: GitDiffOptions = {},
): GitDiffScope {
  const resolvedTarget = path.resolve(targetPath);
  if (!fs.existsSync(resolvedTarget)) {
    throw new Error(`Path does not exist: ${targetPath}`);
  }
  const st = fs.statSync(resolvedTarget);
  if (!st.isDirectory()) {
    throw new Error(`Diff target must be a directory: ${targetPath}`);
  }

  const topRes = runGit(resolvedTarget, ["rev-parse", "--show-toplevel"]);
  if (!topRes.ok || !topRes.stdout.trim()) {
    throw new Error(`Not inside a Git repository: ${targetPath}`);
  }
  const repoRoot = path.resolve(topRes.stdout.trim());

  let mode: DiffMode = "working";
  if (options.baseRef) {
    if (!isValidGitRef(options.baseRef)) {
      throw new Error(`Invalid git base reference "${options.baseRef}".`);
    }
    mode = "base";
  } else if (options.staged) {
    mode = "staged";
  }

  const changedLinesByFile = new Map<string, Set<number> | "all">();
  let addedLineCount = 0;

  let diffArgs: string[];
  if (mode === "base" && options.baseRef) {
    const revCheck = runGit(resolvedTarget, ["rev-parse", "--verify", options.baseRef]);
    if (!revCheck.ok) {
      throw new Error(`Unknown git base reference "${options.baseRef}".`);
    }
    diffArgs = ["diff", "--unified=0", "--no-color", "--relative", `${options.baseRef}...HEAD`];
  } else if (mode === "staged") {
    diffArgs = ["diff", "--cached", "--unified=0", "--no-color", "--relative"];
  } else if (hasHeadCommit(repoRoot)) {
    diffArgs = ["diff", "--unified=0", "--no-color", "--relative", "HEAD"];
  } else {
    // Repository has no initial commit yet: inspect staged changes cleanly
    diffArgs = ["diff", "--cached", "--unified=0", "--no-color", "--relative"];
  }

  const diffRes = runGit(resolvedTarget, diffArgs);
  if (!diffRes.ok) {
    throw new Error(`Git diff failed: ${diffRes.stderr.trim() || "unknown error"}`);
  }

  let currentFile: string | null = null;
  for (const line of diffRes.stdout.split(/\r?\n/)) {
    if (line.startsWith("+++ ")) {
      const dest = line.slice(4).trim();
      if (dest === "/dev/null") {
        currentFile = null;
      } else {
        currentFile = stripDiffPrefix(dest);
        if (currentFile && !changedLinesByFile.has(currentFile)) {
          changedLinesByFile.set(currentFile, new Set<number>());
        }
      }
      continue;
    }

    if (line.startsWith("@@ ") && currentFile) {
      const match = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
      if (match) {
        const start = Number(match[1]);
        const count = match[2] === undefined ? 1 : Number(match[2]);
        addedLineCount += addChangedLines(changedLinesByFile, currentFile, start, count);
      }
    }
  }

  // Include untracked non-ignored files during working-tree diff scan
  if (mode === "working") {
    const untracked = runGit(resolvedTarget, ["ls-files", "--others", "--exclude-standard"]);
    if (untracked.ok) {
      for (const raw of untracked.stdout.split(/\r?\n/)) {
        const rel = stripDiffPrefix(raw);
        if (!rel) continue;
        changedLinesByFile.set(rel, "all");
        const full = path.join(resolvedTarget, rel);
        try {
          const text = fs.readFileSync(full, "utf8");
          addedLineCount += text.length === 0 ? 0 : text.split(/\r?\n/).length;
        } catch {
          // Ignore binary / unreadable untracked file line count cleanly
        }
      }
    }
  }

  const changedFiles = Array.from(changedLinesByFile.keys()).sort((a, b) => a.localeCompare(b));
  return {
    repoRoot,
    targetRoot: resolvedTarget,
    mode,
    ...(options.baseRef ? { baseRef: options.baseRef } : {}),
    changedFiles,
    changedLinesByFile,
    addedLineCount,
  };
}

export function findingHitsDiffScope(f: Finding, scope: GitDiffScope): boolean {
  const entry = scope.changedLinesByFile.get(f.location.file);
  if (!entry) return false;
  if (entry === "all") return true;
  if (entry.size === 0) return false;

  const start = Math.max(1, f.location.line);
  const end = Math.max(start, f.location.endLine);
  for (let l = start; l <= end; l++) {
    if (entry.has(l)) return true;
  }
  return false;
}

export function filterDiffScanResult(
  scanResult: ScanResult,
  scope: GitDiffScope,
): DiffSecurityReport {
  const newFindings: Finding[] = [];
  const suppressedInDiff: Finding[] = [];
  let preExistingActive = 0;

  for (const f of scanResult.findings) {
    const hits = findingHitsDiffScope(f, scope);
    if (f.suppressed) {
      if (hits) suppressedInDiff.push(f);
      continue;
    }
    if (hits) {
      newFindings.push(f);
    } else {
      preExistingActive++;
    }
  }

  const newStepKeys = new Set(
    newFindings.map((f) => `${f.location.file}:${f.location.line}:${f.ruleId}`),
  );

  const unlockedChains = (scanResult.attackChains ?? []).filter((ch) =>
    ch.steps.some((st) => {
      if (newStepKeys.has(`${st.file}:${st.line}:${st.ruleId}`)) return true;
      const lines = scope.changedLinesByFile.get(st.file);
      if (lines === "all") return true;
      return Boolean(lines && lines.has(st.line));
    }),
  );

  return {
    mode: scope.mode,
    ...(scope.baseRef ? { baseRef: scope.baseRef } : {}),
    changedFiles: scope.changedFiles,
    addedLineCount: scope.addedLineCount,
    scannedFileCount: scanResult.scannedFileCount,
    newFindings,
    suppressedInDiff,
    unlockedChains,
    preExistingCount: preExistingActive,
  };
}
