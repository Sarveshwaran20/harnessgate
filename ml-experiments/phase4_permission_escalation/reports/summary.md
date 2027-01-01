# Phase 4 — Agent Permission & Tool-Scope Privilege Escalation

## Dataset

- **train_samples**: `1169`
- **val_samples**: `391`
- **test_samples**: `390`
- **classes**: `['scoped_benign', 'broad_wildcard_privilege', 'critical_sandbox_bypass_or_sensitive_path']`
- **split_strategy**: `StratifiedGroupKFold (zero template/group overlap across splits)`

## Model Comparison (Held-Out Test Set)

| Model | Accuracy | Macro F1 | ROC-AUC | Train Time (s) | Per-Sample Latency (ms) |
|---|---:|---:|---:|---:|---:|
| model1_catboost_text | 1.0000 | 1.0000 | 1.0000 | 16.45 | 0.0055 |
| model2_xgboost_hist | 1.0000 | 1.0000 | 1.0000 | 0.82 | 0.0756 |
| model3_pytorch_rope_transformer | 1.0000 | 1.0000 | 1.0000 | 21.09 | 0.4587 |
