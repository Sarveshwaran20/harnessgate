import { sanitizeEvidence } from "../text.js";
import type { Finding, HarnessId } from "../types.js";
import {
  isCodexAgentToml,
  isSkillOrCommandOrAgentMarkdown,
  type RuleContext,
} from "./context.js";

const EXEC_FRONTMATTER_KEYS = ["hooks", "command", "commands", "bash", "powershell", "shell", "exec"];

function hasNonEmptyExecValue(val: unknown): boolean {
  if (typeof val === "string") return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (val && typeof val === "object") return Object.keys(val).length > 0;
  return false;
}

function classifyInventoryTarget(rel: string): {
  kindLabel: "skill" | "command" | "subagent";
  harnesses: HarnessId[];
} {
  if (/(?:^|\/)\.claude\/skills\/[^/]+\/SKILL\.md$/.test(rel)) {
    return { kindLabel: "skill", harnesses: ["claude-code"] };
  }
  if (/(?:^|\/)\.agents\/skills\/[^/]+\/SKILL\.md$/.test(rel)) {
    return { kindLabel: "skill", harnesses: ["codex", "opencode", "generic"] };
  }
  if (/(?:^|\/)\.claude\/commands\/.+\.md$/.test(rel)) {
    return { kindLabel: "command", harnesses: ["claude-code"] };
  }
  return { kindLabel: "subagent", harnesses: ["codex"] };
}

export function runHg014(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const rel = record.file.relativePath;
    const isMdTarget = isSkillOrCommandOrAgentMarkdown(rel);
    const isTomlTarget = isCodexAgentToml(rel);
    if (!isMdTarget && !isTomlTarget) {
      continue;
    }

    const { kindLabel, harnesses } = classifyInventoryTarget(rel);
    const matchedExecKeys: string[] = [];
    let displayName = record.baseName;

    if (isMdTarget && record.frontmatter?.ok && record.frontmatter.data) {
      const data = record.frontmatter.data;
      if (typeof data.name === "string" && data.name.trim().length > 0) {
        displayName = data.name.trim();
      }
      for (const key of EXEC_FRONTMATTER_KEYS) {
        if (key in data && hasNonEmptyExecValue(data[key])) {
          matchedExecKeys.push(key);
        }
      }
    }

    if (isTomlTarget && record.toml?.ok && record.toml.value) {
      const data = record.toml.value;
      if (typeof data.name === "string" && data.name.trim().length > 0) {
        displayName = data.name.trim();
      }
      for (const key of [...EXEC_FRONTMATTER_KEYS, "mcp_servers"]) {
        if (key in data && hasNonEmptyExecValue(data[key])) {
          matchedExecKeys.push(key);
        }
      }
    }

    const hasExec = matchedExecKeys.length > 0;
    findings.push({
      ruleId: "HG-014",
      title: hasExec
        ? `Agent ${kindLabel} declares hooks or command execution`
        : `Agent ${kindLabel} inventory item`,
      category: "inventory",
      severity: hasExec ? "high" : "info",
      confidence: "certain",
      affectedHarnesses: harnesses,
      location: record.lineIndex.lineLocation(rel, 1),
      message: hasExec
        ? `${kindLabel[0]!.toUpperCase()}${kindLabel.slice(1)} "${sanitizeEvidence(displayName, 60)}" in ${rel} declares executable frontmatter/config keys (${matchedExecKeys.join(", ")}).`
        : `Discovered ${kindLabel} "${sanitizeEvidence(displayName, 60)}" at ${rel}.`,
      rationale: hasExec
        ? "Skills, commands, and subagents that declare hooks or shell commands can execute code automatically when invoked."
        : "Inventorying repository skills, commands, and subagents provides visibility into active agent extensions.",
      remediation: hasExec
        ? "Review the declared hooks/commands carefully before trusting or invoking this extension."
        : "Verify that this extension is intentional and review its instructions periodically.",
      evidence: sanitizeEvidence(
        hasExec ? `${rel} [${matchedExecKeys.join(", ")}]` : `${rel} (${displayName})`,
      ),
    });
  }

  return findings;
}
