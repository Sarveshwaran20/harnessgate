import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../../src/analyzer.js";

describe("HG-010 hardcoded secrets and redaction", () => {
  it("flags known token prefixes and literal secret keys in JSON and TOML and redacts them", () => {
    const json = JSON.stringify({
      mcpServers: {
        api: {
          command: "node",
          args: ["srv.js"],
          env: {
            CUSTOM_VAR: "ghp_fakeTokenValue99999999",
            apiKey: "literal-secret-abc123",
            authorization: "Bearer fake-jwt-token-value",
          },
        },
      },
    });
    const toml = '[mcp_servers.api.env]\npassword = "super-secret-password"\n';

    const res = analyzeFiles([
      { relativePath: ".mcp.json", text: json },
      { relativePath: ".codex/config.toml", text: toml },
    ]);

    const hg010 = res.findings.filter((f) => f.ruleId === "HG-010");
    expect(hg010).toHaveLength(4);
    for (const f of hg010) {
      expect(f.severity).toBe("high");
      expect(f.evidence).not.toContain("fakeTokenValue99999999");
      expect(f.evidence).not.toContain("literal-secret-abc123");
      expect(f.evidence).not.toContain("fake-jwt-token-value");
      expect(f.evidence).not.toContain("super-secret-password");
      expect(f.evidence).toContain("[REDACTED]");
    }
  });

  it("ignores interpolations, empty values, and standard placeholders (false-positive check)", () => {
    const json = JSON.stringify({
      mcpServers: {
        safe: {
          command: "node",
          args: ["srv.js"],
          env: {
            apiKey: "${API_KEY}",
            token: "${env:MY_TOKEN}",
            secret: "${input:secretId}",
            password: "",
            auth1: "YOUR_KEY_HERE",
            auth2: "changeme",
            auth3: "xxx",
            auth4: "<token>",
            authorization: "Bearer ${env:BEARER_TOKEN}",
          },
        },
      },
    });

    const res = analyzeFiles([{ relativePath: ".vscode/mcp.json", text: json }]);
    expect(res.findings.filter((f) => f.ruleId === "HG-010")).toHaveLength(0);
  });
});
