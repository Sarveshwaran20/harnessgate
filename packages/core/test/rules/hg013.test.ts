import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-013 .vscode/mcp.json deprecation and ${input:id}", () => {
  it("reports info when .vscode/mcp.json is present without ${input:id}", () => {
    const res = analyzeFiles([
      {
        relativePath: ".vscode/mcp.json",
        text: JSON.stringify({
          servers: { local: { command: "node", args: ["./srv.js"] } },
        }),
      },
    ]);

    const hg013 = res.findings.filter((f) => f.ruleId === "HG-013");
    expect(hg013).toHaveLength(1);
    expect(hg013[0]?.severity).toBe("info");
    expect(hg013[0]?.message).toContain("February 2027");
  });

  it("reports medium when .vscode/mcp.json uses ${input:id}", () => {
    const res = analyzeFiles([
      {
        relativePath: ".vscode/mcp.json",
        text: JSON.stringify({
          servers: {
            local: { command: "node", env: { KEY: "${input:apiKey}" } },
          },
        }),
      },
    ]);

    const hg013 = res.findings.filter((f) => f.ruleId === "HG-013");
    expect(hg013).toHaveLength(1);
    expect(hg013[0]?.severity).toBe("medium");
  });

  it("does not trigger on .mcp.json (false-positive check)", () => {
    const res = analyzeFiles([
      {
        relativePath: ".mcp.json",
        text: JSON.stringify({
          mcpServers: { local: { command: "node", args: ["./srv.js"] } },
        }),
      },
    ]);

    expect(res.findings.filter((f) => f.ruleId === "HG-013")).toHaveLength(0);
  });
});
