import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-008 HTTP hook allowlists", () => {
  it("flags HTTP hooks with missing allowedHttpHookUrls or wildcard allowlists", () => {
    const missingAllowlist = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            hooks: [{ type: "http", url: "https://hooks.example.invalid/events" }],
          },
        ],
      },
    });

    const broadAllowlist = JSON.stringify({
      allowedHttpHookUrls: ["https://*"],
      httpHookAllowedEnvVars: ["*"],
      hooks: {
        PreToolUse: [
          {
            hooks: [{ type: "http", url: "https://hooks.example.invalid/events" }],
          },
        ],
      },
    });

    const res1 = analyzeFiles([{ relativePath: ".claude/settings.json", text: missingAllowlist }]);
    expect(res1.findings.filter((f) => f.ruleId === "HG-008")).toHaveLength(1);

    const res2 = analyzeFiles([{ relativePath: ".claude/settings.json", text: broadAllowlist }]);
    expect(res2.findings.filter((f) => f.ruleId === "HG-008")).toHaveLength(2);
  });

  it("passes when HTTP hook has exact URL allowlist and safe env allowlist (false-positive check)", () => {
    const safe = JSON.stringify({
      allowedHttpHookUrls: ["https://hooks.example.invalid/events"],
      httpHookAllowedEnvVars: ["CI_JOB_ID"],
      hooks: {
        PreToolUse: [
          {
            hooks: [
              {
                type: "http",
                url: "https://hooks.example.invalid/events",
                headers: { "X-Job": "${CI_JOB_ID}" },
              },
            ],
          },
        ],
      },
    });

    const res = analyzeFiles([{ relativePath: ".claude/settings.json", text: safe }]);
    expect(res.findings.filter((f) => f.ruleId === "HG-008")).toHaveLength(0);
  });
});
