import {
  findNodeAtLocation,
  getNodePath,
  getNodeValue,
  parseTree,
  type JSONPath,
  type Node as JsonNode,
  type ParseError as JsonParseError,
} from "jsonc-parser";
import * as TOML from "smol-toml";
import * as YAML from "yaml";
import { LineIndex } from "./text.js";
import type { SourceLocation } from "./types.js";

export interface JsonParseResult {
  ok: boolean;
  root?: JsonNode;
  value?: unknown;
  errors: JsonParseError[];
}

export function parseJsoncSafe(text: string): JsonParseResult {
  const errors: JsonParseError[] = [];
  if (text.trim().length === 0) {
    return { ok: false, errors: [{ error: 4, offset: 0, length: 0 }] };
  }
  const root = parseTree(text, errors, {
    allowTrailingComma: true,
    disallowComments: false,
    allowEmptyContent: false,
  });
  if (errors.length > 0 || !root) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    root,
    value: getNodeValue(root),
    errors,
  };
}

export function formatJsonPath(path: JSONPath): string {
  let out = "$";
  for (const seg of path) {
    if (typeof seg === "number") {
      out += `[${seg}]`;
    } else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(seg)) {
      out += `.${seg}`;
    } else {
      out += `[${JSON.stringify(seg)}]`;
    }
  }
  return out;
}

export function jsonNodeLocation(
  file: string,
  lineIndex: LineIndex,
  node: JsonNode,
  includePropertyKey = true,
): SourceLocation {
  const target = includePropertyKey && node.parent?.type === "property" ? node.parent : node;
  return lineIndex.locationFromOffsets(file, target.offset, target.offset + target.length);
}

export function getJsonPropertyNode(objNode: JsonNode | undefined, key: string): JsonNode | undefined {
  if (!objNode || objNode.type !== "object") {
    return undefined;
  }
  return findNodeAtLocation(objNode, [key]);
}

export function getJsonNodePathString(node: JsonNode): string {
  return formatJsonPath(getNodePath(node));
}

export interface TomlParseResult {
  ok: boolean;
  value?: Record<string, unknown>;
  error?: string;
}

export function parseTomlSafe(text: string): TomlParseResult {
  try {
    const parsed = TOML.parse(text) as Record<string, unknown>;
    return { ok: true, value: parsed };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Best-effort 1-indexed TOML source location lookup for a table path and optional key.
 */
export function findTomlLocation(
  file: string,
  text: string,
  lineIndex: LineIndex,
  sectionPath: string[],
  keyName?: string,
): SourceLocation {
  const lines = text.split(/\r\n|\r|\n/);
  let currentSection: string[] = [];
  let sectionLine = 1;

  const parseHeader = (line: string): string[] | undefined => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("[") || trimmed.startsWith("[[")) {
      if (trimmed.startsWith("[[") && trimmed.includes("]]")) {
        const inner = trimmed.slice(2, trimmed.indexOf("]]")).trim();
        return inner.split(".").map((s) => s.trim().replace(/^["']|["']$/g, ""));
      }
      return undefined;
    }
    const endIdx = trimmed.indexOf("]");
    if (endIdx === -1) return undefined;
    const inner = trimmed.slice(1, endIdx).trim();
    return inner.split(".").map((s) => s.trim().replace(/^["']|["']$/g, ""));
  };

  const sectionMatches = (current: string[], target: string[]): boolean => {
    if (current.length !== target.length) return false;
    return current.every((seg, idx) => seg === target[idx]);
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    const stripped = rawLine.replace(/#.*$/, "").trim();
    if (!stripped) continue;

    const header = parseHeader(stripped);
    if (header) {
      currentSection = header;
      if (sectionMatches(currentSection, sectionPath)) {
        sectionLine = i + 1;
        if (!keyName) {
          return lineIndex.lineLocation(file, sectionLine);
        }
      }
      continue;
    }

    if (keyName && sectionMatches(currentSection, sectionPath)) {
      const eqIdx = stripped.indexOf("=");
      if (eqIdx > 0) {
        const lhs = stripped.slice(0, eqIdx).trim().replace(/^["']|["']$/g, "");
        if (lhs === keyName) {
          return lineIndex.lineLocation(file, i + 1);
        }
      }
    }
  }

  return lineIndex.lineLocation(file, sectionLine);
}

export interface FrontmatterParseResult {
  hasFrontmatter: boolean;
  ok: boolean;
  data?: Record<string, unknown>;
  bodyOffset: number;
  yamlStartOffset: number;
  error?: string;
}

/**
 * Extracts and parses YAML frontmatter using the YAML 1.2 core schema (no custom tags).
 */
export function parseFrontmatterSafe(text: string): FrontmatterParseResult {
  const startOffset = text.startsWith("\uFEFF") ? 1 : 0;
  const match = /^---[ \t]*(\r\n|\r|\n)/.exec(text.slice(startOffset));
  if (!match) {
    return {
      hasFrontmatter: false,
      ok: true,
      bodyOffset: 0,
      yamlStartOffset: 0,
    };
  }

  const yamlStartOffset = startOffset + match[0].length;
  const rest = text.slice(yamlStartOffset);
  const closeMatch = /(?:^|\r\n|\r|\n)(---|\.\.\.)[ \t]*(?=\r\n|\r|\n|$)/.exec(rest);
  if (!closeMatch) {
    return {
      hasFrontmatter: true,
      ok: false,
      bodyOffset: 0,
      yamlStartOffset,
      error: "Unterminated YAML frontmatter",
    };
  }

  const closeLineOffset =
    closeMatch.index + (closeMatch[0].startsWith("\r\n") ? 2 : closeMatch[0].startsWith("\r") || closeMatch[0].startsWith("\n") ? 1 : 0);
  const yamlText = rest.slice(0, closeLineOffset);
  const afterClose = rest.slice(closeMatch.index + closeMatch[0].length);
  const trailingNewline = /^(\r\n|\r|\n)/.exec(afterClose);
  const bodyOffset =
    yamlStartOffset + closeMatch.index + closeMatch[0].length + (trailingNewline ? trailingNewline[0].length : 0);

  const lineCounter = new YAML.LineCounter();
  const doc = YAML.parseDocument(yamlText, {
    schema: "core",
    strict: true,
    logLevel: "silent",
    lineCounter,
  });

  if (doc.errors.length > 0) {
    return {
      hasFrontmatter: true,
      ok: false,
      bodyOffset,
      yamlStartOffset,
      error: doc.errors[0]?.message ?? "Invalid YAML frontmatter",
    };
  }

  const jsValue: unknown = doc.toJS();
  if (jsValue !== null && jsValue !== undefined && (typeof jsValue !== "object" || Array.isArray(jsValue))) {
    return {
      hasFrontmatter: true,
      ok: false,
      bodyOffset,
      yamlStartOffset,
      error: "Frontmatter must be a YAML mapping",
    };
  }

  return {
    hasFrontmatter: true,
    ok: true,
    data: (jsValue as Record<string, unknown> | null | undefined) ?? {},
    bodyOffset,
    yamlStartOffset,
  };
}
