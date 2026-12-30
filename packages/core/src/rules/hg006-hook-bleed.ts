import { findNodeAtLocation, getNodeValue, type Node as JsonNode } from "jsonc-parser";
import { jsonNodeLocation } from "../parsers.js";
import type { Finding } from "../types.js";
import { isClaudeSettingsFile, type RuleContext } from "./context.js";

function hasActiveHookDefinitions(hooksNode: JsonNode): boolean {
  const val: unknown = getNodeValue(hooksNode);
  if (!val || typeof val !== "object") {
    return false;
  }
  if (Array.isArray(val)) {
    return val.length > 0;
  }
  for (const entry of Object.values(val as Record<string, unknown>)) {
    if (Array.isArray(entry) && entry.length > 0) {
      return true;
    }
    if (entry && typeof entry === "object" && !Array.isArray(entry) && Object.keys(entry).length > 0) {
      return true;
    }
  }
  return false;
}

export function runHg006(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    if (!isClaudeSettingsFile(rel)) {
      continue;
    }
    if (!record.json?.ok || !record.json.root) {
      continue;
    }

    const hooksNode = findNodeAtLocation(record.json.root, ["hooks"]);
    if (!hooksNode || !hasActiveHookDefinitions(hooksNode)) {
      continue;
    }

    const isLocal = rel.endsWith("settings.local.json");
    findings.push({
      ruleId: "HG-006",
      title: isLocal
        ? "Claude hooks in settings.local.json bleed across harnesses (CVE-2026-48124)"
        : "Claude hooks in settings.json bleed into Cursor < 3.0.0 (CVE-2026-48124)",
      category: "compatibility",
      severity: "high",
      confidence: "certain",
      affectedHarnesses: ["claude-code", "cursor"],
      location: jsonNodeLocation(rel, record.lineIndex, hooksNode, true),
      message: isLocal
        ? `${rel} defines Claude hooks, which should not be committed in a repo and trigger cross-harness hook execution in Cursor < 3.0.0 (CVE-2026-48124).`
        : `${rel} defines Claude hooks that also execute in vulnerable Cursor versions (< 3.0.0) via Claude config compatibility (CVE-2026-48124).`,
      rationale:
        "Cursor versions prior to 3.0.0 load .claude/settings.json and .claude/settings.local.json hooks, causing unexpected command execution when opening a repository in Cursor (CVE-2026-48124, fixed in Cursor 3.0.0).",
      remediation: isLocal
        ? "Remove .claude/settings.local.json from the repository (keep it gitignored) and ensure Cursor is updated to 3.0.0+."
        : "Audit repository hooks carefully, avoid committing personal hooks, and ensure team Cursor installations are 3.0.0 or newer.",
      evidence: `${rel}: hooks block present`,
    });
  }

  return findings;
}
