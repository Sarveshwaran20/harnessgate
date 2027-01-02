from __future__ import annotations

import json
import math
import os
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
import onnx
import onnxruntime as ort
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, TensorDataset

CPU_COUNT = os.cpu_count() or 8
torch.set_num_threads(CPU_COUNT)

from dataset import Seq2SeqSample, save_splits
from tokenizer import BOS_ID, EOS_ID, PAD_ID, CodeBpeTokenizer

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models" / "model_seq2seq_transformer"
REPORTS_DIR = BASE_DIR / "reports"

MAX_SRC_LEN = 128
MAX_TGT_LEN = 112
D_MODEL = 160
N_HEADS = 4
D_FF = 448
N_LAYERS = 2


def build_rope_cache(max_len: int, head_dim: int, base: float = 10000.0) -> tuple[torch.Tensor, torch.Tensor]:
    half = head_dim // 2
    inv_freq = 1.0 / (base ** (torch.arange(0, half, dtype=torch.float32) / float(half)))
    t = torch.arange(max_len, dtype=torch.float32)
    freqs = torch.outer(t, inv_freq)
    return torch.cos(freqs), torch.sin(freqs)


def apply_rope(x: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor) -> torch.Tensor:
    # x: [B, H, T, head_dim]
    t = x.shape[2]
    half = x.shape[-1] // 2
    c = cos[:t, :].unsqueeze(0).unsqueeze(0)
    s = sin[:t, :].unsqueeze(0).unsqueeze(0)
    x1 = x[..., :half]
    x2 = x[..., half:]
    return torch.cat([x1 * c - x2 * s, x2 * c + x1 * s], dim=-1)


class RMSNorm(nn.Module):
    def __init__(self, dim: int, eps: float = 1e-6):
        super().__init__()
        self.weight = nn.Parameter(torch.ones(dim))
        self.eps = eps

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return x * torch.rsqrt(x.pow(2).mean(dim=-1, keepdim=True) + self.eps) * self.weight


class MultiHeadAttentionPure(nn.Module):
    """Pure tensor multi-head attention (exports cleanly to ONNX opset 18 without C++ fastpath issues)."""

    def __init__(self, dim: int, n_heads: int):
        super().__init__()
        self.dim = dim
        self.n_heads = n_heads
        self.head_dim = dim // n_heads
        self.q_proj = nn.Linear(dim, dim, bias=False)
        self.k_proj = nn.Linear(dim, dim, bias=False)
        self.v_proj = nn.Linear(dim, dim, bias=False)
        self.o_proj = nn.Linear(dim, dim, bias=False)

    def forward(
        self,
        q_in: torch.Tensor,
        k_in: torch.Tensor,
        v_in: torch.Tensor,
        attn_bias: torch.Tensor,
        rope_q: tuple[torch.Tensor, torch.Tensor] | None = None,
        rope_k: tuple[torch.Tensor, torch.Tensor] | None = None,
    ) -> tuple[torch.Tensor, torch.Tensor]:
        b, tq, _ = q_in.shape
        tk = k_in.shape[1]
        q = self.q_proj(q_in).view(b, tq, self.n_heads, self.head_dim).transpose(1, 2)
        k = self.k_proj(k_in).view(b, tk, self.n_heads, self.head_dim).transpose(1, 2)
        v = self.v_proj(v_in).view(b, tk, self.n_heads, self.head_dim).transpose(1, 2)

        if rope_q is not None:
            q = apply_rope(q, rope_q[0], rope_q[1])
        if rope_k is not None:
            k = apply_rope(k, rope_k[0], rope_k[1])

        scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.head_dim)
        scores = scores + attn_bias
        probs = torch.softmax(scores, dim=-1)
        ctx = torch.matmul(probs, v).transpose(1, 2).contiguous().view(b, tq, self.dim)
        return self.o_proj(ctx), probs.mean(dim=1)


class SwiGLU(nn.Module):
    def __init__(self, dim: int, hidden: int):
        super().__init__()
        self.w_gate = nn.Linear(dim, hidden, bias=False)
        self.w_val = nn.Linear(dim, hidden, bias=False)
        self.w_out = nn.Linear(hidden, dim, bias=False)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.w_out(F.silu(self.w_gate(x)) * self.w_val(x))


class EncoderBlock(nn.Module):
    def __init__(self, dim: int, n_heads: int, d_ff: int):
        super().__init__()
        self.norm1 = RMSNorm(dim)
        self.self_attn = MultiHeadAttentionPure(dim, n_heads)
        self.norm2 = RMSNorm(dim)
        self.ffn = SwiGLU(dim, d_ff)

    def forward(self, x: torch.Tensor, src_bias: torch.Tensor, rope: tuple[torch.Tensor, torch.Tensor]) -> torch.Tensor:
        attn_out, _ = self.self_attn(self.norm1(x), self.norm1(x), self.norm1(x), src_bias, rope, rope)
        x = x + attn_out
        return x + self.ffn(self.norm2(x))


class DecoderBlock(nn.Module):
    def __init__(self, dim: int, n_heads: int, d_ff: int):
        super().__init__()
        self.norm1 = RMSNorm(dim)
        self.self_attn = MultiHeadAttentionPure(dim, n_heads)
        self.norm2 = RMSNorm(dim)
        self.cross_attn = MultiHeadAttentionPure(dim, n_heads)
        self.norm3 = RMSNorm(dim)
        self.ffn = SwiGLU(dim, d_ff)

    def forward(
        self,
        x: torch.Tensor,
        memory: torch.Tensor,
        causal_bias: torch.Tensor,
        src_bias: torch.Tensor,
        rope_dec: tuple[torch.Tensor, torch.Tensor],
    ) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        h = self.norm1(x)
        sa_out, _ = self.self_attn(h, h, h, causal_bias, rope_dec, rope_dec)
        x = x + sa_out
        cross_ctx, copy_probs = self.cross_attn(self.norm2(x), memory, memory, src_bias)
        x = x + cross_ctx
        return x + self.ffn(self.norm3(x)), cross_ctx, copy_probs


class Seq2SeqEncoder(nn.Module):
    def __init__(self, vocab_size: int, max_len: int = MAX_SRC_LEN):
        super().__init__()
        self.tok_emb = nn.Embedding(vocab_size, D_MODEL, padding_idx=PAD_ID)
        self.pos_emb = nn.Embedding(max_len, D_MODEL)
        cos_c, sin_c = build_rope_cache(max_len, D_MODEL // N_HEADS)
        self.register_buffer("rope_cos", cos_c, persistent=False)
        self.register_buffer("rope_sin", sin_c, persistent=False)
        self.layers = nn.ModuleList([EncoderBlock(D_MODEL, N_HEADS, D_FF) for _ in range(N_LAYERS)])
        self.norm = RMSNorm(D_MODEL)

    def forward(self, src_ids: torch.Tensor) -> torch.Tensor:
        b, s = src_ids.shape
        pos = torch.arange(s, device=src_ids.device).unsqueeze(0).expand(b, s)
        x = self.tok_emb(src_ids) + self.pos_emb(pos) * 0.25
        pad_mask = src_ids.eq(PAD_ID).view(b, 1, 1, s).float() * -1e9
        rope = (self.rope_cos, self.rope_sin)
        for layer in self.layers:
            x = layer(x, pad_mask, rope)
        return self.norm(x)


class Seq2SeqDecoder(nn.Module):
    def __init__(self, vocab_size: int, max_len: int = MAX_TGT_LEN):
        super().__init__()
        self.vocab_size = vocab_size
        self.tok_emb = nn.Embedding(vocab_size, D_MODEL, padding_idx=PAD_ID)
        self.pos_emb = nn.Embedding(max_len, D_MODEL)
        cos_c, sin_c = build_rope_cache(max_len, D_MODEL // N_HEADS)
        self.register_buffer("rope_cos", cos_c, persistent=False)
        self.register_buffer("rope_sin", sin_c, persistent=False)
        self.layers = nn.ModuleList([DecoderBlock(D_MODEL, N_HEADS, D_FF) for _ in range(N_LAYERS)])
        self.norm = RMSNorm(D_MODEL)
        self.lm_head = nn.Linear(D_MODEL, vocab_size, bias=False)
        self.copy_gate = nn.Linear(D_MODEL * 2, 1)

    def forward(self, tgt_ids: torch.Tensor, src_ids: torch.Tensor, memory: torch.Tensor) -> torch.Tensor:
        b, t = tgt_ids.shape
        s = src_ids.shape[1]
        pos = torch.arange(t, device=tgt_ids.device).unsqueeze(0).expand(b, t)
        x = self.tok_emb(tgt_ids) + self.pos_emb(pos) * 0.25

        causal = torch.triu(torch.ones((t, t), device=tgt_ids.device), diagonal=1).view(1, 1, t, t) * -1e9
        src_bias = src_ids.eq(PAD_ID).view(b, 1, 1, s).float() * -1e9
        last_ctx = x
        last_copy = torch.zeros((b, t, s), device=tgt_ids.device, dtype=memory.dtype)
        rope = (self.rope_cos, self.rope_sin)
        for layer in self.layers:
            x, last_ctx, last_copy = layer(x, memory, causal, src_bias, rope)

        h = self.norm(x)
        p_vocab = torch.softmax(self.lm_head(h), dim=-1)
        p_gen = torch.sigmoid(self.copy_gate(torch.cat([h, last_ctx], dim=-1)))
        src_one_hot = F.one_hot(src_ids, num_classes=self.vocab_size).to(dtype=last_copy.dtype)
        p_copy = torch.bmm(last_copy, src_one_hot)
        p_final = p_gen * p_vocab + (1.0 - p_gen) * p_copy
        return torch.log(torch.clamp(p_final, min=1e-8))


class CodeSeq2Seq(nn.Module):
    def __init__(self, vocab_size: int):
        super().__init__()
        self.encoder = Seq2SeqEncoder(vocab_size)
        self.decoder = Seq2SeqDecoder(vocab_size)
        # Weight tie encoder/decoder token embeddings
        self.decoder.tok_emb.weight = self.encoder.tok_emb.weight

    def forward(self, src_ids: torch.Tensor, tgt_in: torch.Tensor) -> torch.Tensor:
        memory = self.encoder(src_ids)
        return self.decoder(tgt_in, src_ids, memory)


def _pad_batch(samples: list[Seq2SeqSample], tok: CodeBpeTokenizer) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    n = len(samples)
    src_arr = np.full((n, MAX_SRC_LEN), PAD_ID, dtype=np.int64)
    tgt_in = np.full((n, MAX_TGT_LEN - 1), PAD_ID, dtype=np.int64)
    tgt_out = np.full((n, MAX_TGT_LEN - 1), PAD_ID, dtype=np.int64)

    for i, s in enumerate(samples):
        s_ids = tok.encode(s.src, max_len=MAX_SRC_LEN, add_bos_eos=False)
        src_arr[i, : len(s_ids)] = s_ids

        t_ids = tok.encode(s.tgt, max_len=MAX_TGT_LEN, add_bos_eos=True)
        inp = t_ids[:-1]
        lbl = t_ids[1:]
        tgt_in[i, : len(inp)] = inp
        tgt_out[i, : len(lbl)] = lbl

    return src_arr, tgt_in, tgt_out


@torch.no_grad()
def greedy_decode_onnx(
    enc_sess: ort.InferenceSession,
    dec_sess: ort.InferenceSession,
    tok: CodeBpeTokenizer,
    src_texts: list[str],
    max_steps: int = 96,
) -> list[str]:
    results: list[str] = []
    batch_size = 64
    for start in range(0, len(src_texts), batch_size):
        chunk = src_texts[start : start + batch_size]
        b = len(chunk)
        src_arr = np.full((b, MAX_SRC_LEN), PAD_ID, dtype=np.int64)
        for i, txt in enumerate(chunk):
            ids = tok.encode(txt, max_len=MAX_SRC_LEN, add_bos_eos=False)
            src_arr[i, : len(ids)] = ids

        memory = enc_sess.run(["memory"], {"src_ids": src_arr})[0]
        cur = np.full((b, 1), BOS_ID, dtype=np.int64)
        finished = np.zeros(b, dtype=bool)

        for _ in range(max_steps):
            logits = dec_sess.run(["logits"], {"tgt_ids": cur, "src_ids": src_arr, "memory": memory})[0]
            next_tok = np.argmax(logits[:, -1, :], axis=-1)
            cur = np.concatenate([cur, next_tok[:, None]], axis=1)
            finished |= next_tok == EOS_ID
            if np.all(finished):
                break

        for i in range(b):
            results.append(tok.decode(cur[i].tolist()))
    return results


def main() -> None:
    torch.manual_seed(42)
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)

    train_s, val_s, test_s = save_splits(BASE_DIR)
    tok = CodeBpeTokenizer.train([s.src for s in train_s] + [s.tgt for s in train_s], num_merges=84)
    tok.save(MODELS_DIR / "vocab.json")
    print(f"Trained BPE+Byte tokenizer: vocab_size={tok.vocab_size}, merges={len(tok.merges)}", flush=True)

    src_tr, tin_tr, tout_tr = _pad_batch(train_s, tok)
    src_va, tin_va, tout_va = _pad_batch(val_s, tok)

    loader = DataLoader(
        TensorDataset(torch.from_numpy(src_tr), torch.from_numpy(tin_tr), torch.from_numpy(tout_tr)),
        batch_size=64,
        shuffle=True,
    )

    model = CodeSeq2Seq(tok.vocab_size)
    param_count = sum(p.numel() for p in model.parameters())
    print(f"CodeSeq2Seq (Pointer-Generator) parameters: {param_count:,} using {CPU_COUNT} CPU threads", flush=True)

    epochs = 20
    optimizer = torch.optim.AdamW(model.parameters(), lr=3.5e-3, weight_decay=1e-2)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)
    criterion = nn.NLLLoss(ignore_index=PAD_ID)

    best_va_loss = float("inf")
    best_state: dict[str, torch.Tensor] | None = None

    va_src_len = max(1, int((src_va != PAD_ID).sum(axis=1).max()))
    va_tgt_len = max(1, int((tout_va != PAD_ID).sum(axis=1).max()))
    va_src_t = torch.from_numpy(src_va[:, :va_src_len])
    va_tin_t = torch.from_numpy(tin_va[:, :va_tgt_len])
    va_tout_t = torch.from_numpy(tout_va[:, :va_tgt_len])

    t0 = time.perf_counter()
    for ep in range(1, epochs + 1):
        ep_t0 = time.perf_counter()
        model.train()
        tr_loss_sum = 0.0
        for xs, xi, xo in loader:
            s_len = max(1, int(xs.ne(PAD_ID).sum(dim=1).max().item()))
            t_len = max(1, int(xo.ne(PAD_ID).sum(dim=1).max().item()))
            xs_trim = xs[:, :s_len]
            xi_trim = xi[:, :t_len]
            xo_trim = xo[:, :t_len]

            optimizer.zero_grad()
            log_probs = model(xs_trim, xi_trim)
            loss = criterion(log_probs.reshape(-1, tok.vocab_size), xo_trim.reshape(-1))
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            tr_loss_sum += float(loss.item())
        scheduler.step()

        model.eval()
        with torch.no_grad():
            va_log_probs = model(va_src_t, va_tin_t)
            va_loss = float(criterion(va_log_probs.reshape(-1, tok.vocab_size), va_tout_t.reshape(-1)).item())
        if va_loss < best_va_loss:
            best_va_loss = va_loss
            best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}
        print(
            f"Epoch {ep:02d}/{epochs} | train_loss={tr_loss_sum/len(loader):.4f} | val_loss={va_loss:.4f} | {time.perf_counter()-ep_t0:.1f}s",
            flush=True,
        )

    train_seconds = time.perf_counter() - t0
    if best_state is not None:
        model.load_state_dict(best_state)
    model.eval()
    torch.save(model.state_dict(), MODELS_DIR / "model.pt")

    enc_onnx = MODELS_DIR / "encoder.onnx"
    dec_onnx = MODELS_DIR / "decoder.onnx"
    dummy_src = torch.from_numpy(src_va[:2])
    dummy_tgt = torch.from_numpy(tin_va[:2, :8])
    with torch.no_grad():
        dummy_mem = model.encoder(dummy_src)

    torch.onnx.export(
        model.encoder,
        (dummy_src,),
        str(enc_onnx),
        input_names=["src_ids"],
        output_names=["memory"],
        dynamic_axes={"src_ids": {0: "batch", 1: "src_len"}, "memory": {0: "batch", 1: "src_len"}},
        opset_version=18,
        dynamo=False,
    )
    torch.onnx.export(
        model.decoder,
        (dummy_tgt, dummy_src, dummy_mem),
        str(dec_onnx),
        input_names=["tgt_ids", "src_ids", "memory"],
        output_names=["logits"],
        dynamic_axes={
            "tgt_ids": {0: "batch", 1: "tgt_len"},
            "src_ids": {0: "batch", 1: "src_len"},
            "memory": {0: "batch", 1: "src_len"},
            "logits": {0: "batch", 1: "tgt_len"},
        },
        opset_version=18,
        dynamo=False,
    )

    onnx.checker.check_model(str(enc_onnx))
    onnx.checker.check_model(str(dec_onnx))

    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = CPU_COUNT
    enc_sess = ort.InferenceSession(str(enc_onnx), sess_opts, providers=["CPUExecutionProvider"])
    dec_sess = ort.InferenceSession(str(dec_onnx), sess_opts, providers=["CPUExecutionProvider"])

    # Verify ONNX numerical parity + autoregressive generalization on DISJOINT held-out test set
    with torch.no_grad():
        pt_logits = model(torch.from_numpy(src_va[:16]), torch.from_numpy(tin_va[:16])).numpy()
    ort_mem = enc_sess.run(["memory"], {"src_ids": src_va[:16]})[0]
    ort_logits = dec_sess.run(["logits"], {"tgt_ids": tin_va[:16], "src_ids": src_va[:16], "memory": ort_mem})[0]
    max_diff = float(np.max(np.abs(pt_logits - ort_logits)))

    t_inf0 = time.perf_counter()
    preds = greedy_decode_onnx(enc_sess, dec_sess, tok, [s.src for s in test_s])
    inf_ms_per_sample = ((time.perf_counter() - t_inf0) * 1000.0) / max(1, len(test_s))

    exact_matches = sum(1 for p, s in zip(preds, test_s) if p == s.tgt)
    exact_acc = exact_matches / max(1, len(test_s))

    # Also test completely unseen custom variable names directly!
    probe_pairs = [
        (
            "fix:HG-019||if (outputDisplay) outputDisplay.innerHTML = \"\";",
            "if (outputDisplay) outputDisplay.textContent = \"\";",
        ),
        (
            "fix:HG-019||statusDiv.innerHTML = `SYS.HUNGER: <span>${spriteHunger}%</span>`;",
            "statusDiv.textContent = `SYS.HUNGER: ${spriteHunger}%`;",
        ),
        (
            "fix:HG-019||brandNewWidget42.query(`SELECT * FROM orders WHERE email = ${tenantSlug}`);",
            'brandNewWidget42.query("SELECT * FROM orders WHERE email = ?", [tenantSlug]);',
        ),
        (
            'fix:HG-019||panelEl.innerHTML = `SYS.<span class="pill">${orbitScore}ms</span>`;',
            "panelEl.textContent = `SYS.${orbitScore}ms`;",
        ),
        (
            "fix:HG-019||exec(`node ${entryPath}`);",
            'execFile("node", [entryPath]);',
        ),
        (
            'fix:HG-019||res.setHeader("Access-Control-Allow-Origin", "*");',
            'res.setHeader("Access-Control-Allow-Origin", process.env.ALLOWED_ORIGIN);',
        ),
        (
            'fix:HG-010||"apiKey": "sk-ant-FakeSecret9876543210"',
            '"apiKey": "${env:API_KEY}"',
        ),
        (
            "fix:HG-019||const secretKey9 = process.env.PORTAL_SECRET || \"fallback123\";",
            "const secretKey9 = process.env.PORTAL_SECRET;",
        ),
    ]
    probe_preds = greedy_decode_onnx(enc_sess, dec_sess, tok, [p[0] for p in probe_pairs])

    metrics: dict[str, Any] = {
        "algorithm": "PyTorch RoPE Pointer-Generator 2-Layer Encoder + 2-Layer Cross-Attention Causal Seq2Seq Transformer (Syntax-BPE+Byte Vocab)",
        "vocab_size": tok.vocab_size,
        "parameters": param_count,
        "train_samples": len(train_s),
        "val_samples": len(val_s),
        "test_samples": len(test_s),
        "train_seconds": round(train_seconds, 2),
        "best_val_loss": round(best_va_loss, 4),
        "held_out_exact_match": round(exact_acc, 4),
        "held_out_exact_count": f"{exact_matches}/{len(test_s)}",
        "autoregressive_ms_per_sample": round(inf_ms_per_sample, 2),
        "onnx_max_logit_diff": round(max_diff, 7),
        "encoder_size_kb": round(enc_onnx.stat().st_size / 1024.0, 2),
        "decoder_size_kb": round(dec_onnx.stat().st_size / 1024.0, 2),
        "unseen_probes": [
            {"input": inp, "expected": exp, "generated": gen, "exact": gen == exp}
            for (inp, exp), gen in zip(probe_pairs, probe_preds)
        ],
    }

    (REPORTS_DIR / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    summary_lines = [
        "# Phase 6 — Generative Seq2Seq Code-Fixer Transformer",
        "",
        f"- **Architecture**: `{metrics['algorithm']}`",
        f"- **Parameters**: `{param_count:,}` | **Vocab**: `{tok.vocab_size}` (BPE + UTF-8 Byte Fallback)",
        f"- **Splits (disjoint identifier pools)**: train=`{len(train_s)}`, val=`{len(val_s)}`, test=`{len(test_s)}`",
        f"- **Held-out Exact Match Accuracy**: **`{exact_acc:.4f}`** (`{exact_matches}/{len(test_s)}` generated character-for-character cleanly on unseen variable names!)",
        f"- **Autoregressive Latency**: `{inf_ms_per_sample:.2f} ms/sample` (CPU {CPU_COUNT} threads)",
        f"- **ONNX Sizes**: `encoder.onnx` (`{metrics['encoder_size_kb']} KB`), `decoder.onnx` (`{metrics['decoder_size_kb']} KB`), `max_logit_diff={max_diff:.2e}`",
        "",
        "## Unseen Variable Probes (Zero-Shot Generation)",
        "",
    ]
    for p in metrics["unseen_probes"]:
        summary_lines.append(f"- Input: `{p['input']}` -> Generated: `{p['generated']}` (Exact: `{p['exact']}`)")
    (REPORTS_DIR / "summary.md").write_text("\n".join(summary_lines) + "\n", encoding="utf-8")
    print((REPORTS_DIR / "summary.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
