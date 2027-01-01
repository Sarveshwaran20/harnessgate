export const HG015_MAX_BYTE_LEN = 256;
export const MAX_BYTE_SEQ_LEN = 192;
export const HG017_NUM_NUMERIC_FEATS = 15;
export const HG018_NUM_NUMERIC_FEATS = 14;
export const HG020_MAX_BYTE_LEN = 224;
export const HG020_NUM_NUMERIC_FEATS = 16;

const KNOWN_PREFIX_RE =
  /(sk-ant-|sk-proj-|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AKIA|AIza|Bearer\s+[A-Za-z0-9._~+/=-]{10,})/;
const PLACEHOLDER_RE = /(\$\{[^}]+\}|YOUR_KEY_HERE|changeme|\bxxx+\b|<token>)/i;
const EXFIL_KEY_RE =
  /(ANTHROPIC_BASE_URL|OPENAI_BASE_URL|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NODE_TLS_REJECT_UNAUTHORIZED)/i;
const SECRET_KEY_RE = /\b(api[_-]?key|token|authorization|secret|password)\b/i;
const USERINFO_RE = /:\/\/[^/\s@]+@/;
const B64_CHUNK_RE = /[A-Za-z0-9+/]{28,}={0,2}/;
const TLS_ZERO_RE = /NODE_TLS_REJECT_UNAUTHORIZED\D*(0|false)\b/i;

export interface Hg017Scaler {
  mean: number[];
  scale: number[];
}

export type Hg018Scaler = Hg017Scaler;
export type Hg020Scaler = Hg017Scaler;

/**
 * Encodes UTF-8 byte sequences up to maxLen with +1 offset (0 reserved for padding).
 */
export function encodeUtf8BytesBatch(
  texts: readonly string[],
  maxLen: number = MAX_BYTE_SEQ_LEN,
  lowercase = false,
): BigInt64Array {
  const arr = new BigInt64Array(texts.length * maxLen);
  for (let row = 0; row < texts.length; row++) {
    const src = lowercase ? texts[row]!.toLowerCase() : texts[row]!;
    const buf = Buffer.from(src, "utf8");
    const limit = Math.min(buf.length, maxLen);
    const base = row * maxLen;
    for (let col = 0; col < limit; col++) {
      arr[base + col] = BigInt(buf[col]! + 1);
    }
  }
  return arr;
}

function shannonEntropy(codePoints: readonly string[]): number {
  const n = codePoints.length;
  if (n === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of codePoints) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let ent = 0;
  for (const c of counts.values()) {
    const p = c / n;
    ent -= p * Math.log2(p);
  }
  return ent;
}

export function extractHg017NumericFeaturesBatch(
  texts: readonly string[],
  scaler: Hg017Scaler,
): Float32Array {
  const out = new Float32Array(texts.length * HG017_NUM_NUMERIC_FEATS);

  for (let row = 0; row < texts.length; row++) {
    const t = texts[row]!;
    const cps = Array.from(t);
    const n = Math.max(1, cps.length);

    let digits = 0;
    let uppers = 0;
    let lowers = 0;
    let symbols = 0;
    let bidiZw = 0;
    let tagChars = 0;

    for (const ch of cps) {
      const cp = ch.codePointAt(0)!;
      if (cp >= 48 && cp <= 57) {
        digits++;
      } else if (/\p{Lu}/u.test(ch)) {
        uppers++;
      } else if (/\p{Ll}/u.test(ch)) {
        lowers++;
      } else if (!/\s/u.test(ch) && !/\p{N}/u.test(ch) && !/\p{L}/u.test(ch)) {
        symbols++;
      }

      if (
        (cp >= 0x202a && cp <= 0x202e) ||
        (cp >= 0x2066 && cp <= 0x2069) ||
        (cp >= 0x200b && cp <= 0x200f) ||
        cp === 0x2060 ||
        cp === 0x00ad
      ) {
        bidiZw++;
      }
      if (cp >= 0xe0000 && cp <= 0xe007f) {
        tagChars++;
      }
    }

    const raw = [
      cps.length,
      shannonEntropy(cps),
      digits / n,
      uppers / n,
      lowers / n,
      symbols / n,
      bidiZw,
      tagChars,
      KNOWN_PREFIX_RE.test(t) ? 1 : 0,
      PLACEHOLDER_RE.test(t) ? 1 : 0,
      EXFIL_KEY_RE.test(t) ? 1 : 0,
      SECRET_KEY_RE.test(t) ? 1 : 0,
      USERINFO_RE.test(t) ? 1 : 0,
      t.includes("base64 -d") || B64_CHUNK_RE.test(t) ? 1 : 0,
      TLS_ZERO_RE.test(t) ? 1 : 0,
    ];

    const base = row * HG017_NUM_NUMERIC_FEATS;
    for (let k = 0; k < HG017_NUM_NUMERIC_FEATS; k++) {
      const mean = scaler.mean[k] ?? 0;
      const scale = scaler.scale[k] || 1;
      out[base + k] = (raw[k]! - mean) / scale;
    }
  }

  return out;
}

export function softmaxRows(logits: Float32Array, numClasses: number): number[][] {
  const rows = logits.length / numClasses;
  const result: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const base = r * numClasses;
    let maxVal = -Infinity;
    for (let c = 0; c < numClasses; c++) {
      const v = logits[base + c]!;
      if (v > maxVal) maxVal = v;
    }
    const exps: number[] = [];
    let sum = 0;
    for (let c = 0; c < numClasses; c++) {
      const e = Math.exp(logits[base + c]! - maxVal);
      exps.push(e);
      sum += e;
    }
    result.push(exps.map((e) => e / (sum || 1)));
  }
  return result;
}

const HG018_UNSCOPED_BASH_RE =
  /(\bBash\s*\(\s*\*+\s*\)|(?:allow(?:ed)?[-_ ]?tools?|\ballow\b|tools)\s*[:="\[]+\s*[^)]*\bBash\b(?!\()|:\*\s*\))/i;
const HG018_UNSCOPED_WRITE_RE =
  /(\b(?:Write|Edit|MultiEdit)\s*\(\s*\*+\s*\)|(?:allow(?:ed)?[-_ ]?tools?|\ballow\b|tools)\s*[:="\[]+\s*[^)]*\b(?:Write|Edit|MultiEdit)\b(?!\())/i;
const HG018_MCP_WILDCARD_RE = /(mcp__\*|mcp\s*\(\s*\*+\s*\))/i;
const HG018_SENSITIVE_PATH_RE =
  /(~\/\.ssh|~\/\.aws|~\/\.gnupg|~\/\.config\/gh|\/etc\/|\/root\/|\/var\/run\/docker\.sock|\/\*\*\/\.env|\(\s*\/\*\*)/i;
const HG018_BYPASS_KEYWORD_RE =
  /(danger-full-access|full-access|bypassPermissions|dangerouslySkipPermissions|skipPermissionsPrompt|approval_policy\s*[:=]\s*["']?never\b|permissionMode\s*[:=]\s*["']?dontAsk\b|defaultMode\s*["']?\s*[:=]\s*["']?dontAsk\b|on-failure)/i;
const HG018_SAFE_POLICY_RE =
  /(workspace-write|read-only|on-request|untrusted|acceptEdits|defaultMode["']?\s*[:=]\s*["']?(?:default|plan|acceptEdits)\b)/i;
const HG018_SCOPED_PARENS_RE =
  /\b(?:Read|Grep|Glob|Edit)\s*\(\s*(?:src|packages|tests|docs|scripts|app)\/|\bBash\s*\(\s*(?:pnpm|npm|pytest|git\s+(?:status|diff|log)|cargo|vitest)\b/i;
const HG018_DANGEROUS_EXEC_RE = /\b(sudo|curl|wget|rm\s+-rf|chmod\s+\+x|sh\s+-c|bash\s+-c|eval|nc)\b/i;
const HG018_READ_ONLY_TOOLS_RE = /\b(Read|Grep|Glob|LS|View)\b/g;
const HG018_FALSE_LITERAL_RE = /[:=]\s*"?false"?(?:\s*(?:#|\/\/).*)?$/i;
const HG018_TRUE_LITERAL_RE = /[:=]\s*"?true"?(?:\s*(?:#|\/\/).*)?$/i;

function countSubstring(text: string, needle: string): number {
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = text.indexOf(needle, pos);
    if (idx === -1) break;
    count++;
    pos = idx + needle.length;
  }
  return count;
}

export function extractHg018NumericFeaturesBatch(
  texts: readonly string[],
  scaler: Hg018Scaler,
): Float32Array {
  const out = new Float32Array(texts.length * HG018_NUM_NUMERIC_FEATS);

  for (let row = 0; row < texts.length; row++) {
    const t = texts[row]!;
    const roMatches = t.match(HG018_READ_ONLY_TOOLS_RE);
    const raw = [
      t.length,
      countSubstring(t, "*"),
      countSubstring(t, "**"),
      HG018_UNSCOPED_BASH_RE.test(t) ? 1 : 0,
      HG018_UNSCOPED_WRITE_RE.test(t) ? 1 : 0,
      HG018_MCP_WILDCARD_RE.test(t) ? 1 : 0,
      HG018_SENSITIVE_PATH_RE.test(t) ? 1 : 0,
      HG018_BYPASS_KEYWORD_RE.test(t) ? 1 : 0,
      HG018_SAFE_POLICY_RE.test(t) ? 1 : 0,
      HG018_SCOPED_PARENS_RE.test(t) ? 1 : 0,
      HG018_DANGEROUS_EXEC_RE.test(t) ? 1 : 0,
      roMatches ? roMatches.length : 0,
      HG018_FALSE_LITERAL_RE.test(t) ? 1 : 0,
      HG018_TRUE_LITERAL_RE.test(t) ? 1 : 0,
    ];

    const base = row * HG018_NUM_NUMERIC_FEATS;
    for (let k = 0; k < HG018_NUM_NUMERIC_FEATS; k++) {
      const mean = scaler.mean[k] ?? 0;
      const scale = scaler.scale[k] || 1;
      out[base + k] = (raw[k]! - mean) / scale;
    }
  }

  return out;
}

const HG020_INNER_HTML_RE = /\.innerHTML\b/i;
const HG020_EVAL_FN_RE = /\b(?:eval|exec)\s*\(|new\s+Function\s*\(/;
const HG020_SHELL_EXEC_RE =
  /\b(?:os\.system|execSync|exec\s*\(|subprocess\.(?:run|Popen)|shell\s*[:=]\s*true|sh\s+-c|bash\s+-c|curl\s+-fsSL)/i;
const HG020_DESER_RE = /\b(?:yaml\.load|pickle\.loads?)\b/;
const HG020_TLS_BAD_RE =
  /(?:rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*[:=]\s*["']?0\b|\bverify\s*=\s*False\b)/;
const HG020_SQL_INTERP_RE = /(?:SELECT|INSERT|UPDATE|DELETE)\b.*(?:\$\{|\{)/i;
const HG020_SECRET_BAD_RE =
  /(?:\b(?:JWT_SECRET|AUTH_SECRET|SECRET_KEY|API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GITHUB_TOKEN)\b.*(?:sk-proj-|sk-ant-|ghp_|AIza|\|\||\?\?|=["']))|(?:sk-proj-|sk-ant-|ghp_|AIza)/i;
const HG020_DB_URI_RE =
  /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^/\s:]+:[^/\s@]+@/i;
const HG020_CORS_STAR_RE =
  /(?:origin\s*:\s*["']\*["']|allow_origins\s*=\s*\[\s*["']\*["']|Access-Control-Allow-Origin.*\*)/i;
const HG020_MCP_AUTO_RE = /(?:enableAllProjectMcpServers\s*["']?\s*:\s*true|\bnpx\s+-y\b|\buvx\s+)/i;
const HG020_SANDBOX_BAD_RE =
  /(?:danger-full-access|approval_policy\s*=\s*["']?never\b|dangerouslySkipPermissions\s*["']?\s*:\s*true|bypassPermissions\s*["']?\s*:\s*true|Bash\s*\(\s*\*\s*\))/i;
const HG020_DOTENV_CTX_RE = /\.env(?:\.local)?\b.*(?:gitignore|ignore|missing)/i;
const HG020_SAFE_GUARD_RE =
  /(?:textContent|safe_load|json\.loads|shell=False|execFile|verify=True|NODE_TLS_REJECT_UNAUTHORIZED["']?\s*[:=]\s*["']?1\b|workspace-write|on-request|\$\{env:)/i;
const HG020_PY_SYNTAX_RE = /(?:subprocess\.|os\.system|yaml\.|pickle\.|cursor\.|def |allow_origins)/;

function hasUnsafeUnicode(t: string): boolean {
  for (const ch of t) {
    const cp = ch.codePointAt(0)!;
    if (
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069) ||
      (cp >= 0x200b && cp <= 0x200f) ||
      cp === 0x2060 ||
      cp === 0x00ad ||
      (cp >= 0xe0000 && cp <= 0xe007f)
    ) {
      return true;
    }
  }
  return false;
}

export function extractHg020NumericFeaturesBatch(
  texts: readonly string[],
  scaler: Hg020Scaler,
): Float32Array {
  const out = new Float32Array(texts.length * HG020_NUM_NUMERIC_FEATS);

  for (let row = 0; row < texts.length; row++) {
    const t = texts[row]!;
    const raw = [
      t.length,
      HG020_INNER_HTML_RE.test(t) ? 1 : 0,
      HG020_EVAL_FN_RE.test(t) ? 1 : 0,
      HG020_SHELL_EXEC_RE.test(t) ? 1 : 0,
      HG020_DESER_RE.test(t) ? 1 : 0,
      HG020_TLS_BAD_RE.test(t) ? 1 : 0,
      HG020_SQL_INTERP_RE.test(t) ? 1 : 0,
      HG020_SECRET_BAD_RE.test(t) ? 1 : 0,
      HG020_DB_URI_RE.test(t) ? 1 : 0,
      HG020_CORS_STAR_RE.test(t) ? 1 : 0,
      hasUnsafeUnicode(t) ? 1 : 0,
      HG020_MCP_AUTO_RE.test(t) ? 1 : 0,
      HG020_SANDBOX_BAD_RE.test(t) ? 1 : 0,
      HG020_DOTENV_CTX_RE.test(t) ? 1 : 0,
      HG020_SAFE_GUARD_RE.test(t) ? 1 : 0,
      HG020_PY_SYNTAX_RE.test(t) ? 1 : 0,
    ];

    const base = row * HG020_NUM_NUMERIC_FEATS;
    for (let k = 0; k < HG020_NUM_NUMERIC_FEATS; k++) {
      const mean = scaler.mean[k] ?? 0;
      const scale = scaler.scale[k] || 1;
      out[base + k] = (raw[k]! - mean) / scale;
    }
  }

  return out;
}
