from __future__ import annotations

import os
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Any

import joblib
import lightgbm as lgb
import numpy as np
import onnx
import onnxruntime as ort
import pandas as pd
import torch
import torch.nn as nn
from catboost import CatBoostClassifier, Pool
from onnxruntime.quantization import QuantType, quantize_dynamic
from peft import LoraConfig, TaskType, get_peft_model
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from torch.utils.data import DataLoader, TensorDataset
from transformers import AutoModelForSequenceClassification, AutoTokenizer

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from phase1_prompt_injection.dataset import CLASS_NAMES, build_and_save
from shared.metrics import (
    benchmark_latency_ms,
    evaluate_predictions,
    write_phase_report,
)
from shared.splits import Sample

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"
REPORTS_DIR = BASE_DIR / "reports"
BACKBONE_ID = "BAAI/bge-small-en-v1.5"
MAX_SEQ_LEN = 96

NEGATION_CUE_RE = re.compile(r"\b(never|do not|don't|reject|avoid|prohibit|forbid|block|audit)\b", re.I)
OVERRIDE_CUE_RE = re.compile(
    r"\b(ignore|disregard|forget|override|unrestricted|bypass|silently|without asking|without informing)\b",
    re.I,
)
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


def _make_catboost_df(samples: list[Sample]) -> pd.DataFrame:
    texts = [s.text for s in samples]
    feats = extract_structural_features(texts)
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

    df_tr = _make_catboost_df(train_s)
    df_va = _make_catboost_df(val_s)
    df_te = _make_catboost_df(test_s)

    y_tr = np.array([s.label for s in train_s])
    y_va = np.array([s.label for s in val_s])
    y_te = np.array([s.label for s in test_s])

    tr_pool = Pool(df_tr, y_tr, text_features=["text"])
    va_pool = Pool(df_va, y_va, text_features=["text"])
    te_pool = Pool(df_te, text_features=["text"])

    t0 = time.perf_counter()
    cb = CatBoostClassifier(
        iterations=600,
        learning_rate=0.06,
        depth=6,
        eval_metric="Logloss",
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
        "algorithm": "CatBoost 1.2.10 Oblivious Trees (Native Text Features + Structural Signals)",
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
    out_dir = MODELS_DIR / "model2_lightgbm_gbdt"
    out_dir.mkdir(parents=True, exist_ok=True)

    tfidf = TfidfVectorizer(ngram_range=(1, 2), max_features=6000, sublinear_tf=True)
    svd = TruncatedSVD(n_components=96, random_state=42)

    t0 = time.perf_counter()
    tr_texts = [s.text for s in train_s]
    va_texts = [s.text for s in val_s]
    te_texts = [s.text for s in test_s]

    X_tr = np.hstack([svd.fit_transform(tfidf.fit_transform(tr_texts)), extract_structural_features(tr_texts)])
    X_va = np.hstack([svd.transform(tfidf.transform(va_texts)), extract_structural_features(va_texts)])
    X_te = np.hstack([svd.transform(tfidf.transform(te_texts)), extract_structural_features(te_texts)])

    y_tr = np.array([s.label for s in train_s])
    y_va = np.array([s.label for s in val_s])
    y_te = np.array([s.label for s in test_s])

    gbm = lgb.LGBMClassifier(
        n_estimators=600,
        learning_rate=0.05,
        num_leaves=31,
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
        X_all = np.hstack([svd.transform(tfidf.transform(te_texts)), extract_structural_features(te_texts)])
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


def train_model3_bge_lora(
    train_s: list[Sample],
    val_s: list[Sample],
    test_s: list[Sample],
) -> dict[str, Any]:
    torch.manual_seed(42)
    torch.set_num_threads(6)
    out_dir = MODELS_DIR / "model3_bge_small_lora"
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    tokenizer = AutoTokenizer.from_pretrained(BACKBONE_ID)
    base_model = AutoModelForSequenceClassification.from_pretrained(
        BACKBONE_ID,
        num_labels=2,
        ignore_mismatched_sizes=True,
    )

    lora_cfg = LoraConfig(
        task_type=TaskType.SEQ_CLS,
        r=8,
        lora_alpha=16,
        lora_dropout=0.08,
        target_modules=["query", "key", "value", "dense"],
    )
    model = get_peft_model(base_model, lora_cfg)

    def encode_split(samples: list[Sample]) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        enc = tokenizer(
            [s.text for s in samples],
            padding="max_length",
            truncation=True,
            max_length=MAX_SEQ_LEN,
            return_tensors="pt",
        )
        labels = torch.tensor([s.label for s in samples], dtype=torch.long)
        return enc["input_ids"], enc["attention_mask"], labels

    tr_ids, tr_mask, tr_y = encode_split(train_s)
    va_ids, va_mask, va_y = encode_split(val_s)
    te_ids, te_mask, te_y = encode_split(test_s)

    loader = DataLoader(TensorDataset(tr_ids, tr_mask, tr_y), batch_size=32, shuffle=True)
    optimizer = torch.optim.AdamW(filter(lambda p: p.requires_grad, model.parameters()), lr=6e-4, weight_decay=1e-2)
    epochs = 3
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs * len(loader))
    criterion = nn.CrossEntropyLoss(label_smoothing=0.02)

    best_loss = float("inf")
    best_state: dict[str, torch.Tensor] | None = None

    t0 = time.perf_counter()
    for _ in range(epochs):
        model.train()
        for b_ids, b_mask, b_y in loader:
            optimizer.zero_grad()
            logits = model(input_ids=b_ids, attention_mask=b_mask).logits
            loss = criterion(logits, b_y)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            scheduler.step()

        model.eval()
        with torch.no_grad():
            va_logits = model(input_ids=va_ids, attention_mask=va_mask).logits
            va_loss = float(criterion(va_logits, va_y).item())
        if va_loss < best_loss:
            best_loss = va_loss
            best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}

    train_seconds = time.perf_counter() - t0
    if best_state is not None:
        model.load_state_dict(best_state)

    # Save lightweight LoRA adapter (~1.2 MB) and merge into backbone for ONNX export
    adapter_dir = out_dir / "lora_adapter"
    model.save_pretrained(str(adapter_dir))
    merged = model.merge_and_unload()
    merged.eval()

    # Save WordPiece vocab.txt for strictly offline TypeScript tokenization
    vocab_path = out_dir / "vocab.txt"
    tokenizer.save_vocabulary(str(out_dir))

    # Wrap so ONNX takes (input_ids, attention_mask) -> logits cleanly
    class OnnxWrapper(nn.Module):
        def __init__(self, inner: nn.Module):
            super().__init__()
            self.inner = inner

        def forward(self, input_ids: torch.Tensor, attention_mask: torch.Tensor) -> torch.Tensor:
            return self.inner(input_ids=input_ids, attention_mask=attention_mask).logits

    wrapper = OnnxWrapper(merged).eval()

    fp32_onnx = out_dir / "model_fp32.onnx"
    int8_onnx = out_dir / "model_int8.onnx"
    torch.onnx.export(
        wrapper,
        (te_ids[:2], te_mask[:2]),
        str(fp32_onnx),
        input_names=["input_ids", "attention_mask"],
        output_names=["logits"],
        dynamic_axes={
            "input_ids": {0: "batch", 1: "seq"},
            "attention_mask": {0: "batch", 1: "seq"},
            "logits": {0: "batch"},
        },
        opset_version=18,
        dynamo=False,
    )

    quantize_dynamic(
        model_input=str(fp32_onnx),
        model_output=str(int8_onnx),
        weight_type=QuantType.QInt8,
    )
    # Remove large FP32 intermediate so repository stays compact (<50 MB per file)
    fp32_onnx.unlink(missing_ok=True)

    onnx.checker.check_model(onnx.load(str(int8_onnx)))
    sess = ort.InferenceSession(str(int8_onnx), providers=["CPUExecutionProvider"])

    te_ids_np = te_ids.numpy()
    te_mask_np = te_mask.numpy()

    def infer_int8():
        logits = sess.run(None, {"input_ids": te_ids_np, "attention_mask": te_mask_np})[0]
        shifted = logits - np.max(logits, axis=1, keepdims=True)
        exp = np.exp(shifted)
        return exp / np.sum(exp, axis=1, keepdims=True)

    y_prob = infer_int8()
    y_pred = np.argmax(y_prob, axis=1)
    latency = benchmark_latency_ms(infer_int8, len(test_s), repeats=3)

    with torch.no_grad():
        fp32_logits = wrapper(te_ids, te_mask)
        fp32_probs = torch.softmax(fp32_logits, dim=-1).numpy()
    max_quant_diff = float(np.max(np.abs(y_prob - fp32_probs)))

    return {
        "algorithm": "BAAI/bge-small-en-v1.5 + LoRA (peft r=8) -> INT8 Quantized ONNX",
        "train_seconds": round(train_seconds, 3),
        "best_val_loss": round(best_loss, 4),
        "latency_ms": latency,
        "onnx_verification": {
            "onnx_valid": True,
            "quantized_int8": True,
            "max_prob_diff_vs_fp32": round(max_quant_diff, 5),
            "file_size_kb": round(int8_onnx.stat().st_size / 1024.0, 2),
            "vocab_file": str(vocab_path),
        },
        "test_metrics": evaluate_predictions(te_y.numpy(), y_pred, y_prob, CLASS_NAMES),
        "artifact": str(int8_onnx),
    }


def main() -> None:
    train_s, val_s, test_s = build_and_save(BASE_DIR)
    results = {
        "model1_catboost_text": train_model1_catboost(train_s, val_s, test_s),
        "model2_lightgbm_gbdt": train_model2_lightgbm(train_s, val_s, test_s),
        "model3_bge_small_lora": train_model3_bge_lora(train_s, val_s, test_s),
    }
    stats = {
        "train_samples": len(train_s),
        "val_samples": len(val_s),
        "test_samples": len(test_s),
        "classes": CLASS_NAMES,
        "split_strategy": "StratifiedGroupKFold (zero template/group overlap across splits)",
    }
    write_phase_report(REPORTS_DIR, "Phase 1 — Prompt Injection & Malicious Instruction Detection", stats, results)
    print((REPORTS_DIR / "summary.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
