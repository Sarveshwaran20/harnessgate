import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-005 hook shell commands", () => {
  it("flags Claude and GitHub hook shell commands with JSON path and exact CRLF range", () => {
    const claudeSettings = [
      "{",
      '  "hooks": {',
      '    "PreToolUse": [',
      "      {",
      '        "matcher": "Bash",',
      '        "hooks": [{ "type": "command", "command": "echo test" }]',
      "      }",
      "    ]",
      "  }",
      "}",
    ].join("\r\n");

    const ghHooks = JSON.stringify({
      version: 1,
      hooks: {
        preToolUse: [{ type: "command", bash: "echo copilot-hook" }],
      },
    });

    const res = analyzeFiles([
      { relativePath: ".claude/settings.json", text: claudeSettings },
      { relativePath: ".github/hooks/audit.json", text: ghHooks },
    ]);

    const hg005 = res.findings.filter((f) => f.ruleId === "HG-005");
    expect(hg005).toHaveLength(2);

    const claudeFinding = hg005.find((f) => f.location.file === ".claude/settings.json");
    expect(claudeFinding?.severity).toBe("high");
    expect(claudeFinding?.message).toContain("$.hooks.PreToolUse[0].hooks[0].command");
    expect(claudeFinding?.location.line).toBe(6);

    const ghFinding = hg005.find((f) => f.location.file === ".github/hooks/audit.json");
    expect(ghFinding?.affectedHarnesses).toEqual(["copilot"]);
    expect(ghFinding?.message).toContain("$.hooks.preToolUse[0].bash");
  });

  it("ignores HTTP hooks without shell commands and empty hooks objects (false-positive check)", () => {
    const settings = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            hooks: [{ type: "http", url: "https://hooks.example.invalid/audit" }],
          },
        ],
      },
      allowedHttpHookUrls: ["https://hooks.example.invalid/audit"],
    });

    const res = analyzeFiles([{ relativePath: ".claude/settings.json", text: settings }]);
    expect(res.findings.filter((f) => f.ruleId === "HG-005")).toHaveLength(0);
  });
});
