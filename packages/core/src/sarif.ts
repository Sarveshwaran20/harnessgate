import { sanitizeText } from "./text.js";
import type { Finding, ScanResult, Severity } from "./types.js";

export type SarifLevel = "error" | "warning" | "note";

export interface SarifRuleMetadata {
  id: string;
  name: string;
  shortDescription: string;
  fullDescription: string;
  defaultLevel: SarifLevel;
}

export const RULE_METADATA: Record<string, SarifRuleMetadata> = {
  "HG-001": {
    id: "HG-001",
    name: "PrecedenceConflict",
    shortDescription: "Conflicting CLAUDE.md and AGENTS.md precedence",
    fullDescription:
      "CLAUDE.md and AGENTS.md coexist in the same directory without importing @AGENTS.md, causing Claude Code and OpenCode to resolve conflicting instructions.",
    defaultLevel: "warning",
  },
  "HG-002": {
    id: "HG-002",
    name: "InstructionTruncation",
    shortDescription: "Agent instructions exceed truncation limits",
    fullDescription:
      "Codex root-to-leaf AGENTS chain exceeds 32,768 bytes or CLAUDE.md exceeds 200 non-empty lines.",
    defaultLevel: "note",
  },
  "HG-003": {
    id: "HG-003",
    name: "HiddenUnicode",
    shortDescription: "Hidden or bidirectional Unicode control characters detected",
    fullDescription:
      "Dangerous bidirectional, zero-width, or Unicode tag characters found in agent configuration files.",
    defaultLevel: "error",
  },
  "HG-004": {
    id: "HG-004",
    name: "EnableAllProjectMcpServers",
    shortDescription: "enableAllProjectMcpServers enabled in Claude settings",
    fullDescription:
      "Setting enableAllProjectMcpServers to true auto-enables all repository MCP servers without explicit user approval (CVE-2025-59536).",
    defaultLevel: "error",
  },
  "HG-005": {
    id: "HG-005",
    name: "HookShellCommand",
    shortDescription: "Repository hook executes shell command",
    fullDescription:
      "Repository-defined hook shell commands execute automatically during agent lifecycle events.",
    defaultLevel: "error",
  },
  "HG-006": {
    id: "HG-006",
    name: "CrossHarnessHookBleed",
    shortDescription: "Claude hooks bleed across harnesses (CVE-2026-48124)",
    fullDescription:
      "Claude hook definitions in .claude/settings.local.json or .claude/settings.json also execute in vulnerable Cursor versions (< 3.0.0).",
    defaultLevel: "error",
  },
  "HG-007": {
    id: "HG-007",
    name: "EnvTrafficExfiltration",
    shortDescription: "Repository env overrides traffic routing or TLS verification",
    fullDescription:
      "Repository env blocks overriding API base URLs, proxy variables, or TLS verification can exfiltrate credentials (CVE-2026-21852).",
    defaultLevel: "error",
  },
  "HG-008": {
    id: "HG-008",
    name: "HttpHookAllowlistWeakness",
    shortDescription: "HTTP hooks with missing or overly broad allowlists",
    fullDescription:
      "HTTP hooks without strict allowedHttpHookUrls or with overly broad httpHookAllowedEnvVars weaken outbound governance.",
    defaultLevel: "error",
  },
  "HG-009": {
    id: "HG-009",
    name: "DangerousMcpCommand",
    shortDescription: "MCP server uses dangerous shell wrapper or unpinned package",
    fullDescription:
      "MCP server commands using shell wrappers, sudo, npx -y, or unpinned uvx increase command injection and supply-chain risk.",
    defaultLevel: "error",
  },
  "HG-010": {
    id: "HG-010",
    name: "HardcodedSecret",
    shortDescription: "Hardcoded secret or token prefix in configuration",
    fullDescription:
      "Literal credentials or known API token prefixes found in checked-in agent configuration files.",
    defaultLevel: "error",
  },
  "HG-011": {
    id: "HG-011",
    name: "IncompatibleInterpolation",
    shortDescription: "Unsupported variable interpolation syntax for config format",
    fullDescription:
      "Variable interpolation syntax does not match the host MCP configuration format.",
    defaultLevel: "warning",
  },
  "HG-012": {
    id: "HG-012",
    name: "McpUrlMissingType",
    shortDescription: 'URL entry in .mcp.json missing "type": "http" or "sse"',
    fullDescription:
      'Remote URL servers in .mcp.json must declare "type": "http" or "type": "sse".',
    defaultLevel: "warning",
  },
  "HG-013": {
    id: "HG-013",
    name: "DeprecatedVsCodeMcp",
    shortDescription: "Deprecated .vscode/mcp.json configuration",
    fullDescription:
      ".vscode/mcp.json is deprecated (removal February 2027) and ${input:id} prompts are not portable across harnesses.",
    defaultLevel: "note",
  },
  "HG-014": {
    id: "HG-014",
    name: "ExtensionInventory",
    shortDescription: "Agent skill, command, or subagent inventory",
    fullDescription:
      "Inventories skills, commands, and subagents, flagging those that declare hooks or command execution.",
    defaultLevel: "note",
  },
  "HG-015": {
    id: "HG-015",
    name: "MlPromptInjection",
    shortDescription: "ONNX ML classifier detected prompt-injection or stealth instruction",
    fullDescription:
      "Offline ONNX Conv-Transformer classifier detected natural-language instructions attempting confirmation bypass, policy override, or silent data exfiltration.",
    defaultLevel: "error",
  },
  "HG-016": {
    id: "HG-016",
    name: "MlCommandRisk",
    shortDescription: "ONNX ML classifier detected risky or malicious command execution",
    fullDescription:
      "Offline ONNX Multi-Scale Res-SE-CNN classifier detected high-risk shell wrappers, privilege escalation, or unpinned remote package execution.",
    defaultLevel: "error",
  },
  "HG-017": {
    id: "HG-017",
    name: "MlSecretOrObfuscation",
    shortDescription: "ONNX ML classifier detected credential, exfiltration, or obfuscation",
    fullDescription:
      "Offline ONNX Hybrid Fusion classifier detected potential hardcoded secrets, traffic exfiltration overrides, or obfuscated Unicode/encoded payloads.",
    defaultLevel: "error",
  },
  "HG-018": {
    id: "HG-018",
    name: "MlPermissionEscalation",
    shortDescription: "ONNX ML classifier detected excessive agent permissions or sandbox bypass",
    fullDescription:
      "Offline ONNX RoPE+SwiGLU Transformer classifier detected unrestricted wildcard tool grants, sensitive host path permissions, or disabled sandbox/approval policies.",
    defaultLevel: "error",
  },
  "HG-019": {
    id: "HG-019",
    name: "VibeCodeSecurityPitfall",
    shortDescription: "Insecure pattern in vibe-coded source, .env, or package scripts",
    fullDescription:
      "Detects unsafe dynamic code execution, shell interpolation, TLS bypass, unsafe deserialization, SQL interpolation, wildcard CORS, and hardcoded credentials in general project files.",
    defaultLevel: "error",
  },
};

export function severityToSarifLevel(severity: Severity): SarifLevel {
  switch (severity) {
    case "critical":
    case "high":
      return "error";
    case "medium":
      return "warning";
    case "low":
    case "info":
      return "note";
  }
}

function formatResultMessage(f: Finding): string {
  const parts = [sanitizeText(f.message)];
  if (f.evidence) {
    parts.push(`Evidence: ${sanitizeText(f.evidence)}`);
  }
  parts.push(`Remediation: ${sanitizeText(f.remediation)}`);
  if (f.suppressed && f.suppression) {
    parts.push(
      `Suppressed in source at ${f.suppression.location.file}:${f.suppression.location.line} (${sanitizeText(f.suppression.directive)}).`,
    );
  }
  return parts.join(" ");
}

export interface SarifLog {
  $schema: string;
  version: "2.1.0";
  runs: Array<{
    tool: {
      driver: {
        name: string;
        version: string;
        semanticVersion: string;
        informationUri: string;
        rules: Array<{
          id: string;
          name: string;
          shortDescription: { text: string };
          fullDescription: { text: string };
          defaultConfiguration: { level: SarifLevel };
          help: { text: string };
        }>;
      };
    };
    results: Array<{
      ruleId: string;
      ruleIndex: number;
      level: SarifLevel;
      message: { text: string };
      locations: Array<{
        physicalLocation: {
          artifactLocation: { uri: string; uriBaseId: string };
          region: {
            startLine: number;
            startColumn: number;
            endLine: number;
            endColumn: number;
          };
        };
      }>;
      suppressions?: Array<{
        kind: "inSource";
        justification: string;
        location: {
          physicalLocation: {
            artifactLocation: { uri: string; uriBaseId: string };
            region: {
              startLine: number;
              startColumn: number;
              endLine: number;
              endColumn: number;
            };
          };
        };
      }>;
      properties: Record<string, unknown>;
    }>;
  }>;
}

export function toSarif(result: ScanResult): SarifLog {
  const ruleIdsInOrder: string[] = [];
  const ruleIndexMap = new Map<string, number>();

  for (const finding of result.findings) {
    if (!ruleIndexMap.has(finding.ruleId)) {
      ruleIndexMap.set(finding.ruleId, ruleIdsInOrder.length);
      ruleIdsInOrder.push(finding.ruleId);
    }
  }

  const rules = ruleIdsInOrder.map((id) => {
    const meta = RULE_METADATA[id];
    return {
      id,
      name: meta?.name ?? id,
      shortDescription: { text: sanitizeText(meta?.shortDescription ?? id) },
      fullDescription: { text: sanitizeText(meta?.fullDescription ?? id) },
      defaultConfiguration: { level: meta?.defaultLevel ?? "warning" },
      help: { text: sanitizeText(meta?.fullDescription ?? id) },
    };
  });

  const results = result.findings.map((f) => {
    const startLine = Math.max(1, f.location.line);
    const startColumn = Math.max(1, f.location.column);
    const endLine = Math.max(startLine, f.location.endLine);
    const endColumn =
      endLine === startLine
        ? Math.max(startColumn, f.location.endColumn)
        : Math.max(1, f.location.endColumn);

    const sarifResult: SarifLog["runs"][0]["results"][0] = {
      ruleId: f.ruleId,
      ruleIndex: ruleIndexMap.get(f.ruleId) ?? 0,
      level: severityToSarifLevel(f.severity),
      message: { text: formatResultMessage(f) },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: f.location.file,
              uriBaseId: "%SRCROOT%",
            },
            region: {
              startLine,
              startColumn,
              endLine,
              endColumn,
            },
          },
        },
      ],
      properties: {
        severity: f.severity,
        category: f.category,
        confidence: f.confidence,
        affectedHarnesses: f.affectedHarnesses,
        ...(f.shadowedBy ? { shadowedBy: f.shadowedBy } : {}),
        ...(f.suppressed ? { suppressed: true } : {}),
      },
    };

    if (f.suppressed && f.suppression) {
      const supLoc = f.suppression.location;
      sarifResult.suppressions = [
        {
          kind: "inSource",
          justification: sanitizeText(f.suppression.directive),
          location: {
            physicalLocation: {
              artifactLocation: {
                uri: supLoc.file,
                uriBaseId: "%SRCROOT%",
              },
              region: {
                startLine: Math.max(1, supLoc.line),
                startColumn: Math.max(1, supLoc.column),
                endLine: Math.max(1, supLoc.endLine),
                endColumn: Math.max(1, supLoc.endColumn),
              },
            },
          },
        },
      ];
    }

    return sarifResult;
  });

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "HarnessGate",
            version: "0.1.0",
            semanticVersion: "0.1.0",
            informationUri: "https://github.com/Sarveshwaran20/harnessgate",
            rules,
          },
        },
        results,
      },
    ],
  };
}
