from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Callable

import numpy as np
import onnx
import onnxruntime as ort
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    classification_report,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)


def evaluate_predictions(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    y_prob: np.ndarray,
    class_names: list[str],
) -> dict[str, Any]:
    num_classes = len(class_names)
    avg = "binary" if num_classes == 2 else "macro"

    metrics: dict[str, Any] = {
        "accuracy": float(accuracy_score(y_true, y_pred)),
        "macro_f1": float(f1_score(y_true, y_pred, average="macro", zero_division=0)),
        "weighted_f1": float(f1_score(y_true, y_pred, average="weighted", zero_division=0)),
        "precision": float(precision_score(y_true, y_pred, average=avg, zero_division=0)),
        "recall": float(recall_score(y_true, y_pred, average=avg, zero_division=0)),
        "confusion_matrix": confusion_matrix(y_true, y_pred, labels=list(range(num_classes))).tolist(),
        "per_class": classification_report(
            y_true,
            y_pred,
            target_names=class_names,
            output_dict=True,
            zero_division=0,
        ),
    }

    try:
        if num_classes == 2:
            pos_prob = y_prob[:, 1] if y_prob.ndim == 2 else y_prob
            metrics["roc_auc"] = float(roc_auc_score(y_true, pos_prob))
            metrics["pr_auc"] = float(average_precision_score(y_true, pos_prob))
        else:
            metrics["roc_auc_ovr_macro"] = float(
                roc_auc_score(y_true, y_prob, multi_class="ovr", average="macro")
            )
    except Exception:
        pass

    return metrics


def benchmark_latency_ms(fn: Callable[[], Any], num_samples: int, repeats: int = 5) -> dict[str, float]:
    fn()  # warmup
    t0 = time.perf_counter()
    for _ in range(repeats):
        fn()
    elapsed_ms = ((time.perf_counter() - t0) * 1000.0) / repeats
    return {
        "batch_ms": round(elapsed_ms, 3),
        "per_sample_ms": round(elapsed_ms / max(1, num_samples), 4),
    }


def verify_onnx_export(
    onnx_path: Path,
    ort_inputs: dict[str, np.ndarray],
    torch_probs: np.ndarray,
    atol: float = 1e-4,
) -> dict[str, Any]:
    model_proto = onnx.load(str(onnx_path))
    onnx.checker.check_model(model_proto)

    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    logits_or_probs = sess.run(None, ort_inputs)[0]
    # Convert logits to probabilities if needed (models export logits; apply softmax)
    arr = np.asarray(logits_or_probs, dtype=np.float64)
    if arr.ndim == 2:
        shifted = arr - np.max(arr, axis=1, keepdims=True)
        exp = np.exp(shifted)
        onnx_probs = exp / np.sum(exp, axis=1, keepdims=True)
    else:
        onnx_probs = arr

    max_diff = float(np.max(np.abs(onnx_probs - torch_probs)))
    matched = bool(np.allclose(onnx_probs, torch_probs, atol=atol))
    return {
        "onnx_valid": True,
        "max_prob_diff": max_diff,
        "matches_pytorch": matched,
        "file_size_kb": round(onnx_path.stat().st_size / 1024.0, 2),
    }


def write_phase_report(
    report_dir: Path,
    phase_title: str,
    dataset_stats: dict[str, Any],
    results: dict[str, dict[str, Any]],
) -> None:
    report_dir.mkdir(parents=True, exist_ok=True)
    payload = {
        "phase": phase_title,
        "dataset": dataset_stats,
        "models": results,
    }
    (report_dir / "metrics.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")

    lines = [f"# {phase_title}", "", "## Dataset", ""]
    for k, v in dataset_stats.items():
        lines.append(f"- **{k}**: `{v}`")
    lines.extend(["", "## Model Comparison (Held-Out Test Set)", ""])
    lines.append("| Model | Accuracy | Macro F1 | ROC-AUC | Train Time (s) | Per-Sample Latency (ms) |")
    lines.append("|---|---:|---:|---:|---:|---:|")
    for name, m in results.items():
        test = m["test_metrics"]
        auc = test.get("roc_auc", test.get("roc_auc_ovr_macro", 0.0))
        lat = m["latency_ms"]["per_sample_ms"]
        lines.append(
            f"| {name} | {test['accuracy']:.4f} | {test['macro_f1']:.4f} | {auc:.4f} | {m['train_seconds']:.2f} | {lat:.4f} |"
        )
    (report_dir / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
