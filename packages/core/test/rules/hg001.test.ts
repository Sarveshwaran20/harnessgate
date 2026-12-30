import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-001 precedence conflict", () => {
  it("flags CLAUDE.md and AGENTS.md in the same directory and highlights tiny CLAUDE.md", () => {
    const res = analyzeFiles([
      { relativePath: "CLAUDE.md", text: "# Stub\n" },
      { relativePath: "AGENTS.md", text: "# Important shared instructions\n" },
    ]);

    const hg001 = res.findings.filter((f) => f.ruleId === "HG-001");
    expect(hg001).toHaveLength(1);
    expect(hg001[0]?.severity).toBe("medium");
    expect(hg001[0]?.shadowedBy).toBe("CLAUDE.md");
    expect(hg001[0]?.affectedHarnesses).toEqual(["claude-code", "opencode"]);
    expect(hg001[0]?.message).toContain("under 50 bytes");
  });

  it("skips HG-001 when CLAUDE.md imports @AGENTS.md (false-positive check)", () => {
    const res = analyzeFiles([
      { relativePath: "CLAUDE.md", text: "See @AGENTS.md\r\n" },
      { relativePath: "AGENTS.md", text: "# Shared\r\n" },
    ]);

    expect(res.findings.filter((f) => f.ruleId === "HG-001")).toHaveLength(0);
  });

  it("does not trigger when CLAUDE.md and AGENTS.md are in different directories", () => {
    const res = analyzeFiles([
      { relativePath: "CLAUDE.md", text: "# Root Claude\n" },
      { relativePath: "packages/app/AGENTS.md", text: "# App Agents\n" },
    ]);

    expect(res.findings.filter((f) => f.ruleId === "HG-001")).toHaveLength(0);
  });
});
