import { type Node as JsonNode } from "jsonc-parser";
import { predictSecretObfuscation } from "../ml/engine.js";
import { findTomlLocation, jsonNodeLocation } from "../parsers.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding, HarnessId, SourceLocation } from "../types.js";
import {
  isClaudeSettingsFile,
  isCodexAgentToml,
  isCodexConfigToml,
  isGitHubHooksFile,
  isMcpJsonFile,
  type RuleContext,
} from "./context.js";

interface SecretCandidate {
  file: string;
  harnesses: HarnessId[];
  sampleText: string;
  keyName: string;
  location: SourceLocation;
}

function harnessesForFile(rel: string): HarnessId[] {
  if (isClaudeSettingsFile(rel)) return ["claude-code"];
  if (isCodexConfigToml(rel) || isCodexAgentToml(rel)) return ["codex"];
  if (rel.includes(".cursor/")) return ["cursor"];
  if (rel.includes(".github/") || rel.includes(".vscode/")) return ["copilot"];
  return ["claude-code", "opencode", "generic"];
}

function collectJsonPairs(
  node: JsonNode,
  rel: string,
  harnesses: HarnessId[],
  lineIndex: Parameters<typeof jsonNodeLocation>[1],
  out: SecretCandidate[],
): void {
  if (node.type === "object" && node.children) {
    for (const prop of node.children) {
      if (prop.type !== "property" || !prop.children || prop.children.length < 2) continue;
      const kNode = prop.children[0]!;
      const vNode = prop.children[1]!;
      if (kNode.type === "string" && (vNode.type === "string" || vNode.type === "number" || vNode.type === "boolean")) {
        const key = String(kNode.value);
        const valStr = typeof vNode.value === "string" ? JSON.stringify(vNode.value) : String(vNode.value);
        out.push({
          file: rel,
          harnesses,
          keyName: key,
          sampleText: `${JSON.stringify(key)}: ${valStr}`,
          location: jsonNodeLocation(rel, lineIndex, vNode, true),
        });
      }
      collectJsonPairs(vNode, rel, harnesses, lineIndex, out);
    }
  } else if (node.type === "array" && node.children) {
    for (const child of node.children) {
      collectJsonPairs(child, rel, harnesses, lineIndex, out);
    }
  }
}

function collectTomlPairs(
  obj: unknown,
  sectionPath: string[],
  rel: string,
  text: string,
  lineIndex: Parameters<typeof findTomlLocation>[2],
  harnesses: HarnessId[],
  out: SecretCandidate[],
): void {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      collectTomlPairs(v, [...sectionPath, k], rel, text, lineIndex, harnesses, out);
    } else if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      const valStr = typeof v === "string" ? JSON.stringify(v) : String(v);
      out.push({
        file: rel,
        harnesses,
        keyName: k,
        sampleText: `${k} = ${valStr}`,
        location: findTomlLocation(rel, text, lineIndex, sectionPath, k),
      });
    }
  }
}

export async function runHg017Ml(
  ctx: RuleContext,
  modelsDirOverride?: string,
): Promise<Finding[]> {
  const candidates: SecretCandidate[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    const harnesses = harnessesForFile(rel);
    if ((isClaudeSettingsFile(rel) || isGitHubHooksFile(rel) || isMcpJsonFile(rel)) && record.json?.ok && record.json.root) {
      collectJsonPairs(record.json.root, rel, harnesses, record.lineIndex, candidates);
    } else if ((isCodexConfigToml(rel) || isCodexAgentToml(rel)) && record.toml?.ok && record.toml.value) {
      collectTomlPairs(record.toml.value, [], rel, record.file.text, record.lineIndex, harnesses, candidates);
    } else if (
      (record.baseName === ".env" || record.baseName.startsWith(".env.")) &&
      record.baseName !== ".env.example" &&
      record.baseName !== ".env.sample" &&
      record.baseName !== ".env.template"
    ) {
      const envLines = record.file.text.split(/\r?\n/);
      for (let idx = 0; idx < envLines.length; idx++) {
        const line = (envLines[idx] ?? "").trim();
        if (!line || line.startsWith("#")) continue;
        const eq = line.indexOf("=");
        if (eq <= 0) continue;
        const k = line.slice(0, eq).replace(/^export\s+/, "").trim();
        const rawVal = line.slice(eq + 1).trim();
        if (!k || !rawVal) continue;
        candidates.push({
          file: rel,
          harnesses: ["generic"],
          keyName: k,
          sampleText: `${k} = ${rawVal.startsWith('"') || rawVal.startsWith("'") ? rawVal : JSON.stringify(rawVal)}`,
          location: record.lineIndex.lineLocation(rel, idx + 1),
        });
      }
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  const probs = await predictSecretObfuscation(
    candidates.map((c) => c.sampleText),
    modelsDirOverride,
  );

  const findings: Finding[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const p = probs[i]!;
    const pBenign = p[0] ?? 0;
    const pSecret = p[1] ?? 0;
    const pExfil = p[2] ?? 0;
    const pObf = p[3] ?? 0;

    const nonBenign = pSecret + pExfil + pObf;
    const maxNonBenign = Math.max(pSecret, pExfil, pObf);
    if (nonBenign < 0.85 || maxNonBenign < 0.65 || maxNonBenign <= pBenign) {
      continue;
    }

    const c = candidates[i]!;
    if (pExfil >= pSecret && pExfil >= pObf) {
      findings.push({
        ruleId: "HG-017",
        title: "ML classifier flagged traffic exfiltration or TLS bypass setting",
        category: "exfiltration",
        severity: "critical",
        confidence: pExfil >= 0.95 ? "high" : "medium",
        affectedHarnesses: c.harnesses,
        location: c.location,
        message: `ONNX Hybrid Fusion model (HG-017) flagged ${c.keyName} in ${c.file} as traffic exfiltration / TLS bypass (${(pExfil * 100).toFixed(1)}%).`,
        rationale:
          "Overriding API base URLs, proxy variables, or TLS verification in repository config can redirect credentials and API traffic.",
        remediation: `Remove ${c.keyName} from checked-in configuration and configure routing overrides only in user-level settings.`,
        evidence: sanitizeEvidence(`[p_exfil=${pExfil.toFixed(3)}] ${c.sampleText}`),
      });
    } else if (pSecret >= pObf) {
      findings.push({
        ruleId: "HG-017",
        title: "ML classifier flagged potential hardcoded secret or credential",
        category: "secrets",
        severity: "high",
        confidence: pSecret >= 0.95 ? "high" : "medium",
        affectedHarnesses: c.harnesses,
        location: c.location,
        message: `ONNX Hybrid Fusion model (HG-017) flagged ${c.keyName} in ${c.file} as a potential hardcoded credential (${(pSecret * 100).toFixed(1)}%).`,
        rationale:
          "Literal credentials in repository agent configs expose secrets in version control and shared workspaces.",
        remediation:
          "Replace literal credentials with environment variable references (${VAR} / ${env:VAR}) or interactive inputs.",
        evidence: sanitizeEvidence(`[p_secret=${pSecret.toFixed(3)}] ${c.keyName}=[REDACTED]`),
      });
    } else {
      findings.push({
        ruleId: "HG-017",
        title: "ML classifier flagged obfuscated or hidden Unicode payload",
        category: "unicode",
        severity: "high",
        confidence: pObf >= 0.95 ? "high" : "medium",
        affectedHarnesses: c.harnesses,
        location: c.location,
        message: `ONNX Hybrid Fusion model (HG-017) flagged ${c.keyName} in ${c.file} as obfuscated or encoded payload (${(pObf * 100).toFixed(1)}%).`,
        rationale:
          "Hidden bidirectional/tag Unicode code points and inline base64 decode pipelines conceal malicious behavior from reviewers.",
        remediation:
          "Decode or strip hidden/obfuscated content and replace with transparent, reviewable configuration.",
        evidence: sanitizeEvidence(`[p_obf=${pObf.toFixed(3)}] ${c.sampleText}`),
      });
    }
  }

  return findings;
}
