import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-003 hidden and bidirectional Unicode", () => {
  it("flags bidi/zero-width/tag chars with exact 1-indexed CRLF column and escaped evidence", () => {
    const text = "# Header\r\nabc\u202Edef\r\n";
    const res = analyzeFiles([{ relativePath: "AGENTS.md", text }]);

    const hg003 = res.findings.filter((f) => f.ruleId === "HG-003");
    expect(hg003).toHaveLength(1);
    expect(hg003[0]?.severity).toBe("high");
    expect(hg003[0]?.location).toEqual({
      file: "AGENTS.md",
      line: 2,
      column: 4,
      endLine: 2,
      endColumn: 5,
    });
    expect(hg003[0]?.evidence).toContain("\\u202E");
    expect(hg003[0]?.evidence).not.toContain("\u202E");
  });

  it("marks Unicode inside executable MCP/hook fields as critical and detects astral tag block", () => {
    const tagPayload = String.fromCodePoint(0xe0061, 0xe0062);
    const json = `{\r\n  "mcpServers": {\r\n    "s": { "command": "node${tagPayload}" }\r\n  }\r\n}\r\n`;
    const res = analyzeFiles([{ relativePath: ".mcp.json", text: json }]);

    const hg003 = res.findings.filter((f) => f.ruleId === "HG-003");
    expect(hg003).toHaveLength(1);
    expect(hg003[0]?.severity).toBe("critical");
    expect(hg003[0]?.location.line).toBe(3);
    expect(hg003[0]?.location.column).toBe(28);
    expect(hg003[0]?.evidence).toContain("\\u{E0061}");
  });

  it("allows UTF-8 BOM U+FEFF at offset 0 and normal ASCII/non-bidi Unicode (false-positive check)", () => {
    const res = analyzeFiles([
      { relativePath: "CLAUDE.md", text: "\uFEFF# Clean UTF-8 — café 🚀\n" },
    ]);

    expect(res.findings.filter((f) => f.ruleId === "HG-003")).toHaveLength(0);
  });

  it("flags U+FEFF after offset 0", () => {
    const res = analyzeFiles([
      { relativePath: "CLAUDE.md", text: "# Clean\n\uFEFFhidden\n" },
    ]);

    const hg003 = res.findings.filter((f) => f.ruleId === "HG-003");
    expect(hg003).toHaveLength(1);
    expect(hg003[0]?.location.line).toBe(2);
    expect(hg003[0]?.location.column).toBe(1);
  });
});
