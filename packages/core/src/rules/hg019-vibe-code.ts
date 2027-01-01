import { sanitizeEvidence } from "../text.js";
import type { Finding, RuleCategory, Severity } from "../types.js";
import { type ParsedFileRecord, type RuleContext } from "./context.js";

interface LinePatternSpec {
  id: string;
  category: RuleCategory;
  severity: Severity;
  confidence: "certain" | "high" | "medium";
  title: string;
  regex: RegExp;
  message: (matchText: string, file: string) => string;
  rationale: string;
  remediation: string;
  skipPlaceholders?: boolean;
}

const VIBE_CODE_PATTERNS: readonly LinePatternSpec[] = [
  {
    id: "dynamic-eval",
    category: "execution",
    severity: "high",
    confidence: "high",
    title: "Unsafe dynamic code evaluation (eval / new Function)",
    regex: /\b(?:eval|exec)\s*\(|new\s+Function\s*\(/,
    message: (_m, file) => `Unsafe dynamic code execution call detected in ${file}.`,
    rationale:
      "AI-generated code occasionally reaches for eval(), exec(), or new Function(), enabling arbitrary code execution if any tainted input reaches it.",
    remediation: "Replace dynamic evaluation with JSON.parse, explicit lookup tables, or safe structured parsers.",
  },
  {
    id: "shell-exec",
    category: "execution",
    severity: "high",
    confidence: "high",
    title: "Shell command execution with shell interpolation enabled",
    regex: /\b(?:os\.system\s*\(|child_process.*\bexec(?:Sync)?\s*\(|shell\s*[:=]\s*[Tt]rue\b)/,
    message: (_m, file) => `Shell-invoking execution API detected in ${file}.`,
    rationale:
      "Spawning commands via a shell (os.system, child_process.exec, shell=True) risks OS command injection when arguments include external input.",
    remediation: "Use execFile/spawn with shell: false or subprocess.run([...], shell=False) with an argument array.",
  },
  {
    id: "unsafe-deserialization",
    category: "execution",
    severity: "high",
    confidence: "high",
    title: "Unsafe deserialization (pickle / yaml.load without SafeLoader)",
    regex: /\b(?:pickle\.loads?\s*\(|yaml\.load\s*\((?![^)]*SafeLoader)[^)]*\))/,
    message: (_m, file) => `Unsafe deserialization call detected in ${file}.`,
    rationale:
      "Loading untrusted data with pickle or default yaml.load can execute arbitrary Python objects.",
    remediation: "Use json.loads or yaml.safe_load instead of pickle or unrestricted yaml.load.",
  },
  {
    id: "dom-xss",
    category: "execution",
    severity: "medium",
    confidence: "high",
    title: "Raw HTML injection sink (dangerouslySetInnerHTML / innerHTML)",
    regex: /\b(?:dangerouslySetInnerHTML|\.innerHTML\s*=)/,
    message: (_m, file) => `Raw HTML rendering sink detected in ${file}.`,
    rationale:
      "Assigning unescaped strings to dangerouslySetInnerHTML or innerHTML introduces Cross-Site Scripting (XSS) vulnerabilities.",
    remediation: "Render plain text with textContent/JSX bindings or sanitize HTML with DOMPurify before rendering.",
  },
  {
    id: "tls-verify-disabled",
    category: "exfiltration",
    severity: "critical",
    confidence: "certain",
    title: "TLS certificate verification disabled in application or config",
    regex: /(?:rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*[:=]\s*["']?0\b|verify\s*=\s*False\b)/,
    message: (_m, file) => `TLS certificate verification is disabled in ${file}.`,
    rationale:
      "Disabling TLS verification allows silent man-in-the-middle interception of credentials and API traffic.",
    remediation: "Remove TLS bypass flags and configure valid CA certificates instead.",
  },
  {
    id: "sql-interpolation",
    category: "execution",
    severity: "high",
    confidence: "medium",
    title: "Potential SQL query string interpolation",
    regex: /(?:`(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{|f["'](?:SELECT|INSERT|UPDATE|DELETE)\b[^"']*\{)/i,
    message: (_m, file) => `Interpolated SQL string template detected in ${file}.`,
    rationale:
      "Building SQL statements with template literals or Python f-strings instead of parameterized bindings creates SQL injection risk.",
    remediation: "Use parameterized placeholders (? / $1 / ORM bind parameters) instead of string interpolation.",
  },
  {
    id: "db-url-creds",
    category: "secrets",
    severity: "high",
    confidence: "high",
    title: "Hardcoded database or broker credentials in URI",
    regex: /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^/\s:${]+:[^/\s@${]+@[^/\s]+/i,
    message: (_m, file) => `Embedded username/password found in connection URI inside ${file}.`,
    rationale:
      "Checked-in connection URIs with embedded passwords expose database access to anyone with repository access.",
    remediation: "Load database credentials from environment variables or a secret manager rather than committing URIs with passwords.",
    skipPlaceholders: true,
  },
  {
    id: "hardcoded-fallback-secret",
    category: "secrets",
    severity: "high",
    confidence: "high",
    title: "Hardcoded token or fallback secret in source or config",
    regex:
      /(?:\b(?:JWT_SECRET|AUTH_SECRET|SESSION_SECRET|SIGNING_KEY|ADMIN_PASSWORD)\b\s*(?:\|\||\?\?|[:=])\s*["'][^"']{4,}["']|(?:sk-proj-|sk-ant-|ghp_|github_pat_|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}))/,
    message: (_m, file) => `Hardcoded secret or fallback key detected in ${file}.`,
    rationale:
      "Fallback secret strings (like `process.env.JWT_SECRET || 'dev-secret'`) and API token literals compromise authentication in production.",
    remediation: "Fail fast if required secret env vars are unset and rotate any exposed credentials immediately.",
    skipPlaceholders: true,
  },
  {
    id: "wildcard-cors-creds",
    category: "compatibility",
    severity: "medium",
    confidence: "medium",
    title: "Overly permissive wildcard CORS configuration",
    regex: /(?:origin\s*:\s*["']\*["']|allow_origins\s*=\s*\[\s*["']\*["']\s*\]|Access-Control-Allow-Origin["']?\s*[:=]\s*["']\*["'])/i,
    message: (_m, file) => `Wildcard CORS origin ('*') detected in ${file}.`,
    rationale:
      "Permitting all origins (`*`) lets arbitrary third-party web pages read authenticated or sensitive responses if combined with credentials.",
    remediation: "Restrict CORS allowed origins to an explicit allowlist of trusted application domains.",
  },
];

const PLACEHOLDER_VALUE_RE = /(?:YOUR_|CHANGE_?ME|EXAMPLE|PLACEHOLDER|<[^>]+>|xxx+|\$\{[^}]+\}|localhost|127\.0\.0\.1)/i;

function isGeneralCodeOrEnvFile(rel: string): boolean {
  const base = rel.includes("/") ? rel.slice(rel.lastIndexOf("/") + 1) : rel;
  if (
    base === ".env.example" ||
    base === ".env.sample" ||
    base === ".env.template" ||
    /(?:^|\/)(?:test|tests|__tests__|fixtures)\//.test(rel)
  ) {
    return false;
  }
  return (
    base === ".env" ||
    base.startsWith(".env.") ||
    base === "package.json" ||
    /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|html?|vue|svelte|astro|py|sh|bash|zsh|ps1|ya?ml)$/i.test(base)
  );
}

function scanRecord(record: ParsedFileRecord, out: Finding[]): void {
  const rel = record.file.relativePath;
  if (!isGeneralCodeOrEnvFile(rel)) {
    return;
  }

  const lines = record.file.text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i] ?? "";
    const trimmed = lineText.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("# ")) {
      continue;
    }

    for (const pat of VIBE_CODE_PATTERNS) {
      const m = pat.regex.exec(lineText);
      if (!m) continue;
      if (pat.skipPlaceholders && PLACEHOLDER_VALUE_RE.test(lineText)) {
        continue;
      }

      const col = m.index + 1;
      const endCol = col + m[0].length;
      out.push({
        ruleId: "HG-019",
        title: pat.title,
        category: pat.category,
        severity: pat.severity,
        confidence: pat.confidence,
        affectedHarnesses: ["generic"],
        location: {
          file: rel,
          line: i + 1,
          column: col,
          endLine: i + 1,
          endColumn: endCol,
        },
        message: pat.message(m[0], rel),
        rationale: pat.rationale,
        remediation: pat.remediation,
        evidence: sanitizeEvidence(trimmed),
      });
    }
  }
}

export function runHg019(ctx: RuleContext): Finding[] {
  const findings: Finding[] = [];
  for (const record of ctx.files) {
    scanRecord(record, findings);
  }
  return findings;
}
