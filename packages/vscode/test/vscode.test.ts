import * as fs from "node:fs";
import * as path from "node:path";
import { analyzeFiles } from "@harnessgate/core";
import { describe, expect, it } from "vitest";
import { buildSuppressionCommentLine } from "../src/suppressionEdit.js";
import { buildAuthorityTree } from "../src/treeModel.js";
import { renderInspectionWebviewHtml } from "../src/webviewHtml.js";

describe("VS Code Effective Authority tree model", () => {
  it("nests shadowed files under winners and keeps suppressed findings visible in untrusted mode", () => {
    const res = analyzeFiles([
      { relativePath: "CLAUDE.md", text: "# Stub\n" },
      { relativePath: "AGENTS.md", text: "# Agents\n" },
      {
        relativePath: ".mcp.json",
        text: [
          "{",
          '  "mcpServers": {',
          '    "s": {',
          "      // harnessgate-disable-next-line HG-009",
          '      "command": "npx",',
          '      "args": ["-y", "example.invalid"]',
          "    }",
          "  }",
          "}",
        ].join("\n"),
      },
    ]);

    const tree = buildAuthorityTree(res, false);
    const summary = tree[0];
    expect(summary?.kind).toBe("summary");
    if (summary?.kind === "summary") {
      expect(summary.label).toContain("1 suppressed");
      expect(summary.description).toContain("Restricted Mode");
    }

    const claudeHarness = tree.find(
      (n) => n.kind === "harness" && n.harnessId === "claude-code",
    );
    expect(claudeHarness?.kind).toBe("harness");
    if (claudeHarness?.kind === "harness") {
      const claudeWinner = claudeHarness.children.find(
        (c) => c.kind === "file" && c.node.relativePath === "CLAUDE.md",
      );
      expect(claudeWinner?.kind).toBe("file");
      if (claudeWinner?.kind === "file") {
        const shadowedAgents = claudeWinner.children.find(
          (c) => c.kind === "file" && c.node.relativePath === "AGENTS.md",
        );
        expect(shadowedAgents).toBeDefined();
      }

      const mcpNode = claudeHarness.children.find(
        (c) => c.kind === "file" && c.node.relativePath === ".mcp.json",
      );
      expect(mcpNode?.kind).toBe("file");
      if (mcpNode?.kind === "file") {
        const supFinding = mcpNode.children.find(
          (c) => c.kind === "finding" && c.finding.suppressed === true,
        );
        expect(supFinding).toBeDefined();
        if (supFinding?.kind === "finding") {
          expect(supFinding.label).toContain("[SUPPRESSED]");
        }
      }
    }
  });
});

describe("VS Code inspection webview HTML", () => {
  it("enforces strict CSP, escapes HTML, redacts secrets, and uses native theme tokens", () => {
    const html = renderInspectionWebviewHtml(
      {
        ruleId: "HG-010",
        title: "<script>alert(1)</script> Secret",
        category: "secrets",
        severity: "high",
        confidence: "certain",
        affectedHarnesses: ["claude-code"],
        location: { file: ".mcp.json", line: 2, column: 3, endLine: 2, endColumn: 10 },
        message: "Found <img src=x onerror=alert(1)> and token sk-ant-secret12345678",
        rationale: "Avoid hardcoded secrets.",
        remediation: "Use ${ENV_VAR}.",
        evidence: "key=sk-ant-secret12345678\u202E",
        suppressed: true,
        suppression: {
          location: { file: ".mcp.json", line: 1, column: 1, endLine: 1, endColumn: 20 },
          directive: "// harnessgate-disable-next-line HG-010",
        },
      },
      "abc123nonce",
      false,
    );

    expect(html).toContain(
      `content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-abc123nonce';"`,
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("sk-ant-secret12345678");
    expect(html).toContain("sk-ant-[REDACTED]");
    expect(html).toContain("\\u202E");
    expect(html).toContain("var(--vscode-editor-foreground)");
    expect(html).toContain("var(--vscode-editor-background)");
  });
});

describe("Suppression comment helper and extension manifest", () => {
  it("formats comment syntax per config file type and preserves indentation/EOL", () => {
    expect(buildSuppressionCommentLine(".mcp.json", '    "command": "npx"', "HG-009", "\r\n")).toBe(
      "    // harnessgate-disable-next-line HG-009\r\n",
    );
    expect(buildSuppressionCommentLine(".codex/config.toml", 'command = "sudo"', "HG-009", "\n")).toBe(
      "# harnessgate-disable-next-line HG-009\n",
    );
    expect(buildSuppressionCommentLine("CLAUDE.md", "text", "HG-003", "\n")).toBe(
      "<!-- harnessgate-disable-next-line HG-003 -->\n",
    );
  });

  it("declares Restricted Mode support and restrictedConfigurations in package.json", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8"),
    ) as {
      capabilities: {
        untrustedWorkspaces: {
          supported: string;
          restrictedConfigurations: string[];
        };
      };
      engines: { vscode: string };
    };

    expect(pkg.capabilities.untrustedWorkspaces.supported).toBe("limited");
    expect(pkg.capabilities.untrustedWorkspaces.restrictedConfigurations).toEqual([
      "harnessgate.extraIgnoreRules",
      "harnessgate.maxFileSizeBytes",
      "harnessgate.customRulePaths",
    ]);
    expect(pkg.engines.vscode).toBe("^1.85.0");
  });

  it("bundles cleanly without broken jsonc-parser relative requires and exports activate/deactivate", () => {
    const bundlePath = path.resolve(__dirname, "../dist/extension.js");
    const bundleText = fs.readFileSync(bundlePath, "utf8");
    expect(bundleText).not.toContain('require("./impl/format")');
    expect(bundleText).not.toContain('require2("./impl/format")');
    expect(bundleText).toContain("activate");
    expect(bundleText).toContain("deactivate");
  });
});
