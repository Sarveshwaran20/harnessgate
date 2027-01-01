export interface WordPieceBatch {
  inputIds: BigInt64Array;
  attentionMask: BigInt64Array;
}

const PAD_TOKEN = "[PAD]";
const UNK_TOKEN = "[UNK]";
const CLS_TOKEN = "[CLS]";
const SEP_TOKEN = "[SEP]";

function isControlChar(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return false;
  if (cp === 0 || cp === 0xfffd) return true;
  if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) return true;
  // Format / invisible control chars (Cf)
  return (
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    cp === 0xfeff ||
    cp === 0x00ad ||
    (cp >= 0xe0000 && cp <= 0xe007f)
  );
}

function isWhitespace(cp: number): boolean {
  return cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d || /\s/u.test(String.fromCodePoint(cp));
}

function isPunctuation(cp: number): boolean {
  if (
    (cp >= 33 && cp <= 47) ||
    (cp >= 58 && cp <= 64) ||
    (cp >= 91 && cp <= 96) ||
    (cp >= 123 && cp <= 126)
  ) {
    return true;
  }
  return /\p{P}/u.test(String.fromCodePoint(cp));
}

function cleanAndLowerText(text: string): string {
  // Normalize NFD, strip combining marks (accents), lowercase, replace control chars
  const nfd = text.normalize("NFD");
  let out = "";
  for (const ch of nfd) {
    const cp = ch.codePointAt(0)!;
    if (isControlChar(cp)) {
      continue;
    }
    if (/\p{Mn}/u.test(ch)) {
      continue;
    }
    if (isWhitespace(cp)) {
      out += " ";
    } else {
      out += ch.toLowerCase();
    }
  }
  return out;
}

function splitOnPunctuation(token: string): string[] {
  const result: string[] = [];
  let buf = "";
  for (const ch of token) {
    const cp = ch.codePointAt(0)!;
    if (isPunctuation(cp)) {
      if (buf.length > 0) {
        result.push(buf);
        buf = "";
      }
      result.push(ch);
    } else {
      buf += ch;
    }
  }
  if (buf.length > 0) {
    result.push(buf);
  }
  return result;
}

/**
 * Strictly offline WordPiece tokenizer matching BERT / BGE uncased `vocab.txt`.
 */
export class OfflineWordPieceTokenizer {
  private readonly vocab: Map<string, number>;
  private readonly unkId: number;
  private readonly clsId: number;
  private readonly sepId: number;
  private readonly padId: number;
  private readonly maxInputCharsPerWord = 100;

  constructor(vocabTxt: string) {
    this.vocab = new Map<string, number>();
    const lines = vocabTxt.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const tok = lines[i]!;
      if (tok.length > 0) {
        this.vocab.set(tok, i);
      }
    }
    this.padId = this.vocab.get(PAD_TOKEN) ?? 0;
    this.unkId = this.vocab.get(UNK_TOKEN) ?? 100;
    this.clsId = this.vocab.get(CLS_TOKEN) ?? 101;
    this.sepId = this.vocab.get(SEP_TOKEN) ?? 102;
  }

  private wordPieceTokenize(word: string): number[] {
    if (word.length > this.maxInputCharsPerWord) {
      return [this.unkId];
    }
    const subIds: number[] = [];
    let start = 0;
    while (start < word.length) {
      let end = word.length;
      let matchedId: number | undefined;
      while (start < end) {
        let substr = word.slice(start, end);
        if (start > 0) {
          substr = `##${substr}`;
        }
        const id = this.vocab.get(substr);
        if (id !== undefined) {
          matchedId = id;
          break;
        }
        end--;
      }
      if (matchedId === undefined) {
        return [this.unkId];
      }
      subIds.push(matchedId);
      start = end;
    }
    return subIds;
  }

  encodeIds(text: string, maxSeqLen: number): number[] {
    const cleaned = cleanAndLowerText(text);
    const wsTokens = cleaned.trim().split(/\s+/).filter((t) => t.length > 0);
    const ids: number[] = [this.clsId];
    const maxContentTokens = Math.max(0, maxSeqLen - 2);

    outer: for (const wsTok of wsTokens) {
      for (const piece of splitOnPunctuation(wsTok)) {
        for (const id of this.wordPieceTokenize(piece)) {
          if (ids.length - 1 >= maxContentTokens) {
            break outer;
          }
          ids.push(id);
        }
      }
    }
    ids.push(this.sepId);
    return ids;
  }

  encodeBatch(texts: readonly string[], maxSeqLen = 96): WordPieceBatch {
    const n = texts.length;
    const inputIds = new BigInt64Array(n * maxSeqLen);
    const attentionMask = new BigInt64Array(n * maxSeqLen);

    if (this.padId !== 0) {
      inputIds.fill(BigInt(this.padId));
    }

    for (let row = 0; row < n; row++) {
      const ids = this.encodeIds(texts[row]!, maxSeqLen);
      const base = row * maxSeqLen;
      for (let col = 0; col < ids.length; col++) {
        inputIds[base + col] = BigInt(ids[col]!);
        attentionMask[base + col] = 1n;
      }
    }

    return { inputIds, attentionMask };
  }
}
