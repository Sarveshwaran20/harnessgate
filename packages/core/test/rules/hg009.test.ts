import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-009 MCP execution patterns", () => {
  it("flags shell wrappers and sudo as critical across all 5 MCP formats", () => {
    const res = analyzeFiles([
      {
        relativePath: ".mcp.json",
        text: JSON.stringify({
          mcpServers: { a: { command: "sh", args: ["-c", "echo hi"] } },
        }),
      },
      {
        relativePath: ".github/mcp.json",
        text: JSON.stringify({
          mcpServers: { b: { command: "bash", args: ["-c", "echo hi"] } },
        }),
      },
      {
        relativePath: ".cursor/mcp.json",
        text: JSON.stringify({
          mcpServers: { c: { command: "cmd.exe", args: ["/c", "dir"] } },
        }),
      },
      {
        relativePath: ".vscode/mcp.json",
        text: JSON.stringify({
          servers: {
            d: { command: "powershell", args: ["-EncodedCommand", "QQ=="] },
          },
        }),
      },
      {
        relativePath: ".codex/config.toml",
        text: '[mcp_servers.e]\ncommand = "sudo"\nargs = ["node", "srv.js"]\n',
      },
    ]);

    const hg009 = res.findings.filter((f) => f.ruleId === "HG-009");
    expect(hg009).toHaveLength(5);
    for (const f of hg009) {
      expect(f.severity).toBe("critical");
    }
  });

  it("flags npx -y and unpinned uvx as high, and ignores pinned uvx / direct node (false-positive check)", () => {
    const res = analyzeFiles([
      {
        relativePath: ".mcp.json",
        text: JSON.stringify({
          mcpServers: {
            unpinnedNpx: { command: "npx", args: ["-y", "mcp-pkg.invalid"] },
            unpinnedUvx: { command: "uvx", args: ["mcp-server-fetch"] },
            pinnedUvx: { command: "uvx", args: ["mcp-server-fetch==0.6.2"] },
            directNode: { command: "node", args: ["./dist/server.js"] },
          },
        }),
      },
    ]);

    const hg009 = res.findings.filter((f) => f.ruleId === "HG-009");
    expect(hg009).toHaveLength(2);
    expect(hg009.every((f) => f.severity === "high")).toBe(true);
    expect(hg009.some((f) => f.message.includes("unpinnedNpx"))).toBe(true);
    expect(hg009.some((f) => f.message.includes("unpinnedUvx"))).toBe(true);
  });
});
