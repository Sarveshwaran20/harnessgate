import {
  isClaudeSettingsFile,
  isCodexAgentToml,
  isCodexConfigToml,
  isGitHubHooksFile,
  type ParsedFileRecord,
} from "./rules/context.js";
import type { Finding, HarnessFileNode, HarnessGraph, HarnessId, Severity } from "./types.js";

const AGENTS_IMPORT_RE = /(?:^|[\s(`"'])@(?:\.\/)?AGENTS\.md(?=$|[\s)`"',;:])/m;

const ALL_HARNESSES: readonly HarnessId[] = [
  "claude-code",
  "codex",
  "cursor",
  "copilot",
  "opencode",
  "gemini-cli",
  "generic",
];

const SEVERITY_RANK: Record<Severity, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function classifyKind(rel: string, baseName: string): HarnessFileNode["kind"] {
  if (isClaudeSettingsFile(rel) || isCodexConfigToml(rel)) return "settings";
  if (isGitHubHooksFile(rel)) return "hook";
  if (
    rel.endsWith(".mcp.json") ||
    rel.endsWith("/mcp.json") ||
    rel === ".mcp.json"
  ) {
    return "mcp";
  }
  if (baseName === "SKILL.md") return "skill";
  if (/(?:^|\/)\.claude\/commands\/.+\.md$/.test(rel)) return "command";
  if (isCodexAgentToml(rel)) return "agent";
  if (
    /(?:^|\/)\.claude\/rules\/.+\.md$/.test(rel) ||
    /(?:^|\/)\.cursor\/rules\/.+\.mdc$/.test(rel) ||
    /(?:^|\/)\.github\/instructions\/.+\.instructions\.md$/.test(rel)
  ) {
    return "rule";
  }
  return "instruction";
}

function depthOf(posixDir: string): number {
  return posixDir === "" ? 0 : posixDir.split("/").length;
}

export function buildHarnessGraph(
  records: ParsedFileRecord[],
  findings: Finding[],
): HarnessGraph {
  const harnesses: Record<HarnessId, HarnessFileNode[]> = {
    "claude-code": [],
    codex: [],
    cursor: [],
    copilot: [],
    opencode: [],
    "gemini-cli": [],
    generic: [],
  };

  // Index siblings per directory for precedence calculations
  const dirSiblings = new Map<
    string,
    { claude?: string; agents?: string; agentsOverride?: string; claudeImportsAgents?: boolean }
  >();
  for (const r of records) {
    if (
      (r.baseName === "CLAUDE.md" && r.posixDir !== ".claude" && !r.posixDir.endsWith("/.claude")) ||
      r.baseName === "AGENTS.md" ||
      r.baseName === "AGENTS.override.md"
    ) {
      const bucket = dirSiblings.get(r.posixDir) ?? {};
      if (r.baseName === "CLAUDE.md") {
        bucket.claude = r.file.relativePath;
        bucket.claudeImportsAgents = AGENTS_IMPORT_RE.test(r.file.text);
      } else if (r.baseName === "AGENTS.override.md") {
        bucket.agentsOverride = r.file.relativePath;
      } else {
        bucket.agents = r.file.relativePath;
      }
      dirSiblings.set(r.posixDir, bucket);
    }
  }

  // Index active (non-suppressed) max severity per file
  const maxSeverityByFile = new Map<string, number>();
  const hg006Files = new Set<string>();
  for (const f of findings) {
    if (f.ruleId === "HG-006" && !f.suppressed) {
      hg006Files.add(f.location.file);
    }
    if (!f.suppressed) {
      const prev = maxSeverityByFile.get(f.location.file) ?? -1;
      const rank = SEVERITY_RANK[f.severity];
      if (rank > prev) {
        maxSeverityByFile.set(f.location.file, rank);
      }
    }
  }

  const pushNode = (
    harness: HarnessId,
    record: ParsedFileRecord,
    shadowedBy?: string,
    forceDeprecated = false,
  ): void => {
    const rel = record.file.relativePath;
    const maxSev = maxSeverityByFile.get(rel) ?? -1;
    let status: HarnessFileNode["status"] = "active";
    if (shadowedBy) {
      status = "shadowed";
    } else if (forceDeprecated) {
      status = maxSev >= SEVERITY_RANK.high ? "flagged" : "deprecated";
    } else if (maxSev >= SEVERITY_RANK.low) {
      status = "flagged";
    }

    harnesses[harness].push({
      relativePath: rel,
      kind: classifyKind(rel, record.baseName),
      status,
      order: 0,
      ...(shadowedBy ? { shadowedBy } : {}),
      sizeBytes: record.sizeBytes,
      lineCount: record.lineIndex.lineCount,
    });
  };

  for (const r of records) {
    const rel = r.file.relativePath;
    const sib = dirSiblings.get(r.posixDir);

    if (
      r.baseName === "CLAUDE.md" ||
      r.baseName === "CLAUDE.local.md" ||
      /(?:^|\/)\.claude\/rules\/.+\.md$/.test(rel) ||
      /(?:^|\/)\.claude\/skills\/[^/]+\/SKILL\.md$/.test(rel) ||
      /(?:^|\/)\.claude\/commands\/.+\.md$/.test(rel)
    ) {
      pushNode("claude-code", r);
      if (r.baseName === "CLAUDE.md" && r.posixDir !== ".claude" && !r.posixDir.endsWith("/.claude")) {
        const opencodeShadow = sib?.agentsOverride ?? sib?.agents;
        pushNode("opencode", r, opencodeShadow);
      }
      continue;
    }

    if (isClaudeSettingsFile(rel)) {
      pushNode("claude-code", r);
      if (hg006Files.has(rel)) {
        pushNode("cursor", r);
      }
      continue;
    }

    if (r.baseName === "AGENTS.md") {
      const claudeShadow =
        sib?.claude && !sib.claudeImportsAgents ? sib.claude : undefined;
      pushNode("claude-code", r, claudeShadow);
      pushNode("codex", r, sib?.agentsOverride);
      pushNode("opencode", r, sib?.agentsOverride);
      pushNode("generic", r, sib?.agentsOverride);
      continue;
    }

    if (r.baseName === "AGENTS.override.md") {
      pushNode("codex", r);
      pushNode("opencode", r);
      pushNode("generic", r);
      continue;
    }

    if (/(?:^|\/)\.agents\/skills\/[^/]+\/SKILL\.md$/.test(rel)) {
      pushNode("codex", r);
      pushNode("opencode", r);
      pushNode("generic", r);
      continue;
    }

    if (/(?:^|\/)\.cursor\/rules\/.+\.mdc$/.test(rel) || rel === ".cursor/mcp.json" || rel.endsWith("/.cursor/mcp.json")) {
      pushNode("cursor", r);
      continue;
    }

    if (
      rel === ".github/copilot-instructions.md" ||
      rel.endsWith("/.github/copilot-instructions.md") ||
      /(?:^|\/)\.github\/instructions\/.+\.instructions\.md$/.test(rel) ||
      isGitHubHooksFile(rel) ||
      rel === ".github/mcp.json" ||
      rel.endsWith("/.github/mcp.json")
    ) {
      pushNode("copilot", r);
      continue;
    }

    if (rel === ".vscode/mcp.json" || rel.endsWith("/.vscode/mcp.json")) {
      pushNode("copilot", r, undefined, true);
      continue;
    }

    if (rel === ".mcp.json" || rel.endsWith("/.mcp.json")) {
      pushNode("claude-code", r);
      pushNode("opencode", r);
      pushNode("generic", r);
      continue;
    }

    if (isCodexConfigToml(rel) || isCodexAgentToml(rel)) {
      pushNode("codex", r);
      continue;
    }

    if (r.baseName === "GEMINI.md") {
      pushNode("gemini-cli", r);
      continue;
    }
  }

  // Deterministically order each harness list: non-shadowed before shadowed, shallower depth first, then path
  for (const harness of ALL_HARNESSES) {
    const list = harnesses[harness];
    list.sort((a, b) => {
      const aShadow = a.status === "shadowed" ? 1 : 0;
      const bShadow = b.status === "shadowed" ? 1 : 0;
      if (aShadow !== bShadow) return aShadow - bShadow;
      const aDepth = depthOf(a.relativePath.includes("/") ? a.relativePath.slice(0, a.relativePath.lastIndexOf("/")) : "");
      const bDepth = depthOf(b.relativePath.includes("/") ? b.relativePath.slice(0, b.relativePath.lastIndexOf("/")) : "");
      if (aDepth !== bDepth) return aDepth - bDepth;
      return a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0;
    });
    for (let i = 0; i < list.length; i++) {
      list[i]!.order = i;
    }
  }

  return { harnesses };
}
