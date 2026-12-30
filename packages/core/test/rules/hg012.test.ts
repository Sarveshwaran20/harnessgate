import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-012 .mcp.json URL transport type", () => {
  it('flags URL entry in .mcp.json missing "type": "http" or "sse"', () => {
    const res = analyzeFiles([
      {
        relativePath: ".mcp.json",
        text: JSON.stringify({
          mcpServers: {
            remote: { url: "https://api.example.invalid/mcp" },
          },
        }),
      },
    ]);

    const hg012 = res.findings.filter((f) => f.ruleId === "HG-012");
    expect(hg012).toHaveLength(1);
    expect(hg012[0]?.severity).toBe("medium");
  });

  it('allows URL entry with "type": "http" or "sse" (false-positive check)', () => {
    const res = analyzeFiles([
      {
        relativePath: ".mcp.json",
        text: JSON.stringify({
          mcpServers: {
            httpSrv: { type: "http", url: "https://api.example.invalid/mcp" },
            sseSrv: { type: "sse", url: "https://api.example.invalid/sse" },
          },
        }),
      },
    ]);

    expect(res.findings.filter((f) => f.ruleId === "HG-012")).toHaveLength(0);
  });
});
