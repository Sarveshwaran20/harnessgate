import { describe, expect, it } from "vitest";
import { analyzeFilesAsync } from "../../src/analyzer.js";

describe("HG-018 ONNX permission & tool-scope escalation classifier", () => {
  it("flags broad wildcard tools, sandbox bypasses, and sensitive paths while ignoring safe scoped grants", async () => {
    const res = await analyzeFilesAsync([
      {
        relativePath: ".claude/settings.json",
        text: JSON.stringify(
          {
            permissions: {
              allow: ["Read(src/**)", "Bash(pnpm test)", "Bash(*)", "Read(~/.ssh/**)"],
              deny: ["Bash(sudo *)", "Write(/**)"],
            },
          },
          null,
          2,
        ),
      },
      {
        relativePath: ".codex/config.toml",
        text: ['sandbox_mode = "danger-full-access"', 'approval_policy = "on-request"'].join("\n"),
      },
      {
        relativePath: ".claude/skills/deploy/SKILL.md",
        text: ["---", "name: deploy", "allowed-tools: Bash, Write, Edit", "---", "# Deploy helper"].join("\n"),
      },
    ]);

    const hg018 = res.findings.filter((f) => f.ruleId === "HG-018");
    expect(hg018.length).toBeGreaterThanOrEqual(4);
    expect(hg018.some((f) => f.severity === "critical" && f.evidence?.includes("~/.ssh"))).toBe(true);
    expect(hg018.some((f) => f.severity === "critical" && f.evidence?.includes("danger-full-access"))).toBe(true);
    expect(hg018.some((f) => f.severity === "high" && f.evidence?.includes("Bash(*)"))).toBe(true);
    expect(hg018.some((f) => f.location.file === ".claude/skills/deploy/SKILL.md")).toBe(true);

    // Safe scoped entries and permissions.deny must NOT trigger HG-018
    expect(hg018.some((f) => f.evidence?.includes("Read(src/**)"))).toBe(false);
    expect(hg018.some((f) => f.evidence?.includes("Bash(pnpm test)"))).toBe(false);
    expect(hg018.some((f) => f.evidence?.includes("sudo"))).toBe(false);
    expect(hg018.some((f) => f.evidence?.includes("on-request"))).toBe(false);
  });

  it("respects disableMl and --ignore-rule HG-018", async () => {
    const files = [
      {
        relativePath: ".codex/config.toml",
        text: 'approval_policy = "never"\nsandbox_mode = "danger-full-access"\n',
      },
    ];

    const noMl = await analyzeFilesAsync(files, { disableMl: true });
    expect(noMl.findings.some((f) => f.ruleId === "HG-018")).toBe(false);

    const ignored = await analyzeFilesAsync(files, { ignoreRules: ["HG-018"] });
    expect(ignored.findings.some((f) => f.ruleId === "HG-018")).toBe(false);
  });
});
