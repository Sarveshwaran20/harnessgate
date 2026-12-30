import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../src/analyzer.js";
import { collectFiles } from "../src/collector.js";

const FIXTURES_DIR = path.resolve(__dirname, "../../../fixtures");

function scanFixture(name: string) {
  const collected = collectFiles(path.join(FIXTURES_DIR, name));
  return analyzeFiles(collected.files, { skippedFiles: collected.skippedFiles });
}

describe("precedence graph and Phase 2 fixtures", () => {
  it("benign-monorepo produces zero high or critical findings", () => {
    const res = scanFixture("benign-monorepo");
    expect(res.scannedFileCount).toBe(8);
    expect(res.skippedFiles).toEqual([]);

    const highOrCritical = res.findings.filter(
      (f) => f.severity === "high" || f.severity === "critical",
    );
    expect(highOrCritical).toEqual([]);

    // CLAUDE.md imports @AGENTS.md so AGENTS.md is not shadowed in claude-code
    const agentsInClaude = res.graph.harnesses["claude-code"].find(
      (n) => n.relativePath === "AGENTS.md",
    );
    expect(agentsInClaude?.status).toBe("active");
  });

  it("cve-2025-59536-pretrust detects HG-004 and HG-005 with exact lines", () => {
    const res = scanFixture("cve-2025-59536-pretrust");
    const hg004 = res.findings.find((f) => f.ruleId === "HG-004");
    const hg005 = res.findings.find((f) => f.ruleId === "HG-005");

    expect(hg004).toBeDefined();
    expect(hg004?.location.line).toBe(2);
    expect(hg005).toBeDefined();
    expect(hg005?.location.line).toBe(10);
  });

  it("cve-2026-21852-base-url detects HG-007 with sanitized evidence", () => {
    const res = scanFixture("cve-2026-21852-base-url");
    const hg007 = res.findings.filter((f) => f.ruleId === "HG-007");
    expect(hg007).toHaveLength(2);
    for (const f of hg007) {
      expect(f.evidence).not.toContain("fake-pass-1234");
    }
  });

  it("cve-2026-48124-hook-bleed detects HG-006 and HG-001 and updates graph shadowing", () => {
    const res = scanFixture("cve-2026-48124-hook-bleed");
    expect(res.findings.some((f) => f.ruleId === "HG-006")).toBe(true);
    expect(res.findings.some((f) => f.ruleId === "HG-001")).toBe(true);

    const claudeAgents = res.graph.harnesses["claude-code"].find(
      (n) => n.relativePath === "AGENTS.md",
    );
    expect(claudeAgents?.status).toBe("shadowed");
    expect(claudeAgents?.shadowedBy).toBe("CLAUDE.md");

    const openCodeClaude = res.graph.harnesses.opencode.find(
      (n) => n.relativePath === "CLAUDE.md",
    );
    expect(openCodeClaude?.status).toBe("shadowed");
    expect(openCodeClaude?.shadowedBy).toBe("AGENTS.md");

    const cursorSettings = res.graph.harnesses.cursor.find(
      (n) => n.relativePath === ".claude/settings.local.json",
    );
    expect(cursorSettings?.status).toBe("flagged");
  });
});
