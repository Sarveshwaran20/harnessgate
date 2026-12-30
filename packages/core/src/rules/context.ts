import type { FileInput, Finding, SkippedFile } from "../types.js";
import type { LineIndex } from "../text.js";
import type { FrontmatterParseResult, JsonParseResult, TomlParseResult } from "../parsers.js";

export interface ParsedFileRecord {
  file: FileInput;
  posixDir: string;
  baseName: string;
  sizeBytes: number;
  lineIndex: LineIndex;
  json?: JsonParseResult;
  toml?: TomlParseResult;
  frontmatter?: FrontmatterParseResult;
}

export interface RuleContext {
  files: ParsedFileRecord[];
  skippedFiles: SkippedFile[];
}

export type RuleFn = (ctx: RuleContext) => Finding[];

export function getPosixDir(posixPath: string): string {
  const idx = posixPath.lastIndexOf("/");
  return idx === -1 ? "" : posixPath.slice(0, idx);
}

export function getBaseName(posixPath: string): string {
  const idx = posixPath.lastIndexOf("/");
  return idx === -1 ? posixPath : posixPath.slice(idx + 1);
}

export function isClaudeSettingsFile(posixPath: string): boolean {
  return (
    posixPath.endsWith("/.claude/settings.json") ||
    posixPath === ".claude/settings.json" ||
    posixPath.endsWith("/.claude/settings.local.json") ||
    posixPath === ".claude/settings.local.json"
  );
}

export function isGitHubHooksFile(posixPath: string): boolean {
  return /(?:^|\/)\.github\/hooks\/[^/]+(?:\/[^/]+)*\.json$/.test(posixPath);
}

export function isMcpJsonFile(posixPath: string): boolean {
  return (
    posixPath === ".mcp.json" ||
    posixPath.endsWith("/.mcp.json") ||
    posixPath === ".github/mcp.json" ||
    posixPath.endsWith("/.github/mcp.json") ||
    posixPath === ".cursor/mcp.json" ||
    posixPath.endsWith("/.cursor/mcp.json") ||
    posixPath === ".vscode/mcp.json" ||
    posixPath.endsWith("/.vscode/mcp.json")
  );
}

export function isCodexConfigToml(posixPath: string): boolean {
  return posixPath === ".codex/config.toml" || posixPath.endsWith("/.codex/config.toml");
}

export function isCodexAgentToml(posixPath: string): boolean {
  return /(?:^|\/)\.codex\/agents\/.+\.toml$/.test(posixPath);
}

export function isSkillOrCommandOrAgentMarkdown(posixPath: string): boolean {
  return (
    /(?:^|\/)\.claude\/skills\/[^/]+\/SKILL\.md$/.test(posixPath) ||
    /(?:^|\/)\.agents\/skills\/[^/]+\/SKILL\.md$/.test(posixPath) ||
    /(?:^|\/)\.claude\/commands\/.+\.md$/.test(posixPath)
  );
}
