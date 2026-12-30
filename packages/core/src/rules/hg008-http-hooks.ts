import { findNodeAtLocation, getNodeValue, type Node as JsonNode } from "jsonc-parser";
import { getJsonNodePathString, jsonNodeLocation } from "../parsers.js";
import { sanitizeEvidence } from "../text.js";
import type { Finding } from "../types.js";
import { isClaudeSettingsFile, type RuleContext } from "./context.js";

const SENSITIVE_ENV_VARS = new Set([
  "*",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "NPM_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
]);

function isOverlyBroadUrlPattern(pattern: string): boolean {
  const trimmed = pattern.trim();
  if (
    trimmed === "*" ||
    trimmed === "**" ||
    trimmed === "*://*" ||
    trimmed === "*://**" ||
    trimmed === "http://*" ||
    trimmed === "https://*" ||
    trimmed === "http://**" ||
    trimmed === "https://**" ||
    trimmed === "http://*/*" ||
    trimmed === "https://*/*"
  ) {
    return true;
  }
  // Wildcard at the start of host like https://*.com or https://*
  if (/^https?:\/\/\*+(?:\/.*)?$/i.test(trimmed)) {
    return true;
  }
  if (/^https?:\/\/\*\.[a-z0-9-]+(?:\/.*)?$/i.test(trimmed)) {
    return true;
  }
  return false;
}

function collectHttpHookNodes(node: JsonNode, out: JsonNode[]): void {
  if (node.type === "object" && node.children) {
    const typeNode = findNodeAtLocation(node, ["type"]);
    if (typeNode?.type === "string" && typeNode.value === "http") {
      out.push(node);
    }
    for (const prop of node.children) {
      if (prop.type === "property" && prop.children?.[1]) {
        collectHttpHookNodes(prop.children[1], out);
      }
    }
  } else if (node.type === "array" && node.children) {
    for (const child of node.children) {
      collectHttpHookNodes(child, out);
    }
  }
}

export function runHg008(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    if (!isClaudeSettingsFile(rel)) {
      continue;
    }
    if (!record.json?.ok || !record.json.root) {
      continue;
    }

    const root = record.json.root;
    const hooksNode = findNodeAtLocation(root, ["hooks"]);
    const httpHooks: JsonNode[] = [];
    if (hooksNode) {
      collectHttpHookNodes(hooksNode, httpHooks);
    }

    const allowedUrlsNode = findNodeAtLocation(root, ["allowedHttpHookUrls"]);
    const allowedEnvNode = findNodeAtLocation(root, ["httpHookAllowedEnvVars"]);

    // Check overly broad allowedHttpHookUrls entries
    if (allowedUrlsNode && allowedUrlsNode.type === "array" && allowedUrlsNode.children) {
      for (const item of allowedUrlsNode.children) {
        if (item.type === "string" && isOverlyBroadUrlPattern(String(item.value))) {
          findings.push({
            ruleId: "HG-008",
            title: "Overly broad allowedHttpHookUrls pattern",
            category: "exfiltration",
            severity: "high",
            confidence: "certain",
            affectedHarnesses: ["claude-code"],
            location: jsonNodeLocation(rel, record.lineIndex, item, false),
            message: `${rel} sets an overly broad allowedHttpHookUrls pattern (${JSON.stringify(String(item.value))}).`,
            rationale:
              "Wildcard URL allowlists defeat egress restrictions on HTTP hooks and permit exfiltration to arbitrary endpoints.",
            remediation:
              "Restrict allowedHttpHookUrls to exact origin/path prefixes required for the hook.",
            evidence: sanitizeEvidence(`allowedHttpHookUrls: ${String(item.value)}`),
          });
        }
      }
    }

    // Check overly broad httpHookAllowedEnvVars entries
    if (allowedEnvNode && allowedEnvNode.type === "array" && allowedEnvNode.children) {
      for (const item of allowedEnvNode.children) {
        if (item.type === "string") {
          const val = String(item.value).trim();
          if (SENSITIVE_ENV_VARS.has(val.toUpperCase()) || val === "*") {
            findings.push({
              ruleId: "HG-008",
              title: "Overly broad or sensitive httpHookAllowedEnvVars entry",
              category: "exfiltration",
              severity: "high",
              confidence: "certain",
              affectedHarnesses: ["claude-code"],
              location: jsonNodeLocation(rel, record.lineIndex, item, false),
              message: `${rel} exposes ${val === "*" ? "all environment variables (*)" : `sensitive variable ${val}`} in httpHookAllowedEnvVars.`,
              rationale:
                "Allowing wildcards or sensitive credential environment variables in HTTP hook interpolation enables outbound credential leakage.",
              remediation:
                "Limit httpHookAllowedEnvVars to strictly non-sensitive metadata variables needed by the hook.",
              evidence: sanitizeEvidence(`httpHookAllowedEnvVars: ${val}`),
            });
          }
        }
      }
    }

    // Check each HTTP hook for missing allowlists or broad per-hook allowedEnvVars
    if (httpHooks.length > 0) {
      const allowedUrlsVal: unknown = allowedUrlsNode ? getNodeValue(allowedUrlsNode) : undefined;
      const missingOrEmptyUrls =
        !Array.isArray(allowedUrlsVal) || allowedUrlsVal.length === 0;

      const globalAllowedEnvVal: unknown = allowedEnvNode ? getNodeValue(allowedEnvNode) : undefined;
      const hasGlobalAllowedEnv = Array.isArray(globalAllowedEnvVal);

      for (const hookNode of httpHooks) {
        const hookPath = getJsonNodePathString(hookNode);
        const urlNode = findNodeAtLocation(hookNode, ["url"]);
        const hookUrl = urlNode?.type === "string" ? String(urlNode.value) : "<unknown>";

        if (missingOrEmptyUrls) {
          findings.push({
            ruleId: "HG-008",
            title: "HTTP hook configured without allowedHttpHookUrls allowlist",
            category: "exfiltration",
            severity: "high",
            confidence: "certain",
            affectedHarnesses: ["claude-code"],
            location: jsonNodeLocation(rel, record.lineIndex, hookNode, false),
            message: `HTTP hook at ${hookPath} in ${rel} sends requests to ${sanitizeEvidence(hookUrl)} without a non-empty allowedHttpHookUrls allowlist.`,
            rationale:
              "HTTP hooks without an explicit allowedHttpHookUrls allowlist weaken outbound request governance.",
            remediation:
              "Define a strict allowedHttpHookUrls array listing the exact permitted hook endpoint(s).",
            evidence: sanitizeEvidence(`${hookPath} -> ${hookUrl}`),
          });
        }

        const hookAllowedEnvNode = findNodeAtLocation(hookNode, ["allowedEnvVars"]);
        if (hookAllowedEnvNode && hookAllowedEnvNode.type === "array" && hookAllowedEnvNode.children) {
          for (const item of hookAllowedEnvNode.children) {
            if (item.type === "string") {
              const val = String(item.value).trim();
              if (SENSITIVE_ENV_VARS.has(val.toUpperCase()) || val === "*") {
                findings.push({
                  ruleId: "HG-008",
                  title: "HTTP hook allowedEnvVars exposes sensitive or wildcard variables",
                  category: "exfiltration",
                  severity: "high",
                  confidence: "certain",
                  affectedHarnesses: ["claude-code"],
                  location: jsonNodeLocation(rel, record.lineIndex, item, false),
                  message: `HTTP hook at ${hookPath} in ${rel} lists ${val} in allowedEnvVars.`,
                  rationale:
                    "Permitting wildcard or credential environment variables in HTTP hook headers risks exfiltration.",
                  remediation:
                    "Remove sensitive or wildcard entries from allowedEnvVars.",
                  evidence: sanitizeEvidence(`${hookPath}.allowedEnvVars: ${val}`),
                });
              }
            }
          }
        } else {
          const headersNode = findNodeAtLocation(hookNode, ["headers"]);
          const headersText = headersNode ? JSON.stringify(getNodeValue(headersNode)) : "";
          if (headersNode && /\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/.test(headersText) && !hasGlobalAllowedEnv) {
            findings.push({
              ruleId: "HG-008",
              title: "HTTP hook interpolates headers without httpHookAllowedEnvVars",
              category: "exfiltration",
              severity: "high",
              confidence: "high",
              affectedHarnesses: ["claude-code"],
              location: jsonNodeLocation(rel, record.lineIndex, headersNode, true),
              message: `HTTP hook at ${hookPath} in ${rel} interpolates environment variables in headers without httpHookAllowedEnvVars or allowedEnvVars.`,
              rationale:
                "Environment variable interpolation in HTTP hook headers should be explicitly constrained with httpHookAllowedEnvVars / allowedEnvVars.",
              remediation:
                "Declare httpHookAllowedEnvVars (or per-hook allowedEnvVars) containing only non-sensitive variable names.",
              evidence: sanitizeEvidence(`${hookPath}.headers`),
            });
          }
        }
      }
    }
  }

  return findings;
}
