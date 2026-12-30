import { type Node as JsonNode } from "jsonc-parser";
import { findTomlLocation, getJsonNodePathString, jsonNodeLocation } from "../parsers.js";
import { redactSecretsInText, sanitizeEvidence } from "../text.js";
import type { Finding, HarnessId, SourceLocation } from "../types.js";
import {
  isClaudeSettingsFile,
  isCodexAgentToml,
  isCodexConfigToml,
  isGitHubHooksFile,
  isMcpJsonFile,
  type RuleContext,
} from "./context.js";

const SECRET_KEY_RE = /(?:^|[_-])(?:api[_-]?key|token|authorization|secret|password)(?:$|[_-])/i;

const KNOWN_PREFIX_PATTERNS: readonly RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{6,}/,
  /\bsk-proj-[A-Za-z0-9_-]{6,}/,
  /\bsk-[A-Za-z0-9_-]{12,}/,
  /\bgh[pousr]_[A-Za-z0-9_]{8,}/,
  /\bgithub_pat_[A-Za-z0-9_]{10,}/,
  /\bglpat-[A-Za-z0-9_-]{8,}/,
  /\bxox[baprs]-[A-Za-z0-9-]{8,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{16,}/,
];

const PLACEHOLDER_EXACT = new Set([
  "your_key_here",
  "your_api_key",
  "your_api_key_here",
  "your_token_here",
  "changeme",
  "replace_me",
  "placeholder",
  "redacted",
  "[redacted]",
]);

function isIgnoredPlaceholderOrInterpolation(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return true;

  // Strip Bearer / Basic prefix when checking if the actual credential is an interpolation/placeholder
  const withoutAuthScheme = trimmed.replace(/^(?:Bearer|Basic)\s+/i, "").trim();
  if (withoutAuthScheme.length === 0) return true;

  // ${VAR}, ${env:VAR}, ${input:id}, or $VAR
  if (/^\$\{[^}]+\}$/.test(withoutAuthScheme) || /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(withoutAuthScheme)) {
    return true;
  }

  // Angle-bracket placeholders like <token>, <api_key>
  if (/^<[^>]+>$/.test(withoutAuthScheme)) {
    return true;
  }

  const lower = withoutAuthScheme.toLowerCase();
  if (PLACEHOLDER_EXACT.has(lower)) {
    return true;
  }

  // Repeated x placeholders (xxx, xxxx...)
  if (/^x{3,}$/i.test(withoutAuthScheme)) {
    return true;
  }

  return false;
}

function hasKnownTokenPrefix(value: string): boolean {
  return KNOWN_PREFIX_PATTERNS.some((re) => re.test(value));
}

function harnessesForFile(rel: string): HarnessId[] {
  if (isClaudeSettingsFile(rel)) return ["claude-code"];
  if (isCodexConfigToml(rel) || isCodexAgentToml(rel)) return ["codex"];
  if (rel.includes(".cursor/")) return ["cursor"];
  if (rel.includes(".github/") || rel.includes(".vscode/")) return ["copilot"];
  return ["claude-code", "opencode", "generic"];
}

function redactKeyMatch(keyName: string, rawVal: string): string {
  const knownRedacted = redactSecretsInText(rawVal);
  if (knownRedacted !== rawVal) {
    return sanitizeEvidence(`${keyName}=${knownRedacted}`);
  }
  return sanitizeEvidence(`${keyName}=[REDACTED]`);
}

function walkJsonSecrets(
  node: JsonNode,
  rel: string,
  harnesses: HarnessId[],
  findings: Finding[],
  recordLineIndex: { locationFromOffsets: (file: string, s: number, e: number) => SourceLocation },
  currentKey?: string,
): void {
  if (node.type === "string") {
    const val = String(node.value);
    if (isIgnoredPlaceholderOrInterpolation(val)) {
      return;
    }

    const prefixHit = hasKnownTokenPrefix(val);
    const keyHit = currentKey !== undefined && SECRET_KEY_RE.test(currentKey);

    if (prefixHit || keyHit) {
      const jsonPath = getJsonNodePathString(node);
      const loc = jsonNodeLocation(
        rel,
        recordLineIndex as Parameters<typeof jsonNodeLocation>[1],
        node,
        true,
      );
      findings.push({
        ruleId: "HG-010",
        title: prefixHit
          ? "Hardcoded credential token prefix in configuration"
          : "Hardcoded literal secret value in configuration",
        category: "secrets",
        severity: "high",
        confidence: prefixHit ? "certain" : "high",
        affectedHarnesses: harnesses,
        location: loc,
        message: `Possible hardcoded secret at ${jsonPath} in ${rel}.`,
        rationale:
          "Storing literal API keys, tokens, or passwords in checked-in agent configuration files exposes credentials in git history and workspace snapshots.",
        remediation:
          "Replace the literal credential with an environment variable reference (e.g., ${env:API_KEY} or ${API_KEY} as supported by the harness) or an interactive input prompt.",
        evidence: redactKeyMatch(currentKey ?? jsonPath, val),
      });
    }
    return;
  }

  if (node.type === "object" && node.children) {
    for (const prop of node.children) {
      if (prop.type === "property" && prop.children && prop.children.length >= 2) {
        const kNode = prop.children[0]!;
        const vNode = prop.children[1]!;
        const keyStr = kNode.type === "string" ? String(kNode.value) : undefined;
        walkJsonSecrets(vNode, rel, harnesses, findings, recordLineIndex, keyStr);
      }
    }
    return;
  }

  if (node.type === "array" && node.children) {
    for (const child of node.children) {
      walkJsonSecrets(child, rel, harnesses, findings, recordLineIndex, currentKey);
    }
  }
}

function walkTomlSecrets(
  obj: unknown,
  sectionPath: string[],
  rel: string,
  text: string,
  lineIndex: Parameters<typeof findTomlLocation>[2],
  harnesses: HarnessId[],
  findings: Finding[],
  currentKey?: string,
): void {
  if (typeof obj === "string") {
    if (isIgnoredPlaceholderOrInterpolation(obj)) {
      return;
    }
    const prefixHit = hasKnownTokenPrefix(obj);
    const keyHit = currentKey !== undefined && SECRET_KEY_RE.test(currentKey);
    if (prefixHit || keyHit) {
      findings.push({
        ruleId: "HG-010",
        title: prefixHit
          ? "Hardcoded credential token prefix in TOML configuration"
          : "Hardcoded literal secret value in TOML configuration",
        category: "secrets",
        severity: "high",
        confidence: prefixHit ? "certain" : "high",
        affectedHarnesses: harnesses,
        location: findTomlLocation(rel, text, lineIndex, sectionPath, currentKey),
        message: `Possible hardcoded secret at ${[...sectionPath, currentKey].filter(Boolean).join(".")} in ${rel}.`,
        rationale:
          "Storing literal API keys, tokens, or passwords in checked-in TOML configuration exposes credentials.",
        remediation:
          "Pass secrets via environment variables (e.g., Codex env_vars passthrough) rather than hardcoding literals.",
        evidence: redactKeyMatch(currentKey ?? "secret", obj),
      });
    }
    return;
  }

  if (Array.isArray(obj)) {
    for (const item of obj) {
      walkTomlSecrets(item, sectionPath, rel, text, lineIndex, harnesses, findings, currentKey);
    }
    return;
  }

  if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        walkTomlSecrets(v, [...sectionPath, k], rel, text, lineIndex, harnesses, findings);
      } else {
        walkTomlSecrets(v, sectionPath, rel, text, lineIndex, harnesses, findings, k);
      }
    }
  }
}

export function runHg010(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    const harnesses = harnessesForFile(rel);

    if (
      (isClaudeSettingsFile(rel) || isGitHubHooksFile(rel) || isMcpJsonFile(rel)) &&
      record.json?.ok &&
      record.json.root
    ) {
      walkJsonSecrets(record.json.root, rel, harnesses, findings, record.lineIndex);
    } else if ((isCodexConfigToml(rel) || isCodexAgentToml(rel)) && record.toml?.ok && record.toml.value) {
      walkTomlSecrets(record.toml.value, [], rel, record.file.text, record.lineIndex, harnesses, findings);
    }
  }

  return findings;
}
