import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CollectorError,
  DEFAULT_MAX_FILE_BYTES,
  collectFiles,
  isTargetHarnessFile,
  isWithinRoot,
  toPosixPath,
} from "../src/collector.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeTargetFile(baseDir: string, relPath: string, content: string | Buffer): void {
  const fullPath = path.join(baseDir, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("isTargetHarnessFile", () => {
  it("matches all supported root and nested harness files case-sensitively", () => {
    const shouldMatch = [
      "AGENTS.md",
      "AGENTS.override.md",
      "CLAUDE.md",
      "CLAUDE.local.md",
      "GEMINI.md",
      ".mcp.json",
      ".claude/CLAUDE.md",
      ".claude/settings.json",
      ".claude/settings.local.json",
      ".claude/rules/security.md",
      ".claude/rules/nested/policy.md",
      ".claude/commands/deploy.md",
      ".claude/skills/lint-fix/SKILL.md",
      ".agents/skills/review/SKILL.md",
      ".cursor/mcp.json",
      ".cursor/rules/ts.mdc",
      ".github/copilot-instructions.md",
      ".github/instructions/api.instructions.md",
      ".github/hooks/pre-tool.json",
      ".github/mcp.json",
      ".vscode/mcp.json",
      ".codex/config.toml",
      ".codex/agents/reviewer.toml",
      "packages/web/AGENTS.md",
      "packages/web/.claude/settings.local.json",
      "apps/api/.codex/config.toml",
    ];

    for (const p of shouldMatch) {
      expect(isTargetHarnessFile(p), `expected match for ${p}`).toBe(true);
    }

    const shouldNotMatch = [
      "",
      "README.md",
      "src/index.ts",
      "claude.md",
      "agents.md",
      "packages/web/claude.md",
      ".git/CLAUDE.md",
      "node_modules/pkg/AGENTS.md",
      ".claude/skills/a/b/SKILL.md",
      ".claude/skills/a/CLAUDE.md",
      ".vscode/settings.json",
      ".github/workflows/ci.yml",
      ".cursor/rules/readme.md",
    ];

    for (const p of shouldNotMatch) {
      expect(isTargetHarnessFile(p), `expected non-match for ${p}`).toBe(false);
    }
  });
});

describe("path utilities", () => {
  it("normalizes platform separators to POSIX forward slashes", () => {
    const joined = ["packages", "app", ".claude", "settings.json"].join(path.sep);
    expect(toPosixPath(joined)).toBe("packages/app/.claude/settings.json");
  });

  it("enforces strict root containment without prefix collision bypass", () => {
    const root = path.resolve("/tmp/repo");
    expect(isWithinRoot(root, path.resolve("/tmp/repo"))).toBe(true);
    expect(isWithinRoot(root, path.resolve("/tmp/repo/CLAUDE.md"))).toBe(true);
    expect(isWithinRoot(root, path.resolve("/tmp/repo-evil/CLAUDE.md"))).toBe(false);
    expect(isWithinRoot(root, path.resolve("/tmp/CLAUDE.md"))).toBe(false);
  });
});

describe("collectFiles", () => {
  it("collects root and nested config files while skipping .git and node_modules", () => {
    const root = makeTempDir("hg-collect-");
    writeTargetFile(root, "CLAUDE.md", "# Root\n");
    writeTargetFile(root, "packages/api/AGENTS.md", "# API\n");
    writeTargetFile(root, "packages/api/.claude/settings.json", "{}\n");
    writeTargetFile(root, "src/index.ts", "export const x = 1;\n");
    writeTargetFile(root, ".git/CLAUDE.md", "# ignored\n");
    writeTargetFile(root, "node_modules/dep/AGENTS.md", "# ignored\n");

    const result = collectFiles(root);
    const paths = result.files.map((f) => f.relativePath);

    expect(paths).toEqual([
      "CLAUDE.md",
      "packages/api/.claude/settings.json",
      "packages/api/AGENTS.md",
    ]);
    expect(result.skippedFiles).toEqual([]);
  });

  it("blocks escaping file symlinks, directory symlinks, and prefix-collision paths", () => {
    const base = makeTempDir("hg-symlink-");
    const repo = path.join(base, "repo");
    const outsidePrefixCollision = path.join(base, "repo-outside");
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(outsidePrefixCollision, { recursive: true });

    const secretFile = path.join(outsidePrefixCollision, "secret.md");
    fs.writeFileSync(secretFile, "SECRET");
    fs.writeFileSync(path.join(outsidePrefixCollision, "AGENTS.md"), "OUTSIDE");

    writeTargetFile(repo, "CLAUDE.md", "# Safe\n");
    fs.symlinkSync(secretFile, path.join(repo, "AGENTS.md"));
    fs.symlinkSync(outsidePrefixCollision, path.join(repo, "linked-outside"));
    fs.symlinkSync(path.join(repo, "missing-target.md"), path.join(repo, "GEMINI.md"));

    const result = collectFiles(repo);
    expect(result.files.map((f) => f.relativePath)).toEqual(["CLAUDE.md"]);
    expect(result.skippedFiles).toEqual([
      { relativePath: "AGENTS.md", reason: "symlink-escape" },
      { relativePath: "GEMINI.md", reason: "broken-symlink" },
      { relativePath: "linked-outside", reason: "symlink-escape" },
    ]);
  });

  it("handles internal directory symlink loops without hanging", () => {
    const repo = makeTempDir("hg-loop-");
    writeTargetFile(repo, "packages/a/CLAUDE.md", "# A\n");
    fs.symlinkSync(path.join(repo, "packages"), path.join(repo, "packages/a/loop"));

    const result = collectFiles(repo);
    expect(result.files.map((f) => f.relativePath)).toEqual(["packages/a/CLAUDE.md"]);
  });

  it("enforces the 2 MiB size cap and custom maxFileBytes", () => {
    const repo = makeTempDir("hg-size-");
    writeTargetFile(repo, "CLAUDE.md", Buffer.alloc(DEFAULT_MAX_FILE_BYTES, 0x61));
    writeTargetFile(repo, "AGENTS.md", Buffer.alloc(DEFAULT_MAX_FILE_BYTES + 1, 0x62));

    const defaultResult = collectFiles(repo);
    expect(defaultResult.files.map((f) => f.relativePath)).toEqual(["CLAUDE.md"]);
    expect(defaultResult.files[0]?.sizeBytes).toBe(DEFAULT_MAX_FILE_BYTES);
    expect(defaultResult.skippedFiles).toEqual([
      { relativePath: "AGENTS.md", reason: "exceeds-max-size" },
    ]);

    const strictResult = collectFiles(repo, { maxFileBytes: 100 });
    expect(strictResult.files).toEqual([]);
    expect(strictResult.skippedFiles).toEqual([
      { relativePath: "AGENTS.md", reason: "exceeds-max-size" },
      { relativePath: "CLAUDE.md", reason: "exceeds-max-size" },
    ]);
  });

  it("skips binary files and invalid UTF-8 files with reasons", () => {
    const repo = makeTempDir("hg-bin-");
    writeTargetFile(repo, "CLAUDE.md", Buffer.from([0x61, 0x00, 0x62]));
    writeTargetFile(repo, "AGENTS.md", Buffer.from([0xff, 0xfe, 0xfd]));
    writeTargetFile(repo, "GEMINI.md", "# Valid UTF-8\n");

    const result = collectFiles(repo);
    expect(result.files.map((f) => f.relativePath)).toEqual(["GEMINI.md"]);
    expect(result.skippedFiles).toEqual([
      { relativePath: "AGENTS.md", reason: "binary-file" },
      { relativePath: "CLAUDE.md", reason: "binary-file" },
    ]);
  });

  it("throws CollectorError for missing or non-directory roots", () => {
    const missing = path.join(os.tmpdir(), "hg-does-not-exist-99999");
    expect(() => collectFiles(missing)).toThrow(CollectorError);

    const dir = makeTempDir("hg-file-root-");
    const fileRoot = path.join(dir, "file.txt");
    fs.writeFileSync(fileRoot, "hello");
    expect(() => collectFiles(fileRoot)).toThrow(CollectorError);
  });
});
