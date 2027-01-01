import * as fs from "node:fs";
import * as path from "node:path";
import {
  escapeControlAndBidiChars,
  isDangerousUnicodeCodePoint,
  isWithinRoot,
  predictCodeFix,
  sanitizeText,
  type CodeFixStrategy,
  type Finding,
} from "@harnessgate/core";

export interface AiFixProposal {
  id: string;
  finding: Finding;
  relativePath: string;
  line: number;
  strategy: CodeFixStrategy;
  confidence: number;
  explanation: string;
  beforeLine: string;
  afterLine?: string;
  addToGitignore?: string[];
  canApply: boolean;
}

const STRATEGY_EXPLANATIONS: Record<CodeFixStrategy, string> = {
  manual_review:
    "Needs manual inspection because surrounding control flow or business logic cannot be safely rewritten automatically.",
  fix_innerhtml_to_textcontent:
    "Assigning strings into innerHTML parses HTML and executes embedded script payloads (XSS). Switching to textContent renders plain text safely without executing HTML.",
  fix_eval_to_safe_parse:
    "eval() and new Function() compile arbitrary strings as executable code. If user input reaches them, attackers gain full code execution.",
  fix_shell_exec_to_array:
    "Spawning a system shell with string interpolation lets metacharacters inject extra OS commands. Pass arguments as an array with shell disabled.",
  fix_unsafe_deserialization:
    "pickle and unguarded yaml.load instantiate arbitrary objects on untrusted payloads. Use json.loads or yaml.safe_load instead.",
  fix_restore_tls:
    "Disabling TLS verification allows anyone on the network to silently intercept traffic and steal API keys or session tokens.",
  fix_sql_to_parameterized:
    "Interpolating variables directly into SQL strings enables SQL injection. Bind parameters safely as separate query arguments.",
  fix_secret_to_env_lookup:
    "Hardcoded tokens or fallback dev secrets in source or configs leak credentials to anyone with repo access. Read them strictly from environment variables.",
  fix_db_uri_to_env:
    "Checking database URLs with embedded usernames and passwords into code exposes production credentials. Move the URI to an environment variable.",
  fix_cors_to_allowlist:
    "Allowing wildcard '*' origins lets untrusted websites read sensitive API responses. Restrict CORS to an explicit trusted origin allowlist.",
  fix_strip_unicode:
    "Invisible bidirectional and tag Unicode characters can make malicious instructions or code look harmless in editors and PR diffs.",
  fix_harden_mcp:
    "Auto-enabling every project MCP server or running unpinned packages runs external code without explicit review.",
  fix_harden_sandbox:
    "Disabling sandboxes, skipping permission prompts, or granting wildcard Bash(*) access lets agents run destructive host commands unchecked.",
  fix_protect_dotenv:
    ".env files hold local credentials and should always be ignored by git so secrets are never accidentally committed.",
};

function stripDangerousUnicodeFromLine(line: string): string {
  let out = "";
  let offset = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0)!;
    if (!isDangerousUnicodeCodePoint(cp, offset)) {
      out += ch;
    }
    offset += ch.length;
  }
  return out;
}

function synthesizeInnerHtmlFix(line: string): string | undefined {
  // Replace simple inline HTML wrapper tags inside template literals or quoted strings
  const match = /^(\s*.*?)(\.innerHTML)(\s*=\s*)([\s\S]+?)(;?\s*)$/.exec(line);
  if (!match) return undefined;
  const [, prefix, , eq, rhsRaw, semi] = match;
  let rhs = rhsRaw!.trim();

  // Strip simple inline display tags like <span>...</span>, <b>...</b>, <i>...</i>
  if (
    (rhs.startsWith("`") && rhs.endsWith("`")) ||
    (rhs.startsWith('"') && rhs.endsWith('"')) ||
    (rhs.startsWith("'") && rhs.endsWith("'"))
  ) {
    const cleaned = rhs.replace(/<\/?(?:span|b|strong|i|em|code|small)>/gi, "");
    if (!/<[a-z][\s\S]*>/i.test(cleaned.slice(1, -1))) {
      rhs = cleaned;
    } else {
      return undefined;
    }
  }

  return `${prefix}.textContent${eq}${rhs}${semi}`;
}

function synthesizeSqlFix(line: string): string | undefined {
  const jsMatch = /^(\s*)(.*?\.)query\(\s*`([^`]*)`(\s*\);?\s*)$/.exec(line);
  if (jsMatch) {
    const [, indent, callPrefix, sqlTpl, tail] = jsMatch;
    const params: string[] = [];
    const normalizedSql = sqlTpl!.replace(/\$\{([^}]+)\}/g, (_m, expr: string) => {
      params.push(expr.trim());
      return "?";
    });
    if (params.length > 0) {
      return `${indent}${callPrefix}query(${JSON.stringify(normalizedSql)}, [${params.join(", ")}]${tail}`;
    }
  }

  const pyMatch = /^(\s*)(.*?\.)execute\(\s*f(["'])(.*?)\3(\s*\)\s*)$/.exec(line);
  if (pyMatch) {
    const [, indent, callPrefix, quote, sqlTpl, tail] = pyMatch;
    const params: string[] = [];
    const normalizedSql = sqlTpl!.replace(/\{([^}]+)\}/g, (_m, expr: string) => {
      params.push(expr.trim());
      return "%s";
    });
    if (params.length > 0) {
      const tuple = params.length === 1 ? `(${params[0]},)` : `(${params.join(", ")})`;
      return `${indent}${callPrefix}execute(${quote}${normalizedSql}${quote}, ${tuple}${tail}`;
    }
  }
  return undefined;
}

function synthesizeReplacementLine(
  strategy: CodeFixStrategy,
  line: string,
  relPath: string,
): string | undefined {
  switch (strategy) {
    case "manual_review":
      return undefined;

    case "fix_innerhtml_to_textcontent":
      return synthesizeInnerHtmlFix(line);

    case "fix_eval_to_safe_parse": {
      if (/\beval\s*\(/.test(line) && !/new\s+Function/.test(line)) {
        const next = line.replace(/\beval\s*\(/g, "JSON.parse(");
        return next !== line ? next : undefined;
      }
      return undefined;
    }

    case "fix_shell_exec_to_array": {
      if (/shell\s*=\s*True/.test(line)) {
        return line.replace(/shell\s*=\s*True/g, "shell=False");
      }
      if (/shell\s*:\s*true/.test(line)) {
        return line.replace(/shell\s*:\s*true/g, "shell: false");
      }
      if (/\bos\.system\s*\(([^)]+)\)/.test(line)) {
        return line.replace(/\bos\.system\s*\(([^)]+)\)/, "subprocess.run([$1], shell=False, check=True)");
      }
      return undefined;
    }

    case "fix_unsafe_deserialization": {
      if (/\byaml\.load\s*\(/.test(line)) {
        return line
          .replace(/,\s*Loader\s*=\s*[^)]+/g, "")
          .replace(/\byaml\.load\s*\(/g, "yaml.safe_load(");
      }
      if (/\bpickle\.loads?\s*\(/.test(line)) {
        return line.replace(/\bpickle\.loads?\s*\(/g, "json.loads(");
      }
      return undefined;
    }

    case "fix_restore_tls": {
      const next = line
        .replace(/(rejectUnauthorized\s*:\s*)false\b/g, "$1true")
        .replace(/(\bverify\s*=\s*)False\b/g, "$1True")
        .replace(/(NODE_TLS_REJECT_UNAUTHORIZED\s*[:=]\s*["']?)0(\b["']?)/g, "$11$2");
      return next !== line ? next : undefined;
    }

    case "fix_sql_to_parameterized":
      return synthesizeSqlFix(line);

    case "fix_secret_to_env_lookup": {
      // Fallback secrets like: const x = process.env.JWT_SECRET || "dev-secret";
      const fallback = line.replace(
        /(\bprocess\.env\.[A-Z0-9_]+)\s*(?:\|\||\?\?)\s*["'][^"']*["']/g,
        "$1",
      );
      if (fallback !== line) return fallback;

      // .env key=sk-...
      const base = path.posix.basename(relPath);
      if (base === ".env" || base.startsWith(".env.")) {
        const eq = line.indexOf("=");
        if (eq > 0) {
          const k = line.slice(0, eq).replace(/^export\s+/, "").trim();
          return `${line.slice(0, eq + 1)}\${${k}}`;
        }
      }

      // JSON secret property
      if (/\.json$/i.test(base)) {
        const m = /^(\s*"([^"]+)"\s*:\s*)"[^"]*"(,?\s*)$/.exec(line);
        if (m) {
          const envName = m[2]!.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
          return `${m[1]}"\${env:${envName}}"${m[3]}`;
        }
      }
      return undefined;
    }

    case "fix_db_uri_to_env": {
      const jsReplace = line.replace(
        /(["'])(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^"']+\1/i,
        "process.env.DATABASE_URL",
      );
      if (jsReplace !== line && line.includes("=")) return jsReplace;
      const base = path.posix.basename(relPath);
      if (base === ".env" || base.startsWith(".env.")) {
        const eq = line.indexOf("=");
        if (eq > 0) {
          const k = line.slice(0, eq).trim();
          return `${k}=\${${k}}`;
        }
      }
      return undefined;
    }

    case "fix_cors_to_allowlist": {
      if (/origin\s*:\s*["']\*["']/.test(line)) {
        return line.replace(
          /origin\s*:\s*["']\*["']/,
          'origin: process.env.ALLOWED_ORIGIN || "https://app.example.invalid"',
        );
      }
      if (/allow_origins\s*=\s*\[\s*["']\*["']\s*\]/.test(line)) {
        return line.replace(
          /allow_origins\s*=\s*\[\s*["']\*["']\s*\]/,
          'allow_origins=[os.environ.get("ALLOWED_ORIGIN", "https://app.example.invalid")]',
        );
      }
      return undefined;
    }

    case "fix_strip_unicode": {
      const stripped = stripDangerousUnicodeFromLine(line);
      return stripped !== line ? stripped : undefined;
    }

    case "fix_harden_mcp": {
      if (/enableAllProjectMcpServers/.test(line)) {
        const next = line.replace(/("enableAllProjectMcpServers"\s*:\s*)true\b/, "$1false");
        return next !== line ? next : undefined;
      }
      return undefined;
    }

    case "fix_harden_sandbox": {
      const next = line
        .replace(/(sandbox_mode\s*=\s*["'])danger-full-access(["'])/g, "$1workspace-write$2")
        .replace(/(approval_policy\s*=\s*["'])never(["'])/g, "$1on-request$2")
        .replace(/("(?:dangerouslySkipPermissions|skipPermissionsPrompt|bypassPermissions)"\s*:\s*)true\b/g, "$1false")
        .replace(/(["'])Bash\(\*\)\1/g, "$1Bash(pnpm test)$1");
      return next !== line ? next : undefined;
    }

    case "fix_protect_dotenv":
      return undefined;
  }
}

export async function generateAiFixProposals(
  rootDir: string,
  findings: readonly Finding[],
  modelsDirOverride?: string,
): Promise<AiFixProposal[]> {
  const rootReal = fs.realpathSync(rootDir);
  const fileCache = new Map<string, string[]>();

  const targets: Array<{ finding: Finding; lineText: string; relPath: string }> = [];
  for (const f of findings) {
    if (f.suppressed) continue;
    const rel = f.location.file;
    let lines = fileCache.get(rel);
    if (!lines) {
      const fullPath = path.resolve(rootReal, ...rel.split("/"));
      if (!fs.existsSync(fullPath)) continue;
      const realFile = fs.realpathSync(fullPath);
      if (!isWithinRoot(rootReal, realFile)) continue;
      lines = fs.readFileSync(realFile, "utf8").split(/\r?\n/);
      fileCache.set(rel, lines);
    }
    const rawLine = lines[f.location.line - 1] ?? "";
    if (!rawLine.trim()) continue;
    targets.push({ finding: f, lineText: rawLine, relPath: rel });
  }

  if (targets.length === 0) {
    return [];
  }

  const predictions = await predictCodeFix(
    targets.map((t) => t.lineText.trim()),
    modelsDirOverride,
  );

  const proposals: AiFixProposal[] = [];
  const seenKey = new Set<string>();

  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!;
    const key = `${t.relPath}:${t.finding.location.line}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);

    const pred = predictions[i]!;
    const afterLine = synthesizeReplacementLine(pred.strategy, t.lineText, t.relPath);
    const explanation =
      STRATEGY_EXPLANATIONS[pred.strategy] || sanitizeText(t.finding.rationale);

    proposals.push({
      id: `${t.finding.ruleId}@${key}`,
      finding: t.finding,
      relativePath: t.relPath,
      line: t.finding.location.line,
      strategy: pred.strategy,
      confidence: pred.confidence,
      explanation,
      beforeLine: escapeControlAndBidiChars(t.lineText),
      afterLine: afterLine !== undefined ? escapeControlAndBidiChars(afterLine) : undefined,
      canApply: afterLine !== undefined && afterLine !== t.lineText,
    });
  }

  // Also check if .env exists without .gitignore protection
  const envFile = [".env", ".env.local"].find((name) => fs.existsSync(path.join(rootReal, name)));
  if (envFile) {
    const giPath = path.join(rootReal, ".gitignore");
    const giText = fs.existsSync(giPath) ? fs.readFileSync(giPath, "utf8") : "";
    const giLines = new Set(giText.split(/\r?\n/).map((l) => l.trim()));
    if (!giLines.has(".env") && !giLines.has(".env*")) {
      const additions = [".env", ".env.local"].filter((entry) => !giLines.has(entry));
      proposals.push({
        id: "HG-019@.gitignore",
        finding: {
          ruleId: "HG-019",
          title: ".env file present without .gitignore rule",
          category: "secrets",
          severity: "medium",
          confidence: "certain",
          affectedHarnesses: ["generic"],
          location: { file: envFile, line: 1, column: 1, endLine: 1, endColumn: 1 },
          message: `${envFile} exists in the repository without an entry in .gitignore.`,
          rationale: STRATEGY_EXPLANATIONS.fix_protect_dotenv,
          remediation: "Add .env and .env.local to .gitignore.",
        },
        relativePath: ".gitignore",
        line: 1,
        strategy: "fix_protect_dotenv",
        confidence: 1,
        explanation: STRATEGY_EXPLANATIONS.fix_protect_dotenv,
        beforeLine: giText ? "(missing .env rule in .gitignore)" : "(no .gitignore file)",
        afterLine: additions.join(", "),
        addToGitignore: additions,
        canApply: additions.length > 0,
      });
    }
  }

  return proposals;
}

export function applyApprovedAiProposals(
  rootDir: string,
  approved: readonly AiFixProposal[],
): string[] {
  const rootReal = fs.realpathSync(rootDir);
  const byFile = new Map<string, AiFixProposal[]>();
  const modifiedFiles: string[] = [];

  for (const p of approved) {
    if (!p.canApply) continue;
    const list = byFile.get(p.relativePath) ?? [];
    list.push(p);
    byFile.set(p.relativePath, list);
  }

  for (const [relPosix, edits] of byFile.entries()) {
    const fullPath = path.resolve(rootReal, ...relPosix.split("/"));
    const parentReal = fs.realpathSync(path.dirname(fullPath));
    if (!isWithinRoot(rootReal, parentReal)) {
      throw new Error(`Refusing to write outside root: ${relPosix}`);
    }

    if (relPosix === ".gitignore" && edits.some((e) => e.addToGitignore)) {
      const additions = edits.flatMap((e) => e.addToGitignore ?? []);
      const existing = fs.existsSync(fullPath) ? fs.readFileSync(fullPath, "utf8") : "";
      const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
      fs.writeFileSync(fullPath, `${existing}${prefix}${additions.join("\n")}\n`, "utf8");
      modifiedFiles.push(relPosix);
      continue;
    }

    if (!fs.existsSync(fullPath)) continue;
    const realFile = fs.realpathSync(fullPath);
    if (!isWithinRoot(rootReal, realFile)) {
      throw new Error(`Refusing to follow symlink outside root: ${relPosix}`);
    }

    const raw = fs.readFileSync(realFile, "utf8");
    const eol = raw.includes("\r\n") ? "\r\n" : "\n";
    const lines = raw.split(/\r?\n/);

    let changed = false;
    for (const edit of edits) {
      const idx = edit.line - 1;
      if (idx < 0 || idx >= lines.length) continue;
      // Re-synthesize directly from raw unescaped file line so backslashes/unicode aren't corrupted
      const freshAfter = synthesizeReplacementLine(edit.strategy, lines[idx]!, relPosix);
      if (freshAfter !== undefined && freshAfter !== lines[idx]) {
        lines[idx] = freshAfter;
        changed = true;
      }
    }

    if (changed) {
      fs.writeFileSync(realFile, lines.join(eol), "utf8");
      modifiedFiles.push(relPosix);
    }
  }

  return modifiedFiles;
}
