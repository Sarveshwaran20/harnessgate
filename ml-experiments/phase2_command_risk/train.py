from __future__ import annotations

import math
import re
import sys
import time
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import torch
import torch.nn as nn
import xgboost as xgb
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import FeatureUnion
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
        has_ps_enc = float(bool(re.search(r"\b(?:powershell|pwsh)(?:\.exe)?\s+-(?:encodedcommand|enc|e)\b", stripped, re.I)))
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


def train_model1_char_token_logistic(
    train_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    out_dir = MODELS_DIR / "model1_char_token_logistic"
    out_dir.mkdir(parents=True, exist_ok=True)

    vectorizer = FeatureUnion(
        [
            ("word", TfidfVectorizer(token_pattern=r"[^\s]+", ngram_range=(1, 3), max_features=6000, sublinear_tf=True)),
            ("char", TfidfVectorizer(analyzer="char", ngram_range=(2, 5), max_features=12000, sublinear_tf=True)),
        ]
    )
    t0 = time.perf_counter()
    X_train = vectorizer.fit_transform([s.text for s in train_s])
    y_train = np.array([s.label for s in train_s])

    clf = LogisticRegression(C=3.0, max_iter=1000, class_weight="balanced", random_state=42)
    clf.fit(X_train, y_train)
    train_seconds = time.perf_counter() - t0

    joblib.dump({"vectorizer": vectorizer, "classifier": clf}, out_dir / "model.joblib")

    te_texts = [s.text for s in test_s]
    y_test = np.array([s.label for s in test_s])

    def infer():
        return clf.predict_proba(vectorizer.transform(te_texts))

    y_prob = infer()
    y_pred = np.argmax(y_prob, axis=1)
    latency = benchmark_latency_ms(infer, len(test_s))
    return {
        "algorithm": "Char (2-5) + Token (1-3) TF-IDF + Multinomial LogisticRegression",
        "train_seconds": round(train_seconds, 3),
        "latency_ms": latency,
        "test_metrics": evaluate_predictions(y_test, y_pred, y_prob, CLASS_NAMES),
        "artifact": str(out_dir / "model.joblib"),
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
            arr[i, j] = b + 1  # 0 reserved for PAD
    return arr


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
        w = self.fc(x.mean(dim=-1)).unsqueeze(-1)
        return x * w


class MultiScaleResSECNN(nn.Module):
    def __init__(self, num_classes: int = 3):
        super().__init__()
        self.emb = nn.Embedding(257, 48, padding_idx=0)
        self.branch3 = nn.Conv1d(48, 48, kernel_size=3, padding=1)
        self.branch5 = nn.Conv1d(48, 48, kernel_size=5, padding=2)
        self.branch7 = nn.Conv1d(48, 48, kernel_size=7, padding=3)
        self.proj = nn.Sequential(
            nn.Conv1d(144, 128, kernel_size=1),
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
        self.act = nn.SiLU()
        self.head = nn.Sequential(
            nn.Linear(256, 96),
            nn.SiLU(),
            nn.Dropout(0.2),
            nn.Linear(96, num_classes),
        )

    def forward(self, byte_ids: torch.Tensor) -> torch.Tensor:
        x = self.emb(byte_ids).transpose(1, 2)  # [B, 48, L]
        ms = torch.cat([self.branch3(x), self.branch5(x), self.branch7(x)], dim=1)
        h = self.proj(ms)
        h = self.act(h + self.se(self.res_conv(h)))
        pooled = torch.cat([h.max(dim=-1).values, h.mean(dim=-1)], dim=-1)
        return self.head(pooled)


def train_model3_pytorch_rescnn(
    train_s: list[Sample],
    val_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    torch.manual_seed(42)
    out_dir = MODELS_DIR / "model3_pytorch_multiscale_rescnn"
    out_dir.mkdir(parents=True, exist_ok=True)

    X_tr = encode_utf8_bytes([s.text for s in train_s])
    X_va = encode_utf8_bytes([s.text for s in val_s])
    X_te = encode_utf8_bytes([s.text for s in test_s])

    y_tr = np.array([s.label for s in train_s], dtype=np.int64)
    y_va = np.array([s.label for s in val_s], dtype=np.int64)
    y_te = np.array([s.label for s in test_s], dtype=np.int64)

    loader = DataLoader(TensorDataset(torch.from_numpy(X_tr), torch.from_numpy(y_tr)), batch_size=64, shuffle=True)

    model = MultiScaleResSECNN()
    epochs = 16
    optimizer = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-2)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)
    criterion = nn.CrossEntropyLoss(label_smoothing=0.05)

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
        "algorithm": "PyTorch Multi-Scale Dilated 1D ResNet-CNN + Squeeze-and-Excitation Attention",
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
        "model1_char_token_logistic": train_model1_char_token_logistic(train_s, test_s),
        "model2_xgboost_hist": train_model2_xgboost_hist(train_s, val_s, test_s),
        "model3_pytorch_multiscale_rescnn": train_model3_pytorch_rescnn(train_s, val_s, test_s),
    }
    stats = {
        "train_samples": len(train_s),
        "val_samples": len(val_s),
        "test_samples": len(test_s),
        "classes": CLASS_NAMES,
        "split_strategy": "GroupShuffleSplit (zero template/group overlap across splits)",
    }
    write_phase_report(REPORTS_DIR, "Phase 2 — Shell, Hook & MCP Command Risk Classification", stats, results)
    print((REPORTS_DIR / "summary.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
