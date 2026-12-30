import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-011 interpolation syntax compatibility", () => {
  it("flags ${input:id} outside .vscode/mcp.json and raw ${VAR} inside .vscode/mcp.json", () => {
    const res = analyzeFiles([
      {
        relativePath: ".mcp.json",
        text: JSON.stringify({
          mcpServers: { a: { command: "node", env: { KEY: "${input:apiKey}" } } },
        }),
      },
      {
        relativePath: ".github/mcp.json",
        text: JSON.stringify({
          mcpServers: { b: { command: "node", env: { KEY: "${input:ghKey}" } } },
        }),
      },
      {
        relativePath: ".vscode/mcp.json",
        text: JSON.stringify({
          servers: { c: { command: "node", env: { KEY: "${MY_RAW_VAR}" } } },
        }),
      },
    ]);

    const hg011 = res.findings.filter((f) => f.ruleId === "HG-011");
    expect(hg011).toHaveLength(3);
    expect(hg011.every((f) => f.severity === "medium")).toBe(true);
  });

  it("allows valid format-specific interpolation and VS Code predefined variables (false-positive check)", () => {
    const res = analyzeFiles([
      {
        relativePath: ".mcp.json",
        text: JSON.stringify({
          mcpServers: { a: { command: "node", env: { KEY: "${MY_VAR}" } } },
        }),
      },
      {
        relativePath: ".vscode/mcp.json",
        text: JSON.stringify({
          servers: {
            b: {
              command: "node",
              args: ["${workspaceFolder}/srv.js"],
              env: { KEY: "${env:MY_VAR}", PROMPT: "${input:myPrompt}" },
            },
          },
        }),
      },
    ]);

    expect(res.findings.filter((f) => f.ruleId === "HG-011")).toHaveLength(0);
  });
});
