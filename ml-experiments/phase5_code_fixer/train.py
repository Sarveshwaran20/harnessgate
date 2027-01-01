from __future__ import annotations

import json
import math
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import torch.nn.functional as F
from catboost import CatBoostClassifier, Pool
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.preprocessing import StandardScaler
from torch.utils.data import DataLoader, TensorDataset

# Utilize all available CPU cores for training
CPU_COUNT = os.cpu_count() or 8
torch.set_num_threads(CPU_COUNT)

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from shared.metrics import benchmark_latency_ms, evaluate_predictions, verify_onnx_export, write_phase_report
from shared.splits import Sample

from dataset import CLASS_NAMES, build_and_save

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"
REPORTS_DIR = BASE_DIR / "reports"

MAX_BYTE_LEN = 224
NUM_NUMERIC_FEATS = 16

INNER_HTML_RE = re.compile(r"\.(?:innerHTML)\b", re.I)
EVAL_FN_RE = re.compile(r"\b(?:eval|exec)\s*\(|new\s+Function\s*\(")
SHELL_EXEC_RE = re.compile(
    r"\b(?:os\.system|execSync|exec\s*\(|subprocess\.(?:run|Popen)|shell\s*[:=]\s*[Tt]rue|sh\s+-c|bash\s+-c|curl\s+-fsSL)",
    re.I,
)
DESER_RE = re.compile(r"\b(?:yaml\.load|pickle\.loads?)\b")
TLS_BAD_RE = re.compile(
    r"(?:rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*[:=]\s*[\"']?0\b|\bverify\s*=\s*False\b)"
)
SQL_INTERP_RE = re.compile(r"(?:SELECT|INSERT|UPDATE|DELETE)\b.*(?:\$\{|\{)", re.I)
SECRET_BAD_RE = re.compile(
    r"(?:\b(?:JWT_SECRET|AUTH_SECRET|SECRET_KEY|API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GITHUB_TOKEN)\b.*(?:sk-proj-|sk-ant-|ghp_|AIza|\|\||\?\?|=[\"']))|(?:sk-proj-|sk-ant-|ghp_|AIza)",
    re.I,
)
DB_URI_RE = re.compile(r"(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^/\s:]+:[^/\s@]+@", re.I)
CORS_STAR_RE = re.compile(r"(?:origin\s*:\s*[\"']\*[\"']|allow_origins\s*=\s*\[\s*[\"']\*[\"']|Access-Control-Allow-Origin.*\*)", re.I)
UNICODE_BAD_RE = re.compile(r"[\u202A-\u202E\u2066-\u2069\u200B-\u200F\u2060\u00AD\U000E0000-\U000E007F]")
MCP_AUTO_RE = re.compile(r"(?:enableAllProjectMcpServers\s*[\"']?\s*:\s*true|\bnpx\s+-y\b|\buvx\s+)", re.I)
SANDBOX_BAD_RE = re.compile(
    r"(?:danger-full-access|approval_policy\s*=\s*[\"']?never\b|dangerouslySkipPermissions\s*[\"']?\s*:\s*true|bypassPermissions\s*[\"']?\s*:\s*true|Bash\s*\(\s*\*\s*\))",
    re.I,
)
DOTENV_CTX_RE = re.compile(r"\.env(?:\.local)?\b.*(?:gitignore|ignore|missing)", re.I)
SAFE_GUARD_RE = re.compile(
    r"(?:textContent|safe_load|json\.loads|shell=False|execFile|verify=True|NODE_TLS_REJECT_UNAUTHORIZED[\"']?\s*[:=]\s*[\"']?1\b|workspace-write|on-request|\$\{env:)",
    re.I,
)
PY_SYNTAX_RE = re.compile(r"(?:subprocess\.|os\.system|yaml\.|pickle\.|cursor\.|def |allow_origins)")


def extract_numeric_features(texts: list[str]) -> np.ndarray:
    rows: list[list[float]] = []
    for t in texts:
        rows.append(
            [
                float(len(t)),
                float(bool(INNER_HTML_RE.search(t))),
                float(bool(EVAL_FN_RE.search(t))),
                float(bool(SHELL_EXEC_RE.search(t))),
                float(bool(DESER_RE.search(t))),
                float(bool(TLS_BAD_RE.search(t))),
                float(bool(SQL_INTERP_RE.search(t))),
                float(bool(SECRET_BAD_RE.search(t))),
                float(bool(DB_URI_RE.search(t))),
                float(bool(CORS_STAR_RE.search(t))),
                float(bool(UNICODE_BAD_RE.search(t))),
                float(bool(MCP_AUTO_RE.search(t))),
                float(bool(SANDBOX_BAD_RE.search(t))),
                float(bool(DOTENV_CTX_RE.search(t))),
                float(bool(SAFE_GUARD_RE.search(t))),
                float(bool(PY_SYNTAX_RE.search(t))),
            ]
        )
    return np.asarray(rows, dtype=np.float32)


def _make_catboost_df(samples: list[Sample]) -> pd.DataFrame:
    texts = [s.text for s in samples]
    feats = extract_numeric_features(texts)
    df = pd.DataFrame(feats, columns=[f"f{i}" for i in range(feats.shape[1])])
    df.insert(0, "text", texts)
    return df


def train_model1_catboost(
    train_s: list[Sample],
    val_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    out_dir = MODELS_DIR / "model1_catboost_fixer"
    out_dir.mkdir(parents=True, exist_ok=True)

    tr_pool = Pool(_make_catboost_df(train_s), [s.label for s in train_s], text_features=["text"])
    va_pool = Pool(_make_catboost_df(val_s), [s.label for s in val_s], text_features=["text"])
    te_pool = Pool(_make_catboost_df(test_s), text_features=["text"])
    y_te = np.array([s.label for s in test_s])

    t0 = time.perf_counter()
    cb = CatBoostClassifier(
        iterations=700,
        learning_rate=0.06,
        depth=6,
        loss_function="MultiClass",
        random_seed=42,
        thread_count=CPU_COUNT,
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
        "algorithm": "CatBoost 1.2.10 MultiClass Fix-Strategy Classifier",
        "train_seconds": round(train_seconds, 3),
        "best_iteration": int(cb.get_best_iteration() or 0),
        "latency_ms": latency,
        "test_metrics": evaluate_predictions(y_te, y_pred, y_prob, CLASS_NAMES),
        "artifact": str(model_path),
    }


def train_model2_lightgbm(
    train_s: list[Sample],
    val_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    out_dir = MODELS_DIR / "model2_lightgbm_fixer"
    out_dir.mkdir(parents=True, exist_ok=True)

    vec = TfidfVectorizer(analyzer="char", ngram_range=(3, 5), max_features=10000, sublinear_tf=True)
    svd = TruncatedSVD(n_components=80, random_state=42)

    tr_texts = [s.text for s in train_s]
    va_texts = [s.text for s in val_s]
    te_texts = [s.text for s in test_s]

    t0 = time.perf_counter()
    X_tr = np.hstack([svd.fit_transform(vec.fit_transform(tr_texts)), extract_numeric_features(tr_texts)])
    X_va = np.hstack([svd.transform(vec.transform(va_texts)), extract_numeric_features(va_texts)])
    X_te = np.hstack([svd.transform(vec.transform(te_texts)), extract_numeric_features(te_texts)])

    y_tr = np.array([s.label for s in train_s])
    y_va = np.array([s.label for s in val_s])
    y_te = np.array([s.label for s in test_s])

    gbm = lgb.LGBMClassifier(
        objective="multiclass",
        num_class=len(CLASS_NAMES),
        n_estimators=700,
        learning_rate=0.05,
        num_leaves=31,
        colsample_bytree=0.85,
        subsample=0.85,
        random_state=42,
        n_jobs=CPU_COUNT,
        verbose=-1,
    )
    gbm.fit(
        X_tr,
        y_tr,
        eval_set=[(X_va, y_va)],
        callbacks=[lgb.early_stopping(stopping_rounds=40, verbose=False)],
    )
    train_seconds = time.perf_counter() - t0

    joblib.dump({"vec": vec, "svd": svd, "model": gbm}, out_dir / "model.joblib")

    def infer():
        X_all = np.hstack([svd.transform(vec.transform(te_texts)), extract_numeric_features(te_texts)])
        return gbm.predict_proba(X_all)

    y_prob = infer()
    y_pred = np.argmax(y_prob, axis=1)
    latency = benchmark_latency_ms(infer, len(test_s))
    return {
        "algorithm": "LightGBM 4.7 MultiClass GBDT (SVD-80 Char N-Grams + Code AST Signals)",
        "train_seconds": round(train_seconds, 3),
        "best_iteration": int(gbm.best_iteration_ or 0),
        "latency_ms": latency,
        "test_metrics": evaluate_predictions(y_te, y_pred, y_prob, CLASS_NAMES),
        "artifact": str(out_dir / "model.joblib"),
    }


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


class RoPEAttentionBlock(nn.Module):
    def __init__(self, dim: int = 128, num_heads: int = 4, seq_len: int = 56):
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
        out1 = x1 * self.cos_buf - x2 * self.sin_buf
        out2 = x1 * self.sin_buf + x2 * self.cos_buf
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


class RoPECodeFixerNet(nn.Module):
    def __init__(self, num_feats: int = NUM_NUMERIC_FEATS, num_classes: int = len(CLASS_NAMES)):
        super().__init__()
        self.emb = nn.Embedding(257, 64, padding_idx=0)
        self.stem3 = nn.Conv1d(64, 64, kernel_size=3, padding=1)
        self.stem5 = nn.Conv1d(64, 64, kernel_size=5, padding=2)
        self.down = nn.Sequential(
            nn.Conv1d(128, 128, kernel_size=4, stride=4),  # 224 -> 56 tokens
            nn.BatchNorm1d(128),
            nn.SiLU(),
        )
        self.block1 = RoPEAttentionBlock(dim=128, num_heads=4, seq_len=56)
        self.block2 = RoPEAttentionBlock(dim=128, num_heads=4, seq_len=56)
        self.block3 = RoPEAttentionBlock(dim=128, num_heads=4, seq_len=56)
        self.seq_norm = RMSNorm(128)
        self.attn_pool = nn.Linear(128, 1)
        self.feat_proj = nn.Sequential(
            nn.Linear(num_feats, 64),
            nn.SiLU(),
            RMSNorm(64),
        )
        self.fusion = SwiGLU(192, 256)
        self.head = nn.Sequential(
            RMSNorm(192),
            nn.Linear(192, num_classes),
        )

    def forward(self, byte_ids: torch.Tensor, num_feats: torch.Tensor) -> torch.Tensor:
        valid_bytes = byte_ids.gt(0).float().unsqueeze(1)
        pad_mask = F.max_pool1d(valid_bytes, kernel_size=4, stride=4).squeeze(1).eq(0)

        x = self.emb(byte_ids).transpose(1, 2)
        ms = torch.cat([self.stem3(x), self.stem5(x)], dim=1)
        h = self.down(ms).transpose(1, 2)
        h = self.block1(h, pad_mask)
        h = self.block2(h, pad_mask)
        h = self.seq_norm(self.block3(h, pad_mask))

        attn_logits = self.attn_pool(h).squeeze(-1).masked_fill(pad_mask, -1e9)
        attn_weights = torch.softmax(attn_logits, dim=-1).unsqueeze(-1)
        seq_vec = torch.sum(h * attn_weights, dim=1)

        feat_vec = self.feat_proj(num_feats)
        fused = torch.cat([seq_vec, feat_vec], dim=-1)
        fused = fused + self.fusion(fused)
        return self.head(fused)


def train_model3_pytorch_code_fixer(
    train_s: list[Sample],
    val_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    torch.manual_seed(42)
    out_dir = MODELS_DIR / "model3_pytorch_rope_code_fixer"
    out_dir.mkdir(parents=True, exist_ok=True)

    tr_texts = [s.text for s in train_s]
    va_texts = [s.text for s in val_s]
    te_texts = [s.text for s in test_s]

    scaler = StandardScaler()
    F_tr = scaler.fit_transform(extract_numeric_features(tr_texts)).astype(np.float32)
    F_va = scaler.transform(extract_numeric_features(va_texts)).astype(np.float32)
    F_te = scaler.transform(extract_numeric_features(te_texts)).astype(np.float32)

    B_tr = encode_utf8_bytes(tr_texts)
    B_va = encode_utf8_bytes(va_texts)
    B_te = encode_utf8_bytes(te_texts)

    y_tr = np.array([s.label for s in train_s], dtype=np.int64)
    y_va = np.array([s.label for s in val_s], dtype=np.int64)
    y_te = np.array([s.label for s in test_s], dtype=np.int64)

    loader = DataLoader(
        TensorDataset(torch.from_numpy(B_tr), torch.from_numpy(F_tr), torch.from_numpy(y_tr)),
        batch_size=64,
        shuffle=True,
    )

    model = RoPECodeFixerNet()
    epochs = 22
    optimizer = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-2)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)
    criterion = nn.CrossEntropyLoss(label_smoothing=0.02)

    best_loss = float("inf")
    best_state: dict[str, torch.Tensor] | None = None

    t0 = time.perf_counter()
    for _ in range(epochs):
        model.train()
        for xb, xf, yb in loader:
            optimizer.zero_grad()
            loss = criterion(model(xb, xf), yb)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
        scheduler.step()

        model.eval()
        with torch.no_grad():
            va_loss = float(criterion(model(torch.from_numpy(B_va), torch.from_numpy(F_va)), torch.from_numpy(y_va)).item())
        if va_loss < best_loss:
            best_loss = va_loss
            best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}

    train_seconds = time.perf_counter() - t0
    if best_state is not None:
        model.load_state_dict(best_state)
    model.eval()
    torch.save(model.state_dict(), out_dir / "model.pt")
    joblib.dump(scaler, out_dir / "scaler.joblib")
    (out_dir / "scaler.json").write_text(
        json.dumps(
            {
                "mean": [float(x) for x in scaler.mean_],
                "scale": [float(x) for x in scaler.scale_],
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    (out_dir / "classes.json").write_text(json.dumps(CLASS_NAMES, indent=2), encoding="utf-8")

    b_te_t = torch.from_numpy(B_te)
    f_te_t = torch.from_numpy(F_te)

    def infer():
        with torch.no_grad():
            return torch.softmax(model(b_te_t, f_te_t), dim=-1).numpy()

    y_prob = infer()
    y_pred = np.argmax(y_prob, axis=1)
    latency = benchmark_latency_ms(infer, len(test_s))

    onnx_path = out_dir / "model.onnx"
    torch.onnx.export(
        model,
        (torch.from_numpy(B_te[:2]), torch.from_numpy(F_te[:2])),
        str(onnx_path),
        input_names=["byte_ids", "num_feats"],
        output_names=["logits"],
        dynamic_axes={
            "byte_ids": {0: "batch"},
            "num_feats": {0: "batch"},
            "logits": {0: "batch"},
        },
        opset_version=18,
        dynamo=False,
    )
    onnx_check = verify_onnx_export(onnx_path, {"byte_ids": B_te, "num_feats": F_te}, y_prob)

    return {
        "algorithm": "PyTorch 3-Layer RoPE + RMSNorm + SwiGLU Multi-Scale Code-Fixer Transformer",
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
        "model1_catboost_fixer": train_model1_catboost(train_s, val_s, test_s),
        "model2_lightgbm_fixer": train_model2_lightgbm(train_s, val_s, test_s),
        "model3_pytorch_rope_code_fixer": train_model3_pytorch_code_fixer(train_s, val_s, test_s),
    }
    stats = {
        "train_samples": len(train_s),
        "val_samples": len(val_s),
        "test_samples": len(test_s),
        "classes": CLASS_NAMES,
        "cpu_threads": CPU_COUNT,
        "split_strategy": "StratifiedGroupKFold (zero template/group overlap across splits)",
    }
    write_phase_report(REPORTS_DIR, "Phase 5 — Offline AI Code-Fixer & Security Advisor Model", stats, results)
    print((REPORTS_DIR / "summary.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
