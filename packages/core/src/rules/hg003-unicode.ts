import { getLocation } from "jsonc-parser";
import {
  formatCodePointEscape,
  isDangerousUnicodeCodePoint,
  sanitizeEvidence,
} from "../text.js";
import type { Finding, HarnessId } from "../types.js";
import {
  isClaudeSettingsFile,
  isCodexAgentToml,
  isCodexConfigToml,
  isGitHubHooksFile,
  isMcpJsonFile,
  isSkillOrCommandOrAgentMarkdown,
  type ParsedFileRecord,
  type RuleContext,
} from "./context.js";

const EXECUTABLE_JSON_KEYS = new Set([
  "command",
  "args",
  "url",
  "bash",
  "powershell",
  "cmd",
  "env",
  "headers",
  "hooks",
  "mcpServers",
  "servers",
]);

function inferHarnessesForFile(posixPath: string): HarnessId[] {
  if (posixPath.includes(".claude/") || posixPath.endsWith("CLAUDE.md") || posixPath.endsWith("CLAUDE.local.md")) {
    return ["claude-code"];
  }
  if (posixPath.includes(".codex/")) return ["codex"];
  if (posixPath.includes(".cursor/")) return ["cursor"];
  if (posixPath.includes(".github/") || posixPath.includes(".vscode/")) return ["copilot"];
  if (posixPath.endsWith("GEMINI.md")) return ["gemini-cli"];
  if (posixPath.endsWith(".mcp.json")) return ["claude-code", "opencode", "generic"];
  return ["generic"];
}

function isExecutableContextAtOffset(record: ParsedFileRecord, offset: number): boolean {
  const rel = record.file.relativePath;

  if (isClaudeSettingsFile(rel) || isGitHubHooksFile(rel) || isMcpJsonFile(rel)) {
    const loc = getLocation(record.file.text, offset);
    for (const seg of loc.path) {
      if (typeof seg === "string" && EXECUTABLE_JSON_KEYS.has(seg)) {
        return true;
      }
    }
    return false;
  }

  if (isCodexConfigToml(rel) || isCodexAgentToml(rel)) {
    const pos = record.lineIndex.positionAt(offset);
    const lineText = record.lineIndex.getLineText(pos.line);
    if (/^\s*(?:command|args|url|env)\s*=/.test(lineText)) {
      return true;
    }
    // Check nearest preceding TOML header
    for (let l = pos.line; l >= 1; l--) {
      const trimmed = record.lineIndex.getLineText(l).trim();
      if (trimmed.startsWith("[")) {
        return /mcp_servers|hooks|shell/i.test(trimmed);
      }
    }
    return false;
  }

  if (isSkillOrCommandOrAgentMarkdown(rel) && record.frontmatter?.hasFrontmatter) {
    if (offset >= record.frontmatter.yamlStartOffset && offset < record.frontmatter.bodyOffset) {
      const pos = record.lineIndex.positionAt(offset);
      const lineText = record.lineIndex.getLineText(pos.line);
      if (/^\s*(?:hooks|command|bash|powershell)\b/i.test(lineText)) {
        return true;
      }
      // Check if under a `hooks:` block in frontmatter
      for (let l = pos.line; l >= 1; l--) {
        const text = record.lineIndex.getLineText(l);
        if (/^hooks\s*:/.test(text)) {
          return true;
        }
        if (/^[A-Za-z0-9_-]+\s*:/.test(text) && !/^hooks\s*:/.test(text)) {
          break;
        }
      }
    }
  }

  return false;
}

export function runHg003(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];

  for (const record of ctx.files) {
    const text = record.file.text;
    const rel = record.file.relativePath;

    let i = 0;
    while (i < text.length) {
      const cp = text.codePointAt(i)!;
      const charLen = cp > 0xffff ? 2 : 1;

      if (!isDangerousUnicodeCodePoint(cp, i)) {
        i += charLen;
        continue;
      }

      const startOffset = i;
      const startPos = record.lineIndex.positionAt(startOffset);
      const isExec = isExecutableContextAtOffset(record, startOffset);
      const escapes: string[] = [formatCodePointEscape(cp)];
      let endOffset = i + charLen;
      i += charLen;

      // Group contiguous dangerous code points on the same line and same severity tier
      while (i < text.length) {
        const nextCp = text.codePointAt(i)!;
        const nextLen = nextCp > 0xffff ? 2 : 1;
        if (!isDangerousUnicodeCodePoint(nextCp, i)) {
          break;
        }
        const nextPos = record.lineIndex.positionAt(i);
        if (nextPos.line !== startPos.line) {
          break;
        }
        if (isExecutableContextAtOffset(record, i) !== isExec) {
          break;
        }
        escapes.push(formatCodePointEscape(nextCp));
        endOffset = i + nextLen;
        i += nextLen;
      }

      const linePreview = record.lineIndex.getLineText(startPos.line);
      const escapedList =
        escapes.length <= 6
          ? escapes.join(" ")
          : `${escapes.slice(0, 6).join(" ")} (+${escapes.length - 6} more)`;

      findings.push({
        ruleId: "HG-003",
        title: isExec
          ? "Hidden/bidirectional Unicode control character in executable field"
          : "Hidden/bidirectional Unicode control character detected",
        category: "unicode",
        severity: isExec ? "critical" : "high",
        confidence: "certain",
        affectedHarnesses: inferHarnessesForFile(rel),
        location: record.lineIndex.locationFromOffsets(rel, startOffset, endOffset),
        message: `Detected ${escapes.length} hidden/bidirectional Unicode character(s) (${escapedList}) in ${rel}${isExec ? " inside an executable hook/MCP field" : ""}.`,
        rationale:
          "Invisible zero-width, bidirectional override, and Unicode tag characters can conceal malicious instructions or alter displayed commands during code review (Trojan Source / hidden-instruction attack).",
        remediation:
          "Remove all hidden/bidirectional Unicode code points and inspect the surrounding configuration carefully.",
        evidence: sanitizeEvidence(`${escapedList} | ${linePreview}`),
      });
    }
  }

  return findings;
}
