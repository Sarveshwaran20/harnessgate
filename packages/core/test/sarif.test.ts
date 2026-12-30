import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import type AjvDraft04Type from "ajv-draft-04";
import type addFormatsType from "ajv-formats";
import { describe, expect, it } from "vitest";
import { analyzeFiles } from "../src/analyzer.js";
import { collectFiles } from "../src/collector.js";
import { toSarif } from "../src/sarif.js";

const require = createRequire(import.meta.url);
const AjvDraft04 = require("ajv-draft-04") as typeof AjvDraft04Type.default;
const addFormats = require("ajv-formats") as typeof addFormatsType.default;

const SCHEMA_PATH = path.resolve(__dirname, "./schemas/sarif-2.1.0.json");
const FIXTURES_DIR = path.resolve(__dirname, "../../../fixtures");

function createSarifValidator() {
  const rawSchema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8")) as Record<string, unknown>;
  const ajv = new AjvDraft04({ allErrors: true, strict: false });
  addFormats(ajv);
  return ajv.compile(rawSchema);
}

describe("SARIF 2.1.0 serializer", () => {
  it("validates output against the official OASIS SARIF 2.1.0 JSON schema", () => {
    const validate = createSarifValidator();

    const files = [
      ...collectFiles(path.join(FIXTURES_DIR, "cve-2025-59536-pretrust")).files,
      ...collectFiles(path.join(FIXTURES_DIR, "cve-2026-21852-base-url")).files,
      {
        relativePath: "packages/sub/.mcp.json",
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
    ];

    const scanResult = analyzeFiles(files);
    const sarif = toSarif(scanResult);

    const valid = validate(sarif);
    expect(validate.errors ?? [], JSON.stringify(validate.errors, null, 2)).toEqual([]);
    expect(valid).toBe(true);

    const sarifText = JSON.stringify(sarif);
    expect(sarifText).not.toContain("fake-pass-1234");
    expect(sarif.runs[0]?.results.some((r) => (r.suppressions?.length ?? 0) > 0)).toBe(true);
  });

  it("escapes control characters and bidi chars inside SARIF messages", () => {
    const validate = createSarifValidator();
    const res = analyzeFiles([
      { relativePath: "AGENTS.md", text: "text\u202Ehidden\x1b[31mred\n" },
    ]);
    const sarif = toSarif(res);
    expect(validate(sarif)).toBe(true);

    const msg = sarif.runs[0]?.results[0]?.message.text ?? "";
    expect(msg).not.toContain("\u202E");
    expect(msg).not.toContain("\x1b");
    expect(msg).toContain("\\u202E");
  });
});
