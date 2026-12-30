import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../src/analyzer.js";

describe("inline suppressions", () => {
  it("keeps suppressed findings in results with suppressed=true, location, and suppressedCount", () => {
    const jsonc = [
      "{",
      '  "mcpServers": {',
      '    "s": {',
      "      // harnessgate-disable-next-line HG-009",
      '      "command": "npx",',
      '      "args": ["-y", "example.invalid"]',
      "    }",
      "  }",
      "}",
    ].join("\n");

    const res = analyzeFiles([{ relativePath: ".mcp.json", text: jsonc }]);
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0]?.ruleId).toBe("HG-009");
    expect(res.findings[0]?.suppressed).toBe(true);
    expect(res.findings[0]?.suppression?.location.file).toBe(".mcp.json");
    expect(res.findings[0]?.suppression?.location.line).toBe(4);
    expect(res.suppressedCount).toBe(1);
  });

  it("supports # comments in TOML and <!-- --> comments in Markdown", () => {
    const toml = [
      "[mcp_servers.demo]",
      "# harnessgate-disable-next-line HG-009",
      'command = "sudo"',
      'args = ["node", "srv.js"]',
    ].join("\n");

    const md = [
      "# Guide",
      "<!-- harnessgate-disable-next-line HG-003 -->",
      "Line with intentional bidi \u202E marker",
    ].join("\n");

    const res = analyzeFiles([
      { relativePath: ".codex/config.toml", text: toml },
      { relativePath: "CLAUDE.md", text: md },
    ]);

    expect(res.suppressedCount).toBe(2);
    expect(res.findings.every((f) => f.suppressed === true)).toBe(true);
  });

  it("ignores malformed suppression directives", () => {
    const jsonc = [
      "{",
      '  "mcpServers": {',
      '    "s": {',
      "      // harnessgate-disable-next-line",
      '      "command": "npx",',
      '      "args": ["-y", "example.invalid"]',
      "    }",
      "  }",
      "}",
    ].join("\n");

    const res = analyzeFiles([{ relativePath: ".mcp.json", text: jsonc }]);
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0]?.suppressed).toBeUndefined();
    expect(res.suppressedCount).toBe(0);
  });

  it("ignores all inline suppressions when noInlineSuppressions is true", () => {
    const jsonc = [
      "{",
      '  "mcpServers": {',
      '    "s": {',
      "      // harnessgate-disable-next-line HG-009",
      '      "command": "npx",',
      '      "args": ["-y", "example.invalid"]',
      "    }",
      "  }",
      "}",
    ].join("\n");

    const res = analyzeFiles(
      [{ relativePath: ".mcp.json", text: jsonc }],
      { noInlineSuppressions: true },
    );
    expect(res.findings).toHaveLength(1);
    expect(res.findings[0]?.suppressed).toBeUndefined();
    expect(res.suppressedCount).toBe(0);
  });
});
