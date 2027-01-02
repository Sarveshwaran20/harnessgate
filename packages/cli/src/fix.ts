import * as fs from "node:fs";
import * as path from "node:path";
import {
  collectFiles,
  escapeControlAndBidiChars,
  isDangerousUnicodeCodePoint,
  isWithinRoot,
  sanitizeText,
} from "@harnessgate/core";

export interface PlannedFixEdit {
  ruleId: string;
  relativePath: string;
  description: string;
  line: number;
  before: string;
  after: string;
}

export interface FixPlanResult {
  targetRootRealPath: string;
  scannedCount: number;
  edits: PlannedFixEdit[];
  updatedFileContents: Map<string, string>;
}

function stripDangerousUnicode(text: string): { next: string; removedCount: number; firstLine: number; beforeLine: string; afterLine: string } {
  const lines = text.split(/\r?\n/);
  let removedCount = 0;
  let firstLine = 0;
  let beforeLine = "";
  let afterLine = "";

  const newLines = lines.map((line, idx) => {
    let out = "";
    let lineChanged = false;
    let offset = 0;
    for (const ch of line) {
      const cp = ch.codePointAt(0)!;
      if (isDangerousUnicodeCodePoint(cp, idx === 0 ? offset : 1)) {
        removedCount++;
        lineChanged = true;
      } else {
        out += ch;
      }
      offset += ch.length;
    }
    if (lineChanged && firstLine === 0) {
      firstLine = idx + 1;
      beforeLine = escapeControlAndBidiChars(line.trim());
      afterLine = escapeControlAndBidiChars(out.trim());
    }
    return out;
  });

  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  return {
    next: newLines.join(eol),
    removedCount,
    firstLine,
    beforeLine,
    afterLine,
  };
}

interface RegexPatchRule {
  ruleId: string;
  description: string;
  pattern: RegExp;
  replacement: string;
}

const REGEX_FIXES: readonly RegexPatchRule[] = [
  {
    ruleId: "HG-004",
    description: "Disable enableAllProjectMcpServers auto-trust flag",
    pattern: /("enableAllProjectMcpServers"\s*:\s*)true\b/g,
    replacement: "$1false",
  },
  {
    ruleId: "HG-018",
    description: "Restore workspace-write sandbox_mode instead of danger-full-access",
    pattern: /(sandbox_mode\s*=\s*["'])danger-full-access(["'])/g,
    replacement: "$1workspace-write$2",
  },
  {
    ruleId: "HG-018",
    description: "Require approval_policy = on-request instead of never",
    pattern: /(approval_policy\s*=\s*["'])never(["'])/g,
    replacement: "$1on-request$2",
  },
  {
    ruleId: "HG-018",
    description: "Disable dangerouslySkipPermissions / bypassPermissions boolean flags",
    pattern: /("(?:dangerouslySkipPermissions|skipPermissionsPrompt|bypassPermissions)"\s*:\s*)true\b/g,
    replacement: "$1false",
  },
  {
    ruleId: "HG-007",
    description: "Restore TLS certificate verification (rejectUnauthorized / verify / NODE_TLS)",
    pattern: /(rejectUnauthorized\s*:\s*)false\b/g,
    replacement: "$1true",
  },
  {
    ruleId: "HG-019",
    description: "Restore Python requests/httpx verify=True instead of verify=False",
    pattern: /(\bverify\s*=\s*)False\b/g,
    replacement: "$1True",
  },
  {
    ruleId: "HG-007",
    description: "Re-enable Node TLS verification (NODE_TLS_REJECT_UNAUTHORIZED=1)",
    pattern: /(NODE_TLS_REJECT_UNAUTHORIZED\s*[:=]\s*["']?)0(\b["']?)/g,
    replacement: "$11$2",
  },
];

function findMatchLine(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

export function planSafeFixes(
  targetPath: string,
  options: { maxFileBytes?: number; deep?: boolean } = {},
): FixPlanResult {
  const rootRealPath = fs.realpathSync(targetPath);
  const mode = options.deep ? "project" : "harness";
  const baseCollectOpts =
    options.maxFileBytes !== undefined ? { maxFileBytes: options.maxFileBytes } : {};
  let collected = collectFiles(rootRealPath, { ...baseCollectOpts, mode });
  if (!options.deep && collected.files.length === 0) {
    collected = collectFiles(rootRealPath, {
      ...baseCollectOpts,
      mode: "project",
    });
  }

  const edits: PlannedFixEdit[] = [];
  const updatedFileContents = new Map<string, string>();
  let hasEnvFile = false;

  for (const file of collected.files) {
    const base = path.posix.basename(file.relativePath);
    if (base === ".env" || base.startsWith(".env.")) {
      if (base !== ".env.example" && base !== ".env.sample" && base !== ".env.template") {
        hasEnvFile = true;
      }
    }

    let currentText = file.text;
    let fileChanged = false;

    const uni = stripDangerousUnicode(currentText);
    if (uni.removedCount > 0) {
      currentText = uni.next;
      fileChanged = true;
      edits.push({
        ruleId: "HG-003",
        relativePath: file.relativePath,
        description: `Strip ${uni.removedCount} hidden/bidirectional Unicode character(s)`,
        line: uni.firstLine,
        before: uni.beforeLine,
        after: uni.afterLine,
      });
    }

    for (const rule of REGEX_FIXES) {
      rule.pattern.lastIndex = 0;
      const matches = Array.from(currentText.matchAll(rule.pattern));
      if (matches.length === 0) continue;

      const prevText = currentText;
      const beforeLines = prevText.split(/\r?\n/);
      const nextText = prevText.replace(rule.pattern, rule.replacement);
      if (nextText !== prevText) {
        currentText = nextText;
        fileChanged = true;
        const afterLines = currentText.split(/\r?\n/);
        const seenLines = new Set<number>();
        for (const m of matches) {
          const lineNo = findMatchLine(prevText, m.index ?? 0);
          if (seenLines.has(lineNo)) continue;
          seenLines.add(lineNo);
          const beforeSnippet = beforeLines[lineNo - 1]?.trim() ?? m[0];
          const afterSnippet = afterLines[lineNo - 1]?.trim() ?? "";
          edits.push({
            ruleId: rule.ruleId,
            relativePath: file.relativePath,
            description: rule.description,
            line: lineNo,
            before: sanitizeText(beforeSnippet),
            after: sanitizeText(afterSnippet),
          });
        }
      }
    }

    if (fileChanged) {
      updatedFileContents.set(file.relativePath, currentText);
    }
  }

  // Ensure .env* is protected from accidental git commits via .gitignore
  if (hasEnvFile) {
    const gitignorePath = path.join(rootRealPath, ".gitignore");
    const existingIgnore = fs.existsSync(gitignorePath)
      ? fs.readFileSync(gitignorePath, "utf8")
      : "";
    const ignoreLines = new Set(existingIgnore.split(/\r?\n/).map((l) => l.trim()));
    if (!ignoreLines.has(".env") && !ignoreLines.has(".env*")) {
      const additions = [".env", ".env.local"].filter((entry) => !ignoreLines.has(entry));
      if (additions.length > 0) {
        const prefix = existingIgnore.length > 0 && !existingIgnore.endsWith("\n") ? "\n" : "";
        const nextIgnore = `${existingIgnore}${prefix}# Added by HarnessGate fix\n${additions.join("\n")}\n`;
        updatedFileContents.set(".gitignore", nextIgnore);
        edits.push({
          ruleId: "HG-019",
          relativePath: ".gitignore",
          description: "Ignore .env / .env.local so secrets are not committed to git",
          line: existingIgnore ? existingIgnore.split(/\r?\n/).length : 1,
          before: existingIgnore ? "(missing .env ignore rule)" : "(no .gitignore)",
          after: additions.join(", "),
        });
      }
    }
  }

  return {
    targetRootRealPath: rootRealPath,
    scannedCount: collected.files.length,
    edits,
    updatedFileContents,
  };
}

export function applySafeFixes(plan: FixPlanResult): string[] {
  const written: string[] = [];
  for (const [relPosix, nextContent] of plan.updatedFileContents.entries()) {
    const targetFull = path.resolve(plan.targetRootRealPath, ...relPosix.split("/"));
    const parentReal = fs.realpathSync(path.dirname(targetFull));
    if (!isWithinRoot(plan.targetRootRealPath, parentReal)) {
      throw new Error(`Refusing to write outside scan root: ${relPosix}`);
    }
    if (fs.existsSync(targetFull)) {
      const targetReal = fs.realpathSync(targetFull);
      if (!isWithinRoot(plan.targetRootRealPath, targetReal)) {
        throw new Error(`Refusing to follow symlink outside root: ${relPosix}`);
      }
    }
    fs.writeFileSync(targetFull, nextContent, "utf8");
    written.push(relPosix);
  }
  return written;
}
