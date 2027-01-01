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
| model1_catboost_text | 1.0000 | 1.0000 | 1.0000 | 16.11 | 0.0026 |
| model2_xgboost_hist | 1.0000 | 1.0000 | 1.0000 | 0.87 | 0.0715 |
| model3_pytorch_rope_transformer | 1.0000 | 1.0000 | 1.0000 | 19.56 | 0.4280 |
