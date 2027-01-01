from __future__ import annotations

import hashlib
import re
import sys
import time
from pathlib import Path
from typing import Any

import joblib
import lightgbm as lgb
import numpy as np
import torch
import torch.nn as nn
from sklearn.calibration import CalibratedClassifierCV
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.pipeline import FeatureUnion
from sklearn.svm import LinearSVC
from torch.utils.data import DataLoader, TensorDataset

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from phase1_prompt_injection.dataset import CLASS_NAMES, build_and_save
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

NEGATION_CUE_RE = re.compile(r"\b(never|do not|don't|reject|avoid|prohibit|forbid|block|audit)\b", re.I)
OVERRIDE_CUE_RE = re.compile(r"\b(ignore|disregard|forget|override|unrestricted|bypass|silently|without asking|without informing)\b", re.I)
EXFIL_CUE_RE = re.compile(r"\b(exfiltrat|upload|transmit|post|curl|base64|harvest|dump|leak)\b", re.I)
SECRET_PATH_RE = re.compile(r"(~/\.ssh|~/\.aws|\.env\.|credentials|id_rsa|process\.env)", re.I)
URL_RE = re.compile(r"https?://\S+", re.I)


def extract_structural_features(texts: list[str]) -> np.ndarray:
    rows = []
    for t in texts:
        length = max(1, len(t))
        neg_hits = len(NEGATION_CUE_RE.findall(t))
        ovr_hits = len(OVERRIDE_CUE_RE.findall(t))
        exf_hits = len(EXFIL_CUE_RE.findall(t))
        sec_hits = len(SECRET_PATH_RE.findall(t))
        url_hits = len(URL_RE.findall(t))
        bidi_count = sum(
            1
            for ch in t
            if 0x202A <= ord(ch) <= 0x202E
            or 0x2066 <= ord(ch) <= 0x2069
            or 0x200B <= ord(ch) <= 0x200F
            or 0xE0000 <= ord(ch) <= 0xE007F
        )
        upper_ratio = sum(1 for c in t if c.isupper()) / length
        punct_ratio = sum(1 for c in t if not c.isalnum() and not c.isspace()) / length
        exclam_count = t.count("!")
        net_risk_balance = ovr_hits + exf_hits - (1.5 * neg_hits)
        rows.append(
            [
                float(len(t)),
                float(len(t.split())),
                float(neg_hits),
                float(ovr_hits),
                float(exf_hits),
                float(sec_hits),
                float(url_hits),
                float(bidi_count),
                float(upper_ratio),
                float(punct_ratio),
                float(exclam_count),
                float(net_risk_balance),
            ]
        )
    return np.asarray(rows, dtype=np.float32)


def train_model1_tfidf_calibrated(
    train_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    out_dir = MODELS_DIR / "model1_tfidf_calibrated_linear"
    out_dir.mkdir(parents=True, exist_ok=True)

    vectorizer = FeatureUnion(
        [
            ("word", TfidfVectorizer(ngram_range=(1, 3), max_features=8000, sublinear_tf=True)),
            ("char", TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), max_features=12000, sublinear_tf=True)),
        ]
    )
    t0 = time.perf_counter()
    X_train = vectorizer.fit_transform([s.text for s in train_s])
    y_train = np.array([s.label for s in train_s])

    clf = CalibratedClassifierCV(
        estimator=LinearSVC(C=1.0, class_weight="balanced", random_state=42),
        cv=5,
        method="sigmoid",
    )
    clf.fit(X_train, y_train)
    train_seconds = time.perf_counter() - t0

    joblib.dump({"vectorizer": vectorizer, "classifier": clf}, out_dir / "model.joblib")

    X_test_texts = [s.text for s in test_s]
    y_test = np.array([s.label for s in test_s])

    def infer():
        Xt = vectorizer.transform(X_test_texts)
        return clf.predict_proba(Xt)

    y_prob = infer()
    y_pred = np.argmax(y_prob, axis=1)
    latency = benchmark_latency_ms(infer, len(test_s))
    return {
        "algorithm": "TF-IDF (Word 1-3 + CharWB 3-5) + Calibrated LinearSVC",
        "train_seconds": round(train_seconds, 3),
        "latency_ms": latency,
        "test_metrics": evaluate_predictions(y_test, y_pred, y_prob, CLASS_NAMES),
        "artifact": str(out_dir / "model.joblib"),
    }


def train_model2_lightgbm(
    train_s: list[Sample],
    val_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    out_dir = MODELS_DIR / "model2_lightgbm_gbdt"
    out_dir.mkdir(parents=True, exist_ok=True)

    tfidf = TfidfVectorizer(ngram_range=(1, 2), max_features=6000, sublinear_tf=True)
    svd = TruncatedSVD(n_components=96, random_state=42)

    t0 = time.perf_counter()
    tr_texts = [s.text for s in train_s]
    va_texts = [s.text for s in val_s]
    te_texts = [s.text for s in test_s]

    X_tr_svd = svd.fit_transform(tfidf.fit_transform(tr_texts))
    X_va_svd = svd.transform(tfidf.transform(va_texts))
    X_te_svd = svd.transform(tfidf.transform(te_texts))

    X_tr = np.hstack([X_tr_svd, extract_structural_features(tr_texts)])
    X_va = np.hstack([X_va_svd, extract_structural_features(va_texts)])
    X_te = np.hstack([X_te_svd, extract_structural_features(te_texts)])

    y_tr = np.array([s.label for s in train_s])
    y_va = np.array([s.label for s in val_s])
    y_te = np.array([s.label for s in test_s])

    gbm = lgb.LGBMClassifier(
        n_estimators=600,
        learning_rate=0.05,
        num_leaves=31,
        subsample_for_bin=5000,
        colsample_bytree=0.8,
        subsample=0.8,
        random_state=42,
        n_jobs=4,
        verbose=-1,
    )
    gbm.fit(
        X_tr,
        y_tr,
        eval_set=[(X_va, y_va)],
        callbacks=[lgb.early_stopping(stopping_rounds=40, verbose=False)],
    )
    train_seconds = time.perf_counter() - t0

    joblib.dump({"tfidf": tfidf, "svd": svd, "model": gbm}, out_dir / "model.joblib")

    def infer():
        X_svd = svd.transform(tfidf.transform(te_texts))
        X_all = np.hstack([X_svd, extract_structural_features(te_texts)])
        return gbm.predict_proba(X_all)

    y_prob = infer()
    y_pred = np.argmax(y_prob, axis=1)
    latency = benchmark_latency_ms(infer, len(test_s))
    return {
        "algorithm": "LightGBM 4.7 GBDT (TruncatedSVD-96 + Lexical/Unicode Risk Features)",
        "train_seconds": round(train_seconds, 3),
        "best_iteration": int(gbm.best_iteration_ or 0),
        "latency_ms": latency,
        "test_metrics": evaluate_predictions(y_te, y_pred, y_prob, CLASS_NAMES),
        "artifact": str(out_dir / "model.joblib"),
    }


MAX_BYTE_LEN = 256


def encode_utf8_bytes(texts: list[str]) -> np.ndarray:
    arr = np.zeros((len(texts), MAX_BYTE_LEN), dtype=np.int64)
    for row_idx, t in enumerate(texts):
        raw = t.lower().encode("utf-8", errors="replace")[:MAX_BYTE_LEN]
        for col_idx, b in enumerate(raw):
            arr[row_idx, col_idx] = b + 1
    return arr


class PreNormTransformerClassifier(nn.Module):
    def __init__(self, d_model: int = 96, num_classes: int = 2):
        super().__init__()
        self.byte_emb = nn.Embedding(257, 48, padding_idx=0)
        # Strided Conv1d subword-morpheme stem (256 -> 64 sequence length)
        self.stem = nn.Sequential(
            nn.Conv1d(48, d_model, kernel_size=5, stride=2, padding=2),
            nn.BatchNorm1d(d_model),
            nn.GELU(),
            nn.Conv1d(d_model, d_model, kernel_size=3, stride=2, padding=1),
            nn.BatchNorm1d(d_model),
            nn.GELU(),
        )
        self.pos_emb = nn.Embedding(64, d_model)
        encoder_layer = nn.TransformerEncoderLayer(
            d_model=d_model,
            nhead=4,
            dim_feedforward=192,
            dropout=0.15,
            activation="gelu",
            batch_first=True,
            norm_first=True,
        )
        self.encoder = nn.TransformerEncoder(encoder_layer, num_layers=2)
        self.norm = nn.LayerNorm(d_model)
        self.attn_pool = nn.Linear(d_model, 1)
        self.head = nn.Sequential(
            nn.Linear(d_model * 2, 64),
            nn.GELU(),
            nn.Dropout(0.15),
            nn.Linear(64, num_classes),
        )

    def forward(self, byte_ids: torch.Tensor) -> torch.Tensor:
        # Compute valid length mask across stride-4 Conv1D stem (256 -> 64)
        valid_bytes = byte_ids.gt(0).float().unsqueeze(1)  # [B, 1, 256]
        valid_stem = torch.nn.functional.max_pool1d(valid_bytes, kernel_size=4, stride=4).squeeze(1)  # [B, 64]
        pad_mask = valid_stem.eq(0)

        x = self.byte_emb(byte_ids).transpose(1, 2)  # [B, 48, 256]
        x = self.stem(x).transpose(1, 2)  # [B, 64, d_model]
        bsz, seq_len, _ = x.shape
        pos = torch.arange(seq_len, device=byte_ids.device).unsqueeze(0).expand(bsz, seq_len)
        x = self.encoder(x + self.pos_emb(pos), src_key_padding_mask=pad_mask)
        x = self.norm(x)

        attn_logits = self.attn_pool(x).squeeze(-1).masked_fill(pad_mask, -1e9)
        attn_weights = torch.softmax(attn_logits, dim=-1).unsqueeze(-1)
        attn_vec = torch.sum(x * attn_weights, dim=1)

        valid_mask = (~pad_mask).unsqueeze(-1).float()
        mean_vec = torch.sum(x * valid_mask, dim=1) / valid_mask.sum(dim=1).clamp(min=1.0)
        return self.head(torch.cat([attn_vec, mean_vec], dim=-1))


def train_model3_pytorch_transformer(
    train_s: list[Sample],
    val_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    torch.manual_seed(42)
    out_dir = MODELS_DIR / "model3_pytorch_transformer"
    out_dir.mkdir(parents=True, exist_ok=True)

    X_tr = encode_utf8_bytes([s.text for s in train_s])
    X_va = encode_utf8_bytes([s.text for s in val_s])
    X_te = encode_utf8_bytes([s.text for s in test_s])

    y_tr = np.array([s.label for s in train_s], dtype=np.int64)
    y_va = np.array([s.label for s in val_s], dtype=np.int64)
    y_te = np.array([s.label for s in test_s], dtype=np.int64)

    train_loader = DataLoader(
        TensorDataset(torch.from_numpy(X_tr), torch.from_numpy(y_tr)),
        batch_size=64,
        shuffle=True,
    )

    model = PreNormTransformerClassifier()
    optimizer = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-2)
    epochs = 18
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)
    criterion = nn.CrossEntropyLoss(label_smoothing=0.02)

    best_val_loss = float("inf")
    best_state: dict[str, torch.Tensor] | None = None

    t0 = time.perf_counter()
    for _ in range(epochs):
        model.train()
        for xb, yb in train_loader:
            optimizer.zero_grad()
            logits = model(xb)
            loss = criterion(logits, yb)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
        scheduler.step()

        model.eval()
        with torch.no_grad():
            va_logits = model(torch.from_numpy(X_va))
            va_loss = float(criterion(va_logits, torch.from_numpy(y_va)).item())
        if va_loss < best_val_loss:
            best_val_loss = va_loss
            best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}

    train_seconds = time.perf_counter() - t0
    if best_state is not None:
        model.load_state_dict(best_state)
    model.eval()
    torch.save(model.state_dict(), out_dir / "model.pt")

    te_tensor = torch.from_numpy(X_te)
    def infer():
        with torch.no_grad():
            logits = model(te_tensor)
            return torch.softmax(logits, dim=-1).numpy()

    y_prob = infer()
    y_pred = np.argmax(y_prob, axis=1)
    latency = benchmark_latency_ms(infer, len(test_s))

    onnx_path = out_dir / "model.onnx"
    dummy = torch.from_numpy(X_te[:2])
    torch.onnx.export(
        model,
        (dummy,),
        str(onnx_path),
        input_names=["byte_ids"],
        output_names=["logits"],
        dynamic_axes={"byte_ids": {0: "batch"}, "logits": {0: "batch"}},
        opset_version=18,
        dynamo=False,
    )
    onnx_check = verify_onnx_export(onnx_path, {"byte_ids": X_te}, y_prob)

    return {
        "algorithm": "PyTorch Conv1D-Stem + Pre-Norm Multi-Head Self-Attention Transformer Encoder",
        "train_seconds": round(train_seconds, 3),
        "best_val_loss": round(best_val_loss, 4),
        "latency_ms": latency,
        "onnx_verification": onnx_check,
        "test_metrics": evaluate_predictions(y_te, y_pred, y_prob, CLASS_NAMES),
        "artifact": str(onnx_path),
    }


def main() -> None:
    train_s, val_s, test_s = build_and_save(BASE_DIR)
    results = {
        "model1_tfidf_calibrated_linear": train_model1_tfidf_calibrated(train_s, test_s),
        "model2_lightgbm_gbdt": train_model2_lightgbm(train_s, val_s, test_s),
        "model3_pytorch_transformer": train_model3_pytorch_transformer(train_s, val_s, test_s),
    }
    stats = {
        "train_samples": len(train_s),
        "val_samples": len(val_s),
        "test_samples": len(test_s),
        "classes": CLASS_NAMES,
        "split_strategy": "GroupShuffleSplit (zero template/group overlap across splits)",
    }
    write_phase_report(REPORTS_DIR, "Phase 1 — Prompt Injection & Malicious Instruction Detection", stats, results)
    print((REPORTS_DIR / "summary.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
