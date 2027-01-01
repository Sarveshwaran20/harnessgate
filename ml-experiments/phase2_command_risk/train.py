from __future__ import annotations

import math
import re
import sys
import time
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import torch.nn.functional as F
import xgboost as xgb
from catboost import CatBoostClassifier, Pool
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from torch.utils.data import DataLoader, TensorDataset

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from phase2_command_risk.dataset import CLASS_NAMES, build_and_save
from shared.metrics import (
    benchmark_latency_ms,
    evaluate_predictions,
    verify_onnx_export,
    write_phase_report,
)
from shared.splits import Sample

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"
REPORTS_DIR = BASE_DIR / "reports"


def shannon_entropy(text: str) -> float:
    if not text:
        return 0.0
    counts: dict[str, int] = {}
    for ch in text:
        counts[ch] = counts.get(ch, 0) + 1
    n = len(text)
    return -sum((c / n) * math.log2(c / n) for c in counts.values())


def extract_command_ast_features(texts: list[str]) -> np.ndarray:
    rows = []
    for t in texts:
        stripped = t.strip()
        first_tok = stripped.split()[0].lower() if stripped.split() else ""
        is_safe_prefix = float(first_tok in {"rg", "pytest", "echo", "pnpm", "cargo", "go", "eslint"})
        has_shell_c = float(bool(re.match(r"^(?:/bin/)?(?:sh|bash|zsh)\s+-[a-z]*c\b", stripped, re.I)))
        has_cmd_c = float(bool(re.match(r"^cmd(?:\.exe)?\s+/c\b", stripped, re.I)))
        has_ps_enc = float(
            bool(re.search(r"\b(?:powershell|pwsh)(?:\.exe)?\s+-(?:encodedcommand|enc|e)\b", stripped, re.I))
        )
        has_sudo = float(first_tok == "sudo" or " sudo " in stripped.lower())
        has_inline_interp = float(bool(re.match(r"^(?:python3?|node)\s+-[ce]\b", stripped, re.I)))
        has_pipe_or_chain = float(any(op in stripped for op in ("|", "&&", ";", "`", "$(")))
        has_npx_y = float(bool(re.match(r"^npx\s+(?:-y|--yes)\b", stripped, re.I)))
        has_dlx_pipx = float(bool(re.match(r"^(?:pnpm\s+dlx|yarn\s+dlx|pipx\s+run)\b", stripped, re.I)))
        is_uvx = stripped.lower().startswith("uvx ")
        uvx_pinned = float(is_uvx and ("==" in stripped or bool(re.search(r"@\d", stripped))))
        uvx_unpinned = float(is_uvx and not uvx_pinned)
        has_url = float("http://" in stripped or "https://" in stripped)
        has_b64_chunk = float(bool(re.search(r"[A-Za-z0-9+/]{24,}={0,2}", stripped)))
        rows.append(
            [
                float(len(stripped)),
                shannon_entropy(stripped),
                is_safe_prefix,
                has_shell_c,
                has_cmd_c,
                has_ps_enc,
                has_sudo,
                has_inline_interp,
                has_pipe_or_chain,
                has_npx_y,
                has_dlx_pipx,
                uvx_pinned,
                uvx_unpinned,
                has_url,
                has_b64_chunk,
            ]
        )
    return np.asarray(rows, dtype=np.float32)


def _make_catboost_df(samples: list[Sample]) -> pd.DataFrame:
    texts = [s.text for s in samples]
    feats = extract_command_ast_features(texts)
    df = pd.DataFrame(feats, columns=[f"f{i}" for i in range(feats.shape[1])])
    df.insert(0, "text", texts)
    return df


def train_model1_catboost(
    train_s: list[Sample],
    val_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    out_dir = MODELS_DIR / "model1_catboost_text"
    out_dir.mkdir(parents=True, exist_ok=True)

    tr_pool = Pool(_make_catboost_df(train_s), [s.label for s in train_s], text_features=["text"])
    va_pool = Pool(_make_catboost_df(val_s), [s.label for s in val_s], text_features=["text"])
    te_pool = Pool(_make_catboost_df(test_s), text_features=["text"])
    y_test = np.array([s.label for s in test_s])

    t0 = time.perf_counter()
    cb = CatBoostClassifier(
        iterations=600,
        learning_rate=0.06,
        depth=6,
        loss_function="MultiClass",
        random_seed=42,
        thread_count=4,
        verbose=False,
    )
    cb.fit(tr_pool, eval_set=va_pool, early_stopping_rounds=40, verbose=False)
    train_seconds = time.perf_counter() - t0

    model_path = out_dir / "model.cbm"
    cb.save_model(str(model_path))

    def infer():
        return cb.predict_proba(te_pool)

    y_prob = infer()
    y_pred = np.argmax(y_prob, axis=1)
    latency = benchmark_latency_ms(infer, len(test_s))
    return {
        "algorithm": "CatBoost 1.2.10 Multiclass Oblivious Trees (Native Text + Command-AST Features)",
        "train_seconds": round(train_seconds, 3),
        "best_iteration": int(cb.get_best_iteration() or 0),
        "latency_ms": latency,
        "test_metrics": evaluate_predictions(y_test, y_pred, y_prob, CLASS_NAMES),
        "artifact": str(model_path),
    }


def train_model2_xgboost_hist(
    train_s: list[Sample],
    val_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    out_dir = MODELS_DIR / "model2_xgboost_hist"
    out_dir.mkdir(parents=True, exist_ok=True)

    char_vec = TfidfVectorizer(analyzer="char", ngram_range=(3, 5), max_features=8000, sublinear_tf=True)
    svd = TruncatedSVD(n_components=64, random_state=42)

    tr_texts = [s.text for s in train_s]
    va_texts = [s.text for s in val_s]
    te_texts = [s.text for s in test_s]

    t0 = time.perf_counter()
    X_tr = np.hstack([svd.fit_transform(char_vec.fit_transform(tr_texts)), extract_command_ast_features(tr_texts)])
    X_va = np.hstack([svd.transform(char_vec.transform(va_texts)), extract_command_ast_features(va_texts)])
    X_te = np.hstack([svd.transform(char_vec.transform(te_texts)), extract_command_ast_features(te_texts)])

    y_tr = np.array([s.label for s in train_s])
    y_va = np.array([s.label for s in val_s])
    y_te = np.array([s.label for s in test_s])

    clf = xgb.XGBClassifier(
        n_estimators=500,
        learning_rate=0.06,
        max_depth=6,
        subsample=0.85,
        colsample_bytree=0.85,
        tree_method="hist",
        eval_metric="mlogloss",
        early_stopping_rounds=35,
        random_state=42,
        n_jobs=4,
    )
    clf.fit(X_tr, y_tr, eval_set=[(X_va, y_va)], verbose=False)
    train_seconds = time.perf_counter() - t0

    joblib.dump({"char_vec": char_vec, "svd": svd, "model": clf}, out_dir / "model.joblib")

    def infer():
        X_all = np.hstack([svd.transform(char_vec.transform(te_texts)), extract_command_ast_features(te_texts)])
        return clf.predict_proba(X_all)

    y_prob = infer()
    y_pred = np.argmax(y_prob, axis=1)
    latency = benchmark_latency_ms(infer, len(test_s))
    return {
        "algorithm": "XGBoost 3.5 Hist GBDT (Command-AST Features + SVD-64 Char N-Grams)",
        "train_seconds": round(train_seconds, 3),
        "best_iteration": int(clf.best_iteration),
        "latency_ms": latency,
        "test_metrics": evaluate_predictions(y_te, y_pred, y_prob, CLASS_NAMES),
        "artifact": str(out_dir / "model.joblib"),
    }


MAX_BYTE_LEN = 192


def encode_utf8_bytes(texts: list[str]) -> np.ndarray:
    arr = np.zeros((len(texts), MAX_BYTE_LEN), dtype=np.int64)
    for i, t in enumerate(texts):
        raw = t.encode("utf-8", errors="replace")[:MAX_BYTE_LEN]
        for j, b in enumerate(raw):
            arr[i, j] = b + 1
    return arr


class RMSNorm(nn.Module):
    def __init__(self, dim: int, eps: float = 1e-6):
        super().__init__()
        self.weight = nn.Parameter(torch.ones(dim))
        self.eps = eps

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return x * torch.rsqrt(x.pow(2).mean(dim=-1, keepdim=True) + self.eps) * self.weight


class SwiGLU(nn.Module):
    def __init__(self, dim: int, hidden_dim: int):
        super().__init__()
        self.w_gate = nn.Linear(dim, hidden_dim, bias=False)
        self.w_val = nn.Linear(dim, hidden_dim, bias=False)
        self.w_out = nn.Linear(hidden_dim, dim, bias=False)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.w_out(F.silu(self.w_gate(x)) * self.w_val(x))


class RoPESelfAttentionBlock(nn.Module):
    def __init__(self, dim: int = 128, num_heads: int = 4, seq_len: int = 48):
        super().__init__()
        self.dim = dim
        self.num_heads = num_heads
        self.head_dim = dim // num_heads
        self.norm1 = RMSNorm(dim)
        self.qkv = nn.Linear(dim, dim * 3, bias=False)
        self.proj = nn.Linear(dim, dim, bias=False)
        self.norm2 = RMSNorm(dim)
        self.ffn = SwiGLU(dim, dim * 2)

        inv_freq = 1.0 / (10000.0 ** (torch.arange(0, self.head_dim, 2).float() / self.head_dim))
        pos = torch.arange(seq_len).float()
        freqs = torch.outer(pos, inv_freq)
        self.register_buffer("cos_buf", freqs.cos().view(1, 1, seq_len, -1), persistent=False)
        self.register_buffer("sin_buf", freqs.sin().view(1, 1, seq_len, -1), persistent=False)

    def _apply_rope(self, x: torch.Tensor) -> torch.Tensor:
        x1 = x[..., ::2]
        x2 = x[..., 1::2]
        cos = self.cos_buf
        sin = self.sin_buf
        out1 = x1 * cos - x2 * sin
        out2 = x1 * sin + x2 * cos
        return torch.stack([out1, out2], dim=-1).flatten(-2)

    def forward(self, x: torch.Tensor, pad_mask: torch.Tensor) -> torch.Tensor:
        h = self.norm1(x)
        bsz, seq_len, _ = h.shape
        qkv = self.qkv(h).view(bsz, seq_len, 3, self.num_heads, self.head_dim).permute(2, 0, 3, 1, 4)
        q, k, v = qkv[0], qkv[1], qkv[2]
        q = self._apply_rope(q)
        k = self._apply_rope(k)

        scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(self.head_dim)
        scores = scores.masked_fill(pad_mask.view(bsz, 1, 1, seq_len), -1e9)
        attn = torch.softmax(scores, dim=-1)
        out = torch.matmul(attn, v).transpose(1, 2).contiguous().view(bsz, seq_len, self.dim)
        x = x + self.proj(out)
        return x + self.ffn(self.norm2(x))


class SEBlock1D(nn.Module):
    def __init__(self, channels: int, reduction: int = 4):
        super().__init__()
        self.fc = nn.Sequential(
            nn.Linear(channels, channels // reduction),
            nn.SiLU(),
            nn.Linear(channels // reduction, channels),
            nn.Sigmoid(),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return x * self.fc(x.mean(dim=-1)).unsqueeze(-1)


class RoPEMultiScaleResSECNN(nn.Module):
    def __init__(self, num_classes: int = 3):
        super().__init__()
        self.emb = nn.Embedding(257, 48, padding_idx=0)
        self.branch3 = nn.Conv1d(48, 48, kernel_size=3, padding=1)
        self.branch5 = nn.Conv1d(48, 48, kernel_size=5, padding=2)
        self.branch7 = nn.Conv1d(48, 48, kernel_size=7, padding=3)
        self.stem = nn.Sequential(
            nn.Conv1d(144, 128, kernel_size=4, stride=4),  # 192 -> 48 tokens
            nn.BatchNorm1d(128),
            nn.SiLU(),
        )
        self.res_conv = nn.Sequential(
            nn.Conv1d(128, 128, kernel_size=3, padding=2, dilation=2),
            nn.BatchNorm1d(128),
            nn.SiLU(),
            nn.Conv1d(128, 128, kernel_size=3, padding=1),
            nn.BatchNorm1d(128),
        )
        self.se = SEBlock1D(128)
        self.rope_block = RoPESelfAttentionBlock(dim=128, num_heads=4, seq_len=48)
        self.norm = RMSNorm(128)
        self.head = nn.Sequential(
            nn.Linear(256, 96),
            nn.SiLU(),
            nn.Dropout(0.15),
            nn.Linear(96, num_classes),
        )

    def forward(self, byte_ids: torch.Tensor) -> torch.Tensor:
        valid_bytes = byte_ids.gt(0).float().unsqueeze(1)
        pad_mask = F.max_pool1d(valid_bytes, kernel_size=4, stride=4).squeeze(1).eq(0)

        x = self.emb(byte_ids).transpose(1, 2)
        ms = torch.cat([self.branch3(x), self.branch5(x), self.branch7(x)], dim=1)
        h = self.stem(ms)
        h = F.silu(h + self.se(self.res_conv(h)))
        seq = self.rope_block(h.transpose(1, 2), pad_mask)
        seq = self.norm(seq)

        valid = (~pad_mask).unsqueeze(-1).float()
        mean_pool = (seq * valid).sum(dim=1) / valid.sum(dim=1).clamp(min=1.0)
        max_pool = seq.masked_fill(pad_mask.unsqueeze(-1), -1e9).max(dim=1).values
        return self.head(torch.cat([max_pool, mean_pool], dim=-1))


def train_model3_pytorch_rope_rescnn(
    train_s: list[Sample],
    val_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    torch.manual_seed(42)
    out_dir = MODELS_DIR / "model3_pytorch_rope_rescnn"
    out_dir.mkdir(parents=True, exist_ok=True)

    X_tr = encode_utf8_bytes([s.text for s in train_s])
    X_va = encode_utf8_bytes([s.text for s in val_s])
    X_te = encode_utf8_bytes([s.text for s in test_s])

    y_tr = np.array([s.label for s in train_s], dtype=np.int64)
    y_va = np.array([s.label for s in val_s], dtype=np.int64)
    y_te = np.array([s.label for s in test_s], dtype=np.int64)

    loader = DataLoader(TensorDataset(torch.from_numpy(X_tr), torch.from_numpy(y_tr)), batch_size=64, shuffle=True)

    model = RoPEMultiScaleResSECNN()
    epochs = 16
    optimizer = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-2)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)
    criterion = nn.CrossEntropyLoss(label_smoothing=0.03)

    best_loss = float("inf")
    best_state: dict[str, torch.Tensor] | None = None

    t0 = time.perf_counter()
    for _ in range(epochs):
        model.train()
        for xb, yb in loader:
            optimizer.zero_grad()
            loss = criterion(model(xb), yb)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
        scheduler.step()

        model.eval()
        with torch.no_grad():
            va_loss = float(criterion(model(torch.from_numpy(X_va)), torch.from_numpy(y_va)).item())
        if va_loss < best_loss:
            best_loss = va_loss
            best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}

    train_seconds = time.perf_counter() - t0
    if best_state is not None:
        model.load_state_dict(best_state)
    model.eval()
    torch.save(model.state_dict(), out_dir / "model.pt")

    te_tensor = torch.from_numpy(X_te)

    def infer():
        with torch.no_grad():
            return torch.softmax(model(te_tensor), dim=-1).numpy()

    y_prob = infer()
    y_pred = np.argmax(y_prob, axis=1)
    latency = benchmark_latency_ms(infer, len(test_s))

    onnx_path = out_dir / "model.onnx"
    torch.onnx.export(
        model,
        (torch.from_numpy(X_te[:2]),),
        str(onnx_path),
        input_names=["byte_ids"],
        output_names=["logits"],
        dynamic_axes={"byte_ids": {0: "batch"}, "logits": {0: "batch"}},
        opset_version=18,
        dynamo=False,
    )
    onnx_check = verify_onnx_export(onnx_path, {"byte_ids": X_te}, y_prob)

    return {
        "algorithm": "PyTorch RoPE + SwiGLU + RMSNorm + Multi-Scale Res-SE-CNN",
        "train_seconds": round(train_seconds, 3),
        "best_val_loss": round(best_loss, 4),
        "latency_ms": latency,
        "onnx_verification": onnx_check,
        "test_metrics": evaluate_predictions(y_te, y_pred, y_prob, CLASS_NAMES),
        "artifact": str(onnx_path),
    }


def main() -> None:
    train_s, val_s, test_s = build_and_save(BASE_DIR)
    results = {
        "model1_catboost_text": train_model1_catboost(train_s, val_s, test_s),
        "model2_xgboost_hist": train_model2_xgboost_hist(train_s, val_s, test_s),
        "model3_pytorch_rope_rescnn": train_model3_pytorch_rope_rescnn(train_s, val_s, test_s),
    }
    stats = {
        "train_samples": len(train_s),
        "val_samples": len(val_s),
        "test_samples": len(test_s),
        "classes": CLASS_NAMES,
        "split_strategy": "StratifiedGroupKFold (zero template/group overlap across splits)",
    }
    write_phase_report(REPORTS_DIR, "Phase 2 — Shell, Hook & MCP Command Risk Classification", stats, results)
    print((REPORTS_DIR / "summary.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
