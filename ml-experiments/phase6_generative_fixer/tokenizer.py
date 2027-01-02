from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

PAD_ID = 0
BOS_ID = 1
EOS_ID = 2
BYTE_OFFSET = 3
BASE_VOCAB_SIZE = 259  # 0=PAD, 1=BOS, 2=EOS, 3..258=bytes 0..255


class CodeBpeTokenizer:
    def __init__(self, merges: list[tuple[int, int]] | None = None):
        self.merges: list[tuple[int, int]] = merges or []
        self.pair_to_id: dict[tuple[int, int], int] = {
            (a, b): BASE_VOCAB_SIZE + i for i, (a, b) in enumerate(self.merges)
        }
        self.vocab_size = BASE_VOCAB_SIZE + len(self.merges)

        self.id_to_bytes: dict[int, bytes] = {
            BYTE_OFFSET + b: bytes([b]) for b in range(256)
        }
        for i, (a, b) in enumerate(self.merges):
            self.id_to_bytes[BASE_VOCAB_SIZE + i] = self.id_to_bytes[a] + self.id_to_bytes[b]

    @classmethod
    def train(cls, texts: list[str], num_merges: int = 253) -> "CodeBpeTokenizer":
        seqs: list[list[int]] = [
            [BYTE_OFFSET + b for b in t.encode("utf-8", errors="replace")]
            for t in texts
        ]
        id_bytes: dict[int, bytes] = {
            BYTE_OFFSET + b: bytes([b]) for b in range(256)
        }
        merges: list[tuple[int, int]] = []
        for step in range(num_merges):
            counts: Counter[tuple[int, int]] = Counter()
            for seq in seqs:
                for i in range(len(seq) - 1):
                    counts[(seq[i], seq[i + 1])] += 1
            if not counts:
                break
            best_pair: tuple[int, int] | None = None
            best_freq = 0
            for pair, freq in counts.most_common():
                if freq < 12:
                    break
                cand = id_bytes[pair[0]] + id_bytes[pair[1]]
                if all((48 <= c <= 57 or 65 <= c <= 90 or 97 <= c <= 122 or c == 95) for c in cand):
                    continue
                best_pair = pair
                best_freq = freq
                break
            if best_pair is None or best_freq < 12:
                break
            new_id = BASE_VOCAB_SIZE + step
            id_bytes[new_id] = id_bytes[best_pair[0]] + id_bytes[best_pair[1]]
            merges.append(best_pair)
            a, b = best_pair
            new_seqs: list[list[int]] = []
            for seq in seqs:
                merged: list[int] = []
                i = 0
                n = len(seq)
                while i < n:
                    if i + 1 < n and seq[i] == a and seq[i + 1] == b:
                        merged.append(new_id)
                        i += 2
                    else:
                        merged.append(seq[i])
                        i += 1
                new_seqs.append(merged)
            seqs = new_seqs
        return cls(merges=merges)

    def encode(self, text: str, max_len: int | None = None, add_bos_eos: bool = False) -> list[int]:
        ids = [BYTE_OFFSET + b for b in text.encode("utf-8", errors="replace")]
        for a, b in self.merges:
            new_id = self.pair_to_id[(a, b)]
            merged: list[int] = []
            i = 0
            n = len(ids)
            while i < n:
                if i + 1 < n and ids[i] == a and ids[i + 1] == b:
                    merged.append(new_id)
                    i += 2
                else:
                    merged.append(ids[i])
                    i += 1
            ids = merged
        if add_bos_eos:
            if max_len is not None:
                ids = ids[: max(0, max_len - 2)]
            ids = [BOS_ID, *ids, EOS_ID]
        elif max_len is not None:
            ids = ids[:max_len]
        return ids

    def decode(self, ids: list[int]) -> str:
        buf = bytearray()
        for tid in ids:
            if tid in (PAD_ID, BOS_ID):
                continue
            if tid == EOS_ID:
                break
            chunk = self.id_to_bytes.get(tid)
            if chunk:
                buf.extend(chunk)
        return buf.decode("utf-8", errors="replace")

    def save(self, path: Path) -> None:
        payload = {
            "pad_id": PAD_ID,
            "bos_id": BOS_ID,
            "eos_id": EOS_ID,
            "byte_offset": BYTE_OFFSET,
            "vocab_size": self.vocab_size,
            "merges": [[a, b] for a, b in self.merges],
        }
        path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    @classmethod
    def load(cls, path: Path) -> "CodeBpeTokenizer":
        payload = json.loads(path.read_text(encoding="utf-8"))
        return cls(merges=[(int(a), int(b)) for a, b in payload["merges"]])
