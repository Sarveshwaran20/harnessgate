import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { analyzeFiles } from "../src/analyzer.js";
import { collectFiles } from "../src/collector.js";

const FIXTURES_DIR = path.resolve(__dirname, "../../../fixtures");
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Phase 3 fixtures and performance", () => {
  it("trojan-unicode-shadow triggers HG-001, HG-003, and HG-014", () => {
    const collected = collectFiles(path.join(FIXTURES_DIR, "trojan-unicode-shadow"));
    const res = analyzeFiles(collected.files, { skippedFiles: collected.skippedFiles });

    const ruleIds = new Set(res.findings.map((f) => f.ruleId));
    expect(ruleIds.has("HG-001")).toBe(true);
    expect(ruleIds.has("HG-003")).toBe(true);
    expect(ruleIds.has("HG-014")).toBe(true);

    const hg014 = res.findings.find((f) => f.ruleId === "HG-014");
    expect(hg014?.severity).toBe("high");
  });

  it("mcp-edge-cases triggers HG-009..HG-013 and handles bad JSONC and escaping symlink cleanly", () => {
    const srcFixture = path.join(FIXTURES_DIR, "mcp-edge-cases");
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "hg-mcp-edge-"));
    tempDirs.push(tmpBase);

    const repoCopy = path.join(tmpBase, "repo");
    const outsideDir = path.join(tmpBase, "outside");
    fs.cpSync(srcFixture, repoCopy, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.mkdirSync(path.join(repoCopy, ".github"), { recursive: true });
    const outsideMcp = path.join(outsideDir, "secret.json");
    fs.writeFileSync(outsideMcp, '{"mcpServers":{}}');
    fs.symlinkSync(outsideMcp, path.join(repoCopy, ".github", "mcp.json"));

    const collected = collectFiles(repoCopy);
    const res = analyzeFiles(collected.files, { skippedFiles: collected.skippedFiles });

    const ruleIds = new Set(res.findings.map((f) => f.ruleId));
    expect(ruleIds.has("HG-009")).toBe(true);
    expect(ruleIds.has("HG-010")).toBe(true);
    expect(ruleIds.has("HG-011")).toBe(true);
    expect(ruleIds.has("HG-012")).toBe(true);
    expect(ruleIds.has("HG-013")).toBe(true);

    expect(res.skippedFiles).toContainEqual({
      relativePath: ".github/mcp.json",
      reason: "symlink-escape",
    });
    expect(res.skippedFiles).toContainEqual({
      relativePath: ".cursor/mcp.json",
      reason: "unparseable-jsonc",
    });
  });

  it("scans all fixtures in under 500 ms total", () => {
    const fixtureNames = [
      "benign-monorepo",
      "cve-2025-59536-pretrust",
      "cve-2026-21852-base-url",
      "cve-2026-48124-hook-bleed",
      "trojan-unicode-shadow",
      "mcp-edge-cases",
    ];

    const start = performance.now();
    for (const name of fixtureNames) {
      const collected = collectFiles(path.join(FIXTURES_DIR, name));
      analyzeFiles(collected.files, { skippedFiles: collected.skippedFiles });
    }
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(500);
  });
});
