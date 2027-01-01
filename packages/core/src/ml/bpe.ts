export const BPE_PAD_ID = 0;
export const BPE_BOS_ID = 1;
export const BPE_EOS_ID = 2;
export const BPE_BYTE_OFFSET = 3;
export const BPE_BASE_VOCAB_SIZE = 259;

export interface CodeBpeVocabJson {
  pad_id: number;
  bos_id: number;
  eos_id: number;
  byte_offset: number;
  vocab_size: number;
  merges: [number, number][];
}

/**
 * TypeScript port of ml-experiments/phase6_generative_fixer/tokenizer.py.
 * Provides lossless UTF-8 byte fallback plus deterministic greedy BPE merges.
 */
export class CodeBpeTokenizer {
  public readonly merges: readonly [number, number][];
  public readonly vocabSize: number;
  private readonly idToBytes: Map<number, Uint8Array>;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder("utf-8", { fatal: false });

  constructor(vocab: CodeBpeVocabJson) {
    this.merges = vocab.merges;
    this.vocabSize = BPE_BASE_VOCAB_SIZE + vocab.merges.length;
    this.idToBytes = new Map<number, Uint8Array>();

    for (let b = 0; b < 256; b++) {
      this.idToBytes.set(BPE_BYTE_OFFSET + b, Uint8Array.of(b));
    }
    for (let i = 0; i < this.merges.length; i++) {
      const [a, b] = this.merges[i]!;
      const left = this.idToBytes.get(a) ?? Uint8Array.of();
      const right = this.idToBytes.get(b) ?? Uint8Array.of();
      const combined = new Uint8Array(left.length + right.length);
      combined.set(left, 0);
      combined.set(right, left.length);
      this.idToBytes.set(BPE_BASE_VOCAB_SIZE + i, combined);
    }
  }

  public encode(text: string, maxLen?: number, addBosEos = false): number[] {
    const raw = this.encoder.encode(text);
    let ids: number[] = new Array<number>(raw.length);
    for (let i = 0; i < raw.length; i++) {
      ids[i] = BPE_BYTE_OFFSET + raw[i]!;
    }

    for (let m = 0; m < this.merges.length; m++) {
      const [a, b] = this.merges[m]!;
      const newId = BPE_BASE_VOCAB_SIZE + m;
      const merged: number[] = [];
      let i = 0;
      const n = ids.length;
      while (i < n) {
        if (i + 1 < n && ids[i] === a && ids[i + 1] === b) {
          merged.push(newId);
          i += 2;
        } else {
          merged.push(ids[i]!);
          i += 1;
        }
      }
      ids = merged;
    }

    if (addBosEos) {
      const capped = maxLen !== undefined ? ids.slice(0, Math.max(0, maxLen - 2)) : ids;
      return [BPE_BOS_ID, ...capped, BPE_EOS_ID];
    }
    return maxLen !== undefined ? ids.slice(0, maxLen) : ids;
  }

  public decode(ids: readonly number[]): string {
    const chunks: Uint8Array[] = [];
    let totalLen = 0;
    for (const tid of ids) {
      if (tid === BPE_PAD_ID || tid === BPE_BOS_ID) {
        continue;
      }
      if (tid === BPE_EOS_ID) {
        break;
      }
      const chunk = this.idToBytes.get(tid);
      if (chunk) {
        chunks.push(chunk);
        totalLen += chunk.length;
      }
    }
    const buf = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
      buf.set(chunk, offset);
      offset += chunk.length;
    }
    return this.decoder.decode(buf);
  }
}
