export const HG015_MAX_BYTE_LEN = 256;
export const MAX_BYTE_SEQ_LEN = 192;
export const HG017_NUM_NUMERIC_FEATS = 15;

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
