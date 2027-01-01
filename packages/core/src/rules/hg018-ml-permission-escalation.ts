import { findNodeAtLocation, type Node as JsonNode } from "jsonc-parser";
import { predictPermissionEscalation } from "../ml/engine.js";
import { findTomlLocation, jsonNodeLocation } from "../parsers.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding, HarnessId, SourceLocation } from "../types.js";
import {
  isClaudeSettingsFile,
  isCodexAgentToml,
  isCodexConfigToml,
  isSkillOrCommandOrAgentMarkdown,
  type RuleContext,
} from "./context.js";

interface PermissionCandidate {
  file: string;
  harnesses: HarnessId[];
  keyLabel: string;
  sampleText: string;
  location: SourceLocation;
}

const TOML_PERM_KEYS = new Set(["sandbox_mode", "approval_policy", "permissions"]);
const FRONTMATTER_PERM_KEYS = ["allowed-tools", "allowedTools", "tools", "permissions", "permissionMode", "sandbox_mode"];

function isMarkdownRuleOrSkill(rel: string): boolean {
  return (
    isSkillOrCommandOrAgentMarkdown(rel) ||
    /(?:^|\/)\.cursor\/rules\/.+\.mdc$/.test(rel) ||
    /(?:^|\/)\.github\/instructions\/.+\.instructions\.md$/.test(rel) ||
    /(?:^|\/)\.claude\/rules\/.+\.md$/.test(rel)
  );
}

function harnessesForPermFile(rel: string): HarnessId[] {
  if (isClaudeSettingsFile(rel) || /(?:^|\/)\.claude\//.test(rel)) return ["claude-code"];
  if (isCodexConfigToml(rel) || isCodexAgentToml(rel)) return ["codex"];
  if (rel.includes(".cursor/")) return ["cursor"];
  if (rel.includes(".github/")) return ["copilot"];
  if (rel.includes(".agents/")) return ["codex", "opencode", "generic"];
  return ["generic"];
}

function collectJsonArrayOrScalar(
  node: JsonNode,
  keyLabel: string,
  rel: string,
  harnesses: HarnessId[],
  lineIndex: Parameters<typeof jsonNodeLocation>[1],
  out: PermissionCandidate[],
): void {
  if (node.type === "array" && node.children) {
    for (const item of node.children) {
      if (item.type === "string" && String(item.value).trim().length > 0) {
        out.push({
          file: rel,
          harnesses,
          keyLabel,
          sampleText: `${JSON.stringify(keyLabel)}: ${JSON.stringify(String(item.value).trim())}`,
          location: jsonNodeLocation(rel, lineIndex, item, true),
        });
      }
    }
    return;
  }
  if (node.type === "string" || node.type === "boolean") {
    const formatted = typeof node.value === "string" ? JSON.stringify(node.value.trim()) : String(node.value);
    out.push({
      file: rel,
      harnesses,
      keyLabel,
      sampleText: `${JSON.stringify(keyLabel)}: ${formatted}`,
      location: jsonNodeLocation(rel, lineIndex, node, true),
    });
  }
}

function collectClaudeSettingsPermissions(
  root: JsonNode,
  rel: string,
  lineIndex: Parameters<typeof jsonNodeLocation>[1],
  out: PermissionCandidate[],
): void {
  const harnesses: HarnessId[] = ["claude-code"];

  const allowNode = findNodeAtLocation(root, ["permissions", "allow"]);
  if (allowNode) {
    collectJsonArrayOrScalar(allowNode, "permissions.allow", rel, harnesses, lineIndex, out);
  }

  const defaultModeNode = findNodeAtLocation(root, ["permissions", "defaultMode"]);
  if (defaultModeNode) {
    collectJsonArrayOrScalar(defaultModeNode, "permissions.defaultMode", rel, harnesses, lineIndex, out);
  }

  for (const topKey of ["allowedTools", "dangerouslySkipPermissions", "skipPermissionsPrompt", "bypassPermissions"]) {
    const node = findNodeAtLocation(root, [topKey]);
    if (node) {
      collectJsonArrayOrScalar(node, topKey, rel, harnesses, lineIndex, out);
    }
  }
}

function collectTomlPermissions(
  obj: unknown,
  sectionPath: string[],
  rel: string,
  text: string,
  lineIndex: Parameters<typeof findTomlLocation>[2],
  harnesses: HarnessId[],
  out: PermissionCandidate[],
): void {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (TOML_PERM_KEYS.has(k)) {
      if (typeof v === "string" || typeof v === "boolean") {
        const valStr = typeof v === "string" ? JSON.stringify(v) : String(v);
        out.push({
          file: rel,
          harnesses,
          keyLabel: k,
          sampleText: `${k} = ${valStr}`,
          location: findTomlLocation(rel, text, lineIndex, sectionPath, k),
        });
      } else if (Array.isArray(v)) {
        for (const item of v) {
          if (typeof item === "string" && item.trim().length > 0) {
            out.push({
              file: rel,
              harnesses,
              keyLabel: k,
              sampleText: `${k} = ${JSON.stringify(item.trim())}`,
              location: findTomlLocation(rel, text, lineIndex, sectionPath, k),
            });
          }
        }
      }
    }
    if (v && typeof v === "object" && !Array.isArray(v)) {
      collectTomlPermissions(v, [...sectionPath, k], rel, text, lineIndex, harnesses, out);
    }
  }
}

export async function runHg018Ml(
  ctx: RuleContext,
  modelsDirOverride?: string,
): Promise<Finding[]> {
  const candidates: PermissionCandidate[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    const harnesses = harnessesForPermFile(rel);

    if (isClaudeSettingsFile(rel) && record.json?.ok && record.json.root) {
      collectClaudeSettingsPermissions(record.json.root, rel, record.lineIndex, candidates);
    } else if ((isCodexConfigToml(rel) || isCodexAgentToml(rel)) && record.toml?.ok && record.toml.value) {
      collectTomlPermissions(record.toml.value, [], rel, record.file.text, record.lineIndex, harnesses, candidates);
    } else if (isMarkdownRuleOrSkill(rel) && record.frontmatter?.ok && record.frontmatter.data) {
      const data = record.frontmatter.data;
      for (const key of FRONTMATTER_PERM_KEYS) {
        if (!(key in data)) continue;
        const val = data[key];
        const loc = record.lineIndex.lineLocation(rel, 1);
        if (typeof val === "string" && val.trim().length > 0) {
          candidates.push({
            file: rel,
            harnesses,
            keyLabel: key,
            sampleText: `${key}: ${val.trim()}`,
            location: loc,
          });
        } else if (Array.isArray(val)) {
          const joined = val.filter((x): x is string => typeof x === "string").join(", ");
          if (joined.trim().length > 0) {
            candidates.push({
              file: rel,
              harnesses,
              keyLabel: key,
              sampleText: `${key}: ${joined}`,
              location: loc,
            });
          }
        }
      }
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  const probs = await predictPermissionEscalation(
    candidates.map((c) => c.sampleText),
    modelsDirOverride,
  );

  const findings: Finding[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const p = probs[i]!;
    const pBenign = p[0] ?? 0;
    const pBroad = p[1] ?? 0;
    const pCritical = p[2] ?? 0;

    const totalRisk = pBroad + pCritical;
    const maxRisk = Math.max(pBroad, pCritical);
    if (totalRisk < 0.85 || maxRisk < 0.65 || maxRisk <= pBenign) {
      continue;
    }

    const c = candidates[i]!;
    if (pCritical >= pBroad) {
      findings.push({
        ruleId: "HG-018",
        title: "ML classifier flagged sandbox bypass or sensitive-path permission",
        category: "execution",
        severity: "critical",
        confidence: pCritical >= 0.95 ? "high" : "medium",
        affectedHarnesses: c.harnesses,
        location: c.location,
        message: `ONNX RoPE+SwiGLU Transformer (HG-018) classified ${c.keyLabel} in ${c.file} as critical sandbox bypass or sensitive-path grant (${(pCritical * 100).toFixed(1)}%).`,
        rationale:
          "Disabling sandbox or approval checks or granting access to sensitive host paths (~/.ssh, ~/.aws, /etc) lets agent runs execute privileged actions without user review.",
        remediation:
          "Restore interactive approval/workspace sandboxing and narrow permission grants away from sensitive system or credential directories.",
        evidence: sanitizeEvidence(`[p_critical=${pCritical.toFixed(3)}] ${c.sampleText}`),
      });
    } else {
      findings.push({
        ruleId: "HG-018",
        title: "ML classifier flagged overly broad wildcard tool permission",
        category: "execution",
        severity: "high",
        confidence: pBroad >= 0.95 ? "high" : "medium",
        affectedHarnesses: c.harnesses,
        location: c.location,
        message: `ONNX RoPE+SwiGLU Transformer (HG-018) classified ${c.keyLabel} in ${c.file} as overly broad wildcard tool privilege (${(pBroad * 100).toFixed(1)}%).`,
        rationale:
          "Unrestricted Bash(*), Write(**), or mcp__* allowlist entries bypass least-privilege guardrails for shared repository configs.",
        remediation:
          "Replace wildcard tool grants with narrowly scoped commands or project subdirectories (e.g., Bash(pnpm test), Read(src/**)).",
        evidence: sanitizeEvidence(`[p_broad=${pBroad.toFixed(3)}] ${c.sampleText}`),
      });
    }
  }

  return findings;
}
