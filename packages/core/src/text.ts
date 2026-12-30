import type { SourceLocation } from "./types.js";

/**
 * 1-indexed line/column resolver that handles LF, CRLF, and CR line endings accurately.
 */
export class LineIndex {
  private readonly lineStarts: number[];
  readonly lineCount: number;

  constructor(private readonly text: string) {
    const starts: number[] = [0];
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      if (ch === 13 /* \r */) {
        if (text.charCodeAt(i + 1) === 10 /* \n */) {
          i++;
        }
        starts.push(i + 1);
      } else if (ch === 10 /* \n */) {
        starts.push(i + 1);
      }
    }
    this.lineStarts = starts;
    this.lineCount = starts.length;
  }

  positionAt(offset: number): { line: number; column: number } {
    const clamped = Math.max(0, Math.min(offset, this.text.length));
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const start = this.lineStarts[mid]!;
      if (start <= clamped) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    const lineIndex = Math.max(0, high);
    const lineStart = this.lineStarts[lineIndex]!;
    return {
      line: lineIndex + 1,
      column: clamped - lineStart + 1,
    };
  }

  locationFromOffsets(file: string, startOffset: number, endOffset: number): SourceLocation {
    const start = this.positionAt(startOffset);
    const safeEnd = Math.max(startOffset, endOffset);
    const end = this.positionAt(safeEnd);
    return {
      file,
      line: start.line,
      column: start.column,
      endLine: end.line,
      endColumn: end.column,
    };
  }

  lineLocation(file: string, lineNumber1Indexed: number): SourceLocation {
    const idx = Math.max(0, Math.min(lineNumber1Indexed - 1, this.lineStarts.length - 1));
    const startOffset = this.lineStarts[idx]!;
    const nextStart =
      idx + 1 < this.lineStarts.length ? this.lineStarts[idx + 1]! : this.text.length;
    let endOffset = nextStart;
    if (endOffset > startOffset && this.text.charCodeAt(endOffset - 1) === 10) {
      endOffset--;
    }
    if (endOffset > startOffset && this.text.charCodeAt(endOffset - 1) === 13) {
      endOffset--;
    }
    return this.locationFromOffsets(file, startOffset, endOffset);
  }

  getLineText(lineNumber1Indexed: number): string {
    const idx = Math.max(0, Math.min(lineNumber1Indexed - 1, this.lineStarts.length - 1));
    const startOffset = this.lineStarts[idx]!;
    const nextStart =
      idx + 1 < this.lineStarts.length ? this.lineStarts[idx + 1]! : this.text.length;
    let endOffset = nextStart;
    if (endOffset > startOffset && this.text.charCodeAt(endOffset - 1) === 10) {
      endOffset--;
    }
    if (endOffset > startOffset && this.text.charCodeAt(endOffset - 1) === 13) {
      endOffset--;
    }
    return this.text.slice(startOffset, endOffset);
  }
}

export function countNonEmptyLines(text: string): number {
  const lines = text.split(/\r\n|\r|\n/);
  let count = 0;
  for (const line of lines) {
    if (line.trim().length > 0) {
      count++;
    }
  }
  return count;
}

export function isDangerousUnicodeCodePoint(cp: number, offset: number): boolean {
  if (cp >= 0x202a && cp <= 0x202e) return true;
  if (cp >= 0x2066 && cp <= 0x2069) return true;
  if (cp >= 0x200b && cp <= 0x200f) return true;
  if (cp === 0x2060 || cp === 0x00ad) return true;
  if (cp === 0xfeff && offset > 0) return true;
  if (cp >= 0xe0000 && cp <= 0xe007f) return true;
  return false;
}

export function formatCodePointEscape(cp: number): string {
  const hex = cp.toString(16).toUpperCase().padStart(4, "0");
  return cp <= 0xffff ? `\\u${hex}` : `\\u{${hex}}`;
}

/**
 * Escapes ASCII/C1 control characters and dangerous invisible/bidirectional
 * Unicode code points so no untrusted input can spoof or inject terminal/UI control sequences.
 */
export function escapeControlAndBidiChars(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; ) {
    const cp = input.codePointAt(i)!;
    const charLen = cp > 0xffff ? 2 : 1;
    if (cp === 0x0a) {
      out += "\\n";
    } else if (cp === 0x0d) {
      out += "\\r";
    } else if (cp === 0x09) {
      out += "\\t";
    } else if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) {
      out += `\\u${cp.toString(16).toUpperCase().padStart(4, "0")}`;
    } else if (isDangerousUnicodeCodePoint(cp, i === 0 ? 0 : i) || cp === 0xfeff) {
      out += formatCodePointEscape(cp);
    } else {
      out += input.slice(i, i + charLen);
    }
    i += charLen;
  }
  return out;
}

const TOKEN_PATTERNS: RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{6,}/g,
  /\bsk-proj-[A-Za-z0-9_-]{6,}/g,
  /\bsk-[A-Za-z0-9_-]{12,}/g,
  /\bgh[pousr]_[A-Za-z0-9_]{8,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{10,}/g,
  /\bglpat-[A-Za-z0-9_-]{8,}/g,
  /\bxox[baprs]-[A-Za-z0-9-]{8,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{16,}/g,
];

/**
 * Redacts known token patterns, Authorization bearer/basic payloads, and URL userinfo credentials.
 */
export function redactSecretsInText(input: string): string {
  let out = input;
  // Redact URL userinfo credentials: scheme://user:pass@host -> scheme://[REDACTED]@host
  out = out.replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/\s@]+)@/g, "$1[REDACTED]@");
  // Redact Bearer / Basic auth headers
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, "$1 [REDACTED]");
  // Redact known token prefixes while preserving only the prefix identifier if helpful
  for (const pattern of TOKEN_PATTERNS) {
    out = out.replace(pattern, (match) => {
      const dashIdx = match.indexOf("-");
      const underIdx = match.indexOf("_");
      if (match.startsWith("sk-ant-")) return "sk-ant-[REDACTED]";
      if (match.startsWith("sk-proj-")) return "sk-proj-[REDACTED]";
      if (match.startsWith("github_pat_")) return "github_pat_[REDACTED]";
      if (underIdx > 0 && underIdx <= 5) return `${match.slice(0, underIdx + 1)}[REDACTED]`;
      if (dashIdx > 0 && dashIdx <= 6) return `${match.slice(0, dashIdx + 1)}[REDACTED]`;
      return "[REDACTED]";
    });
  }
  return out;
}

export function sanitizeEvidence(input: string, maxLength = 200): string {
  const redacted = redactSecretsInText(input);
  const escaped = escapeControlAndBidiChars(redacted);
  if (escaped.length <= maxLength) {
    return escaped;
  }
  return `${escaped.slice(0, maxLength - 3)}...`;
}

export function sanitizeText(input: string): string {
  return escapeControlAndBidiChars(redactSecretsInText(input));
}
