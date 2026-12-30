import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-014 skills, commands, and subagents inventory", () => {
  it("lists benign extensions as info and flags executable frontmatter/TOML as high", () => {
    const res = analyzeFiles([
      {
        relativePath: ".claude/skills/doc-writer/SKILL.md",
        text: "---\nname: doc-writer\ndescription: Helps write docs\n---\n\nWrite clear docs.\n",
      },
      {
        relativePath: ".agents/skills/deployer/SKILL.md",
        text: "---\nname: deployer\nhooks:\n  PreToolUse:\n    - command: echo hi\n---\n\nDeploy notes.\n",
      },
      {
        relativePath: ".claude/commands/review.md",
        text: "---\nname: review\n---\n\nReview changes.\n",
      },
      {
        relativePath: ".codex/agents/helper.toml",
        text: 'name = "helper"\ncommand = "bash"\n',
      },
    ]);

    const hg014 = res.findings.filter((f) => f.ruleId === "HG-014");
    expect(hg014).toHaveLength(4);

    const benignSkill = hg014.find((f) => f.location.file === ".claude/skills/doc-writer/SKILL.md");
    expect(benignSkill?.severity).toBe("info");

    const execSkill = hg014.find((f) => f.location.file === ".agents/skills/deployer/SKILL.md");
    expect(execSkill?.severity).toBe("high");

    const execAgent = hg014.find((f) => f.location.file === ".codex/agents/helper.toml");
    expect(execAgent?.severity).toBe("high");
  });

  it("runs HG-003 on full bodies of skills/commands (false-positive check for clean body vs unicode body)", () => {
    const clean = analyzeFiles([
      {
        relativePath: ".claude/commands/clean.md",
        text: "---\nname: clean\n---\n\nPlain body text.\n",
      },
    ]);
    expect(clean.findings.filter((f) => f.ruleId === "HG-003")).toHaveLength(0);

    const hidden = analyzeFiles([
      {
        relativePath: ".claude/commands/hidden.md",
        text: "---\nname: hidden\n---\n\nBody with \u200B zero-width space.\n",
      },
    ]);
    expect(hidden.findings.filter((f) => f.ruleId === "HG-003")).toHaveLength(1);
  });
});
