import * as fs from "node:fs";
import * as path from "node:path";
import type { CollectOptions, CollectResult, FileInput, SkippedFile } from "./types.js";

export const DEFAULT_MAX_FILE_BYTES = 2_097_152; // 2 MiB
export const DEFAULT_MAX_PROJECT_FILES = 500;

const SKIPPED_DIRS = new Set([".git", "node_modules", ".sentinelx", ".harnessgate"]);
const PROJECT_SKIPPED_DIRS = new Set([
  ".git",
  "node_modules",
  ".sentinelx",
  ".harnessgate",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  "dist",
  "build",
  "coverage",
  ".pnpm-store",
  ".turbo",
  "target",
  ".svelte-kit",
  ".nuxt",
  "out",
]);

const VIBE_RULE_FILENAMES = new Set([
  ".cursorrules",
  ".windsurfrules",
  ".clinerules",
  "CONVENTIONS.md",
  "opencode.json",
  "package.json",
  "pyproject.toml",
  ".npmrc",
  ".pypirc",
  ".replit",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
]);

const VIBE_CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".html",
  ".htm",
  ".vue",
  ".svelte",
  ".astro",
  ".py",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".yml",
  ".yaml",
  ".toml",
  ".json",
  ".jsonc",
  ".md",
]);

const IGNORED_LOCKFILES = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "uv.lock",
  "poetry.lock",
  "Cargo.lock",
]);

const ROOT_OR_PACKAGE_FILES = new Set([
  "AGENTS.md",
  "AGENTS.override.md",
  "CLAUDE.md",
  "CLAUDE.local.md",
  "GEMINI.md",
  ".mcp.json",
]);

const HARNESS_DOT_DIRS = new Set([
  ".claude",
  ".agents",
  ".cursor",
  ".github",
  ".vscode",
  ".codex",
]);

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export class CollectorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CollectorError";
  }
}

/**
 * Checks whether a POSIX relative path matches any supported AI coding-agent
 * configuration file pattern at the repository root or within nested packages.
 */
export function isTargetHarnessFile(posixRelativePath: string): boolean {
  if (!posixRelativePath || posixRelativePath.endsWith("/")) {
    return false;
  }

  const segments = posixRelativePath.split("/");
  if (segments.some((seg) => seg === "" || SKIPPED_DIRS.has(seg))) {
    return false;
  }

  const dotDirIndex = segments.findIndex((seg) => HARNESS_DOT_DIRS.has(seg));
  if (dotDirIndex === -1) {
    const fileName = segments[segments.length - 1];
    return fileName !== undefined && ROOT_OR_PACKAGE_FILES.has(fileName);
  }

  const dotDir = segments[dotDirIndex];
  const sub = segments.slice(dotDirIndex);
  const fileName = sub[sub.length - 1];
  if (!fileName) {
    return false;
  }

  switch (dotDir) {
    case ".claude":
      if (sub.length === 2) {
        return (
          fileName === "CLAUDE.md" ||
          fileName === "settings.json" ||
          fileName === "settings.local.json"
        );
      }
      if (sub[1] === "rules" || sub[1] === "commands") {
        return sub.length >= 3 && fileName.endsWith(".md");
      }
      if (sub[1] === "skills") {
        return sub.length === 4 && fileName === "SKILL.md";
      }
      return false;

    case ".agents":
      return sub.length === 4 && sub[1] === "skills" && fileName === "SKILL.md";

    case ".cursor":
      if (sub.length === 2) {
        return fileName === "mcp.json";
      }
      return sub.length >= 3 && sub[1] === "rules" && fileName.endsWith(".mdc");

    case ".github":
      if (sub.length === 2) {
        return fileName === "copilot-instructions.md" || fileName === "mcp.json";
      }
      if (sub[1] === "instructions") {
        return sub.length >= 3 && fileName.endsWith(".instructions.md");
      }
      if (sub[1] === "hooks") {
        return sub.length >= 3 && fileName.endsWith(".json");
      }
      return false;

    case ".vscode":
      return sub.length === 2 && fileName === "mcp.json";

    case ".codex":
      if (sub.length === 2) {
        return fileName === "config.toml";
      }
      return sub.length >= 3 && sub[1] === "agents" && fileName.endsWith(".toml");

    default:
      return false;
  }
}

/**
 * Checks whether a POSIX relative path should be scanned in general
 * project / vibe-coded mode (`.env*`, vibe-coding rules, manifests, CI, source code).
 */
export function isVibeProjectFile(posixRelativePath: string): boolean {
  if (!posixRelativePath || posixRelativePath.endsWith("/")) {
    return false;
  }
  const segments = posixRelativePath.split("/");
  if (segments.some((seg) => seg === "" || PROJECT_SKIPPED_DIRS.has(seg))) {
    return false;
  }
  if (isTargetHarnessFile(posixRelativePath)) {
    return true;
  }

  const fileName = segments[segments.length - 1]!;
  if (IGNORED_LOCKFILES.has(fileName) || fileName.endsWith(".min.js") || fileName.endsWith(".min.css")) {
    return false;
  }

  if (
    VIBE_RULE_FILENAMES.has(fileName) ||
    fileName === ".env" ||
    fileName.startsWith(".env.") ||
    /(?:^|\/)\.gemini\/settings\.json$/.test(posixRelativePath) ||
    /(?:^|\/)\.opencode\/.+\.(?:json|jsonc|md)$/.test(posixRelativePath) ||
    /(?:^|\/)\.github\/workflows\/.+\.ya?ml$/.test(posixRelativePath)
  ) {
    return true;
  }

  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx !== -1) {
    const ext = fileName.slice(dotIdx).toLowerCase();
    return VIBE_CODE_EXTENSIONS.has(ext);
  }
  return false;
}

/**
 * Verifies that `targetRealPath` resides strictly within `rootRealPath`.
 */
export function isWithinRoot(rootRealPath: string, targetRealPath: string): boolean {
  const rel = path.relative(rootRealPath, targetRealPath);
  if (rel === "") {
    return true;
  }
  return rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
}

/**
 * Converts a platform-native relative path to POSIX forward-slash form.
 */
export function toPosixPath(relativePath: string): string {
  return relativePath.split(path.sep).join("/");
}

/**
 * Walks `rootDir` opt-in for AI coding-agent configuration files with strict
 * symlink/junction containment, binary filtering, and per-file size caps.
 */
export function collectFiles(rootDir: string, options: CollectOptions = {}): CollectResult {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const mode = options.mode ?? "harness";
  const maxFiles = options.maxFiles ?? (mode === "project" ? DEFAULT_MAX_PROJECT_FILES : Number.POSITIVE_INFINITY);
  const skippedDirSet = mode === "project" ? PROJECT_SKIPPED_DIRS : SKIPPED_DIRS;
  const fileMatcher = mode === "project" ? isVibeProjectFile : isTargetHarnessFile;

  if (!Number.isFinite(maxFileBytes) || maxFileBytes < 0) {
    throw new CollectorError(`Invalid maxFileBytes value: ${String(options.maxFileBytes)}`);
  }

  let rootRealPath: string;
  try {
    rootRealPath = fs.realpathSync(rootDir);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new CollectorError(`Cannot resolve scan root "${rootDir}": ${message}`);
  }

  let rootStat: fs.Stats;
  try {
    rootStat = fs.statSync(rootRealPath);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new CollectorError(`Cannot stat scan root "${rootDir}": ${message}`);
  }

  if (!rootStat.isDirectory()) {
    throw new CollectorError(`Scan root "${rootDir}" is not a directory`);
  }

  const files: FileInput[] = [];
  const skippedFiles: SkippedFile[] = [];
  const visitedDirs = new Set<string>([rootRealPath]);

  const walk = (currentDir: string, relSegments: string[]): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      const rel = relSegments.join("/");
      if (rel) {
        skippedFiles.push({ relativePath: rel, reason: "unreadable-directory" });
      }
      return;
    }

    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of entries) {
      const name = entry.name;
      if (skippedDirSet.has(name)) {
        continue;
      }

      const entryLogicalPath = path.join(currentDir, name);
      const nextSegments = [...relSegments, name];
      const posixRelPath = nextSegments.join("/");

      let lstat: fs.Stats;
      try {
        lstat = fs.lstatSync(entryLogicalPath);
      } catch {
        if (fileMatcher(posixRelPath)) {
          skippedFiles.push({ relativePath: posixRelPath, reason: "read-error" });
        }
        continue;
      }

      const isSymlink = lstat.isSymbolicLink();
      let realTargetPath: string;
      try {
        realTargetPath = fs.realpathSync(entryLogicalPath);
      } catch {
        if (isSymlink || fileMatcher(posixRelPath)) {
          skippedFiles.push({ relativePath: posixRelPath, reason: "broken-symlink" });
        }
        continue;
      }

      if (!isWithinRoot(rootRealPath, realTargetPath)) {
        let targetIsDir = false;
        try {
          targetIsDir = fs.statSync(realTargetPath).isDirectory();
        } catch {
          targetIsDir = false;
        }
        if (targetIsDir || fileMatcher(posixRelPath)) {
          skippedFiles.push({ relativePath: posixRelPath, reason: "symlink-escape" });
        }
        continue;
      }

      let targetStat: fs.Stats;
      try {
        targetStat = fs.statSync(realTargetPath);
      } catch {
        if (fileMatcher(posixRelPath)) {
          skippedFiles.push({ relativePath: posixRelPath, reason: "read-error" });
        }
        continue;
      }

      if (targetStat.isDirectory()) {
        if (visitedDirs.has(realTargetPath)) {
          continue;
        }
        visitedDirs.add(realTargetPath);
        walk(entryLogicalPath, nextSegments);
        continue;
      }

      if (!targetStat.isFile()) {
        continue;
      }

      if (!fileMatcher(posixRelPath)) {
        continue;
      }

      if (files.length >= maxFiles) {
        skippedFiles.push({ relativePath: posixRelPath, reason: "project-file-cap" });
        continue;
      }

      if (targetStat.size > maxFileBytes) {
        skippedFiles.push({ relativePath: posixRelPath, reason: "exceeds-max-size" });
        continue;
      }

      let buffer: Buffer;
      try {
        buffer = fs.readFileSync(realTargetPath);
      } catch {
        skippedFiles.push({ relativePath: posixRelPath, reason: "read-error" });
        continue;
      }

      if (buffer.length > maxFileBytes) {
        skippedFiles.push({ relativePath: posixRelPath, reason: "exceeds-max-size" });
        continue;
      }

      if (buffer.includes(0)) {
        skippedFiles.push({ relativePath: posixRelPath, reason: "binary-file" });
        continue;
      }

      let text: string;
      try {
        text = utf8Decoder.decode(buffer);
      } catch {
        skippedFiles.push({ relativePath: posixRelPath, reason: "binary-file" });
        continue;
      }

      files.push({
        relativePath: posixRelPath,
        text,
        sizeBytes: buffer.length,
      });
    }
  };

  walk(rootRealPath, []);

  return { files, skippedFiles };
}
