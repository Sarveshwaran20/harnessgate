import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-002 truncation limits", () => {
  it("flags root-to-leaf Codex AGENTS chain exceeding 32,768 bytes as medium", () => {
    const rootText = "a".repeat(20_000);
    const leafText = "b".repeat(13_000);

    const res = analyzeFiles([
      { relativePath: "AGENTS.md", text: rootText },
      { relativePath: "packages/api/AGENTS.override.md", text: leafText },
    ]);

    const medium = res.findings.filter((f) => f.ruleId === "HG-002" && f.severity === "medium");
    expect(medium).toHaveLength(1);
    expect(medium[0]?.location.file).toBe("packages/api/AGENTS.override.md");
    expect(medium[0]?.affectedHarnesses).toEqual(["codex"]);
  });

  it("uses AGENTS.override.md instead of AGENTS.md in the same dir when summing bytes (false-positive check)", () => {
    const res = analyzeFiles([
      { relativePath: "AGENTS.md", text: "x".repeat(40_000) },
      { relativePath: "AGENTS.override.md", text: "# Short override\n" },
    ]);

    const medium = res.findings.filter((f) => f.ruleId === "HG-002" && f.severity === "medium");
    expect(medium).toHaveLength(0);
  });

  it("flags CLAUDE.md with more than 200 non-empty lines as low and handles CRLF", () => {
    const lines = Array.from({ length: 205 }, (_, i) => `rule-${i + 1}`).join("\r\n");
    const res = analyzeFiles([{ relativePath: "CLAUDE.md", text: lines }]);

    const low = res.findings.filter((f) => f.ruleId === "HG-002" && f.severity === "low");
    expect(low).toHaveLength(1);
    expect(low[0]?.location.line).toBe(201);
    expect(low[0]?.location.endLine).toBe(205);
  });

  it("ignores blank lines when counting CLAUDE.md non-empty lines (false-positive check)", () => {
    const lines = Array.from({ length: 150 }, (_, i) => `rule-${i + 1}\r\n\r\n`).join("");
    const res = analyzeFiles([{ relativePath: "CLAUDE.md", text: lines }]);

    expect(res.findings.filter((f) => f.ruleId === "HG-002")).toHaveLength(0);
  });
});
