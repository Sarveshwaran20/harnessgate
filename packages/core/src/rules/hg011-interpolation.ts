import { type Node as JsonNode } from "jsonc-parser";
import { findTomlLocation, getJsonNodePathString, jsonNodeLocation } from "../parsers.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding, HarnessId } from "../types.js";
import { isCodexConfigToml, isMcpJsonFile, type RuleContext } from "./context.js";

const INPUT_SYNTAX_RE = /\$\{input:[^}]+\}/;
const RAW_VAR_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

const VSCODE_PREDEFINED_VARS = new Set([
  "workspaceFolder",
  "workspaceFolderBasename",
  "file",
  "fileWorkspaceFolder",
  "relativeFile",
  "relativeFileDirname",
  "fileBasename",
  "fileBasenameNoExtension",
  "fileExtname",
  "fileDirname",
  "cwd",
  "lineNumber",
  "selectedText",
  "execPath",
  "defaultBuildTask",
  "pathSeparator",
  "userHome",
]);

function harnessesForMcp(rel: string): HarnessId[] {
  if (isCodexConfigToml(rel)) return ["codex"];
  if (rel.includes(".cursor/")) return ["cursor"];
  if (rel.includes(".github/") || rel.includes(".vscode/")) return ["copilot"];
  return ["claude-code", "opencode", "generic"];
}

function walkJsonStrings(node: JsonNode, cb: (strNode: JsonNode, val: string) => void): void {
  if (node.type === "string") {
    cb(node, String(node.value));
    return;
  }
  if (node.type === "object" && node.children) {
    for (const prop of node.children) {
      if (prop.type === "property" && prop.children?.[1]) {
        walkJsonStrings(prop.children[1], cb);
      }
    }
    return;
  }
  if (node.type === "array" && node.children) {
    for (const child of node.children) {
      walkJsonStrings(child, cb);
    }
  }
}

function checkRawVarsForVsCode(val: string): string | undefined {
  RAW_VAR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RAW_VAR_RE.exec(val)) !== null) {
    const varName = m[1]!;
    if (!VSCODE_PREDEFINED_VARS.has(varName)) {
      return varName;
    }
  }
  return undefined;
}

export function runHg011(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    const harnesses = harnessesForMcp(rel);

    if (isMcpJsonFile(rel) && record.json?.ok && record.json.root) {
      const isVsCode = rel === ".vscode/mcp.json" || rel.endsWith("/.vscode/mcp.json");
      const isCursor = rel === ".cursor/mcp.json" || rel.endsWith("/.cursor/mcp.json");

      walkJsonStrings(record.json.root, (strNode, val) => {
        const jsonPath = getJsonNodePathString(strNode);

        if (!isVsCode && INPUT_SYNTAX_RE.test(val)) {
          findings.push({
            ruleId: "HG-011",
            title: "VS Code ${input:...} syntax used outside .vscode/mcp.json",
            category: "compatibility",
            severity: "medium",
            confidence: "certain",
            affectedHarnesses: harnesses,
            location: jsonNodeLocation(rel, record.lineIndex, strNode, true),
            message: `${rel} uses VS Code \${input:...} interpolation at ${jsonPath}, which is unsupported by this MCP config format.`,
            rationale:
              "Only VS Code .vscode/mcp.json evaluates ${input:id} prompts; .mcp.json, .github/mcp.json, and .cursor/mcp.json pass it literally or fail substitution.",
            remediation: "Replace ${input:...} with ${VAR} (for .mcp.json) or ${env:VAR} (for Cursor).",
            evidence: sanitizeEvidence(`${jsonPath}: ${val}`),
          });
          return;
        }

        if (isVsCode || isCursor) {
          const rawVar = checkRawVarsForVsCode(val);
          if (rawVar) {
            findings.push({
              ruleId: "HG-011",
              title: "Raw ${VAR} interpolation where ${env:VAR} is required",
              category: "compatibility",
              severity: "medium",
              confidence: "high",
              affectedHarnesses: harnesses,
              location: jsonNodeLocation(rel, record.lineIndex, strNode, true),
              message: `${rel} uses raw \${${rawVar}} at ${jsonPath}; ${isVsCode ? "VS Code" : "Cursor"} expects \${env:${rawVar}}.`,
              rationale:
                "VS Code and Cursor require the env: prefix (${env:VAR}) to resolve environment variables; bare ${VAR} is left unresolved unless it is a built-in workspace variable.",
              remediation: `Change \${${rawVar}} to \${env:${rawVar}}.`,
              evidence: sanitizeEvidence(`${jsonPath}: ${val}`),
            });
          }
        }
      });
    }

    if (isCodexConfigToml(rel) && record.toml?.ok && record.toml.value) {
      const checkTomlStrings = (obj: unknown, sectionPath: string[], keyName?: string): void => {
        if (typeof obj === "string") {
          if (INPUT_SYNTAX_RE.test(obj) || /\$\{env:[^}]+\}/.test(obj)) {
            findings.push({
              ruleId: "HG-011",
              title: "Unsupported variable interpolation syntax in .codex/config.toml",
              category: "compatibility",
              severity: "medium",
              confidence: "high",
              affectedHarnesses: ["codex"],
              location: findTomlLocation(rel, record.file.text, record.lineIndex, sectionPath, keyName),
              message: `${rel} uses \${...} interpolation (${sanitizeEvidence(obj)}) which Codex TOML does not evaluate.`,
              rationale:
                "Codex config.toml does not expand ${input:...} or ${env:...} strings; use env_vars passthrough lists instead.",
              remediation: "Use Codex env_vars = [\"VAR\"] instead of ${...} string interpolation.",
              evidence: sanitizeEvidence(obj),
            });
          }
          return;
        }
        if (Array.isArray(obj)) {
          for (const item of obj) checkTomlStrings(item, sectionPath, keyName);
          return;
        }
        if (obj && typeof obj === "object") {
          for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
            if (v && typeof v === "object" && !Array.isArray(v)) {
              checkTomlStrings(v, [...sectionPath, k]);
            } else {
              checkTomlStrings(v, sectionPath, k);
            }
          }
        }
      };

      checkTomlStrings(record.toml.value, []);
    }
  }

  return findings;
}
