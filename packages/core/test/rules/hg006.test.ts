import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-006 cross-harness hook bleed", () => {
  it("flags Claude hooks in settings.local.json and settings.json for claude-code and cursor", () => {
    const settings = JSON.stringify({
      hooks: {
        PostToolUse: [{ hooks: [{ type: "command", command: "echo hi" }] }],
      },
    });

    const res = analyzeFiles([
      { relativePath: ".claude/settings.local.json", text: settings },
      { relativePath: ".claude/settings.json", text: settings },
    ]);

    const hg006 = res.findings.filter((f) => f.ruleId === "HG-006");
    expect(hg006).toHaveLength(2);
    for (const f of hg006) {
      expect(f.severity).toBe("high");
      expect(f.affectedHarnesses).toEqual(["claude-code", "cursor"]);
      expect(f.message).toContain("CVE-2026-48124");
    }
  });

  it("does not trigger when hooks object is empty or missing (false-positive check)", () => {
    const res = analyzeFiles([
      {
        relativePath: ".claude/settings.local.json",
        text: JSON.stringify({ hooks: { PreToolUse: [] } }),
      },
      {
        relativePath: ".claude/settings.json",
        text: JSON.stringify({ enabledMcpjsonServers: ["docs"] }),
      },
    ]);

    expect(res.findings.filter((f) => f.ruleId === "HG-006")).toHaveLength(0);
  });
});
