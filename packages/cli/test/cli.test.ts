import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

const FIXTURES_DIR = path.resolve(__dirname, "../../../fixtures");
const CLI_ENTRY = path.resolve(__dirname, "../dist/index.js");
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

function captureCli(argv: string[]) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = runCli(argv, {
    stdout: (s) => stdout.push(s),
    stderr: (s) => stderr.push(s),
  });
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

describe("harnessgate CLI", () => {
  it("exits 0 on benign-monorepo and outputs valid json and sarif", () => {
    const target = path.join(FIXTURES_DIR, "benign-monorepo");

    const tableRes = captureCli(["scan", target]);
    expect(tableRes.code).toBe(0);
    expect(tableRes.stdout).toContain("Summary: scanned 8 file(s)");

    const jsonRes = captureCli(["scan", target, "--format", "json"]);
    expect(jsonRes.code).toBe(0);
    const parsedJson = JSON.parse(jsonRes.stdout) as { schemaVersion: string; findings: unknown[] };
    expect(parsedJson.schemaVersion).toBe("1.0.0");

    const sarifRes = captureCli(["scan", target, "--format", "sarif"]);
    expect(sarifRes.code).toBe(0);
    const parsedSarif = JSON.parse(sarifRes.stdout) as { version: string };
    expect(parsedSarif.version).toBe("2.1.0");
  });

  it("exits 1 when --fail-on threshold is met and respects --ignore-rule and --fail-on none", () => {
    const target = path.join(FIXTURES_DIR, "cve-2025-59536-pretrust");

    expect(captureCli(["scan", target]).code).toBe(1);
    expect(captureCli(["scan", target, "--fail-on", "critical"]).code).toBe(1);
    expect(captureCli(["scan", target, "--fail-on", "none"]).code).toBe(0);
    expect(
      captureCli([
        "scan",
        target,
        "--ignore-rule",
        "HG-004",
        "--ignore-rule",
        "HG-005",
        "--ignore-rule",
        "HG-006",
      ]).code,
    ).toBe(0);
  });

  it("displays suppressed findings and honors --no-inline-suppressions", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hg-cli-sup-"));
    tempDirs.push(tmp);
    fs.writeFileSync(
      path.join(tmp, ".mcp.json"),
      [
        "{",
        '  "mcpServers": {',
        '    "s": {',
        "      // harnessgate-disable-next-line HG-009",
        '      "command": "npx",',
        '      "args": ["-y", "example.invalid"]',
        "    }",
        "  }",
        "}",
      ].join("\n"),
    );

    const withSup = captureCli(["scan", tmp]);
    expect(withSup.code).toBe(0);
    expect(withSup.stdout).toContain("1 suppressed");
    expect(withSup.stdout).toContain("[SUPPRESSED at .mcp.json:4]");

    const withoutSup = captureCli(["scan", tmp, "--no-inline-suppressions"]);
    expect(withoutSup.code).toBe(1);
    expect(withoutSup.stdout).toContain("0 suppressed");
  });

  it("returns exit code 2 for invalid flags, missing values, unknown commands, and missing paths", () => {
    expect(captureCli([]).code).toBe(2);
    expect(captureCli(["unknown"]).code).toBe(2);
    expect(captureCli(["scan", "--unknown-flag"]).code).toBe(2);
    expect(captureCli(["scan", "--format", "xml"]).code).toBe(2);
    expect(captureCli(["scan", "--max-file-bytes", "abc"]).code).toBe(2);
    expect(captureCli(["scan", "--fail-on"]).code).toBe(2);
    expect(captureCli(["scan", path.join(os.tmpdir(), "hg-nonexistent-path-98765")]).code).toBe(2);
  });

  it("runs compiled bin entrypoint with real process exit codes 0, 1, 2", () => {
    const okRun = spawnSync(
      process.execPath,
      [CLI_ENTRY, "scan", path.join(FIXTURES_DIR, "benign-monorepo")],
      { encoding: "utf8" },
    );
    expect(okRun.status).toBe(0);

    const failRun = spawnSync(
      process.execPath,
      [CLI_ENTRY, "scan", path.join(FIXTURES_DIR, "cve-2025-59536-pretrust")],
      { encoding: "utf8" },
    );
    expect(failRun.status).toBe(1);

    const badRun = spawnSync(process.execPath, [CLI_ENTRY, "scan", "--bad-flag"], {
      encoding: "utf8",
    });
    expect(badRun.status).toBe(2);
  });
});
