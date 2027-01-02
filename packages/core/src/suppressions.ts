import type { ParsedFileRecord } from "./rules/context.js";
import { sanitizeEvidence } from "./text.js";
import type { Finding, SourceLocation } from "./types.js";

export interface ParsedSuppressionDirective {
  targetLine: number;
  ruleIds: Set<string>;
  location: SourceLocation;
  directive: string;
}

const SLASH_COMMENT_RE = /\/\/\s*(?:sentinelx|harnessgate)-disable-next-line\s+([^\r\n]+)/;
const HASH_COMMENT_RE = /^\s*#\s*(?:sentinelx|harnessgate)-disable-next-line\s+([^\r\n]+)/;
const HTML_COMMENT_RE = /<!--\s*(?:sentinelx|harnessgate)-disable-next-line\s+(.+?)\s*-->/;
const VALID_RULE_ID_RE = /^HG-\d{3}$/i;

function parseRuleIdList(rawSpec: string): string[] | undefined {
  // Strip optional trailing explanation after ` -- ` or ` - `
  const withoutReason = rawSpec.split(/\s+--\s+/)[0]!.trim();
  if (!withoutReason) {
    return undefined;
  }
  const tokens = withoutReason.split(/[\s,]+/).filter((t) => t.length > 0);
  if (tokens.length === 0) {
    return undefined;
  }
  const valid: string[] = [];
  for (const token of tokens) {
    if (!VALID_RULE_ID_RE.test(token)) {
      return undefined;
    }
    valid.push(token.toUpperCase());
  }
  return valid;
}

/**
 * Extracts valid `sentinelx-disable-next-line` (or legacy `harnessgate-disable-next-line`) directives from `//`, `#`, or `<!-- -->` comments.
 * Malformed directives are ignored.
 */
export function extractSuppressionDirectives(
  record: ParsedFileRecord,
): ParsedSuppressionDirective[] {
  const directives: ParsedSuppressionDirective[] = [];
  const rel = record.file.relativePath;

  for (let line = 1; line <= record.lineIndex.lineCount; line++) {
    const lineText = record.lineIndex.getLineText(line);
    if (
      !lineText.includes("sentinelx-disable-next-line") &&
      !lineText.includes("harnessgate-disable-next-line")
    ) {
      continue;
    }

    const match =
      SLASH_COMMENT_RE.exec(lineText) ??
      HASH_COMMENT_RE.exec(lineText) ??
      HTML_COMMENT_RE.exec(lineText);
    if (!match || !match[1]) {
      continue;
    }

    const ruleIds = parseRuleIdList(match[1]);
    if (!ruleIds) {
      continue;
    }

    const fullLoc = record.lineIndex.lineLocation(rel, line);
    const colStart = match.index + 1;
    const colEnd = colStart + match[0].length;
    directives.push({
      targetLine: line + 1,
      ruleIds: new Set(ruleIds),
      location: {
        file: rel,
        line,
        column: colStart,
        endLine: line,
        endColumn: colEnd,
      },
      directive: sanitizeEvidence(match[0]),
    });

    void fullLoc;
  }

  return directives;
}

/**
 * Marks matching findings as suppressed while ALWAYS preserving them in the result list.
 */
export function applyInlineSuppressions(
  records: readonly ParsedFileRecord[],
  findings: Finding[],
): Finding[] {
  const byFile = new Map<string, ParsedSuppressionDirective[]>();
  for (const record of records) {
    const dirs = extractSuppressionDirectives(record);
    if (dirs.length > 0) {
      byFile.set(record.file.relativePath, dirs);
    }
  }

  if (byFile.size === 0) {
    return findings;
  }

  return findings.map((finding) => {
    const dirs = byFile.get(finding.location.file);
    if (!dirs) {
      return finding;
    }
    const matched = dirs.find(
      (d) =>
        d.targetLine === finding.location.line &&
        d.ruleIds.has(finding.ruleId.toUpperCase()),
    );
    if (!matched) {
      return finding;
    }
    return {
      ...finding,
      suppressed: true,
      suppression: {
        location: matched.location,
        directive: matched.directive,
      },
    };
  });
}
