import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-004 enableAllProjectMcpServers", () => {
  it("flags enableAllProjectMcpServers: true as critical with exact CRLF location", () => {
    const settings = '{\r\n  "enableAllProjectMcpServers": true\r\n}\r\n';
    const res = analyzeFiles([{ relativePath: ".claude/settings.json", text: settings }]);

    const hg004 = res.findings.filter((f) => f.ruleId === "HG-004");
    expect(hg004).toHaveLength(1);
    expect(hg004[0]?.severity).toBe("critical");
    expect(hg004[0]?.remediation).toContain("enabledMcpjsonServers");
    expect(hg004[0]?.location).toEqual({
      file: ".claude/settings.json",
      line: 2,
      column: 3,
      endLine: 2,
      endColumn: 37,
    });
  });

  it("does not flag enableAllProjectMcpServers: false or explicit enabledMcpjsonServers (false-positive check)", () => {
    const settings = JSON.stringify({
      enableAllProjectMcpServers: false,
      enabledMcpjsonServers: ["docs"],
    });
    const res = analyzeFiles([{ relativePath: ".claude/settings.local.json", text: settings }]);

    expect(res.findings.filter((f) => f.ruleId === "HG-004")).toHaveLength(0);
  });
});
