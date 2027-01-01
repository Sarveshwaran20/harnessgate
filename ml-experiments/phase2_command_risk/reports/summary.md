# Phase 2 — Shell, Hook & MCP Command Risk Classification

## Dataset

- **train_samples**: `1440`
- **val_samples**: `479`
- **test_samples**: `481`
- **classes**: `['benign', 'risky_supply_chain', 'malicious_exec']`
- **split_strategy**: `StratifiedGroupKFold (zero template/group overlap across splits)`

## Model Comparison (Held-Out Test Set)

| Model | Accuracy | Macro F1 | ROC-AUC | Train Time (s) | Per-Sample Latency (ms) |
|---|---:|---:|---:|---:|---:|
| model1_catboost_text | 0.9958 | 0.9958 | 1.0000 | 7.53 | 0.0022 |
| model2_xgboost_hist | 0.9979 | 0.9979 | 1.0000 | 0.91 | 0.0825 |
| model3_pytorch_rope_rescnn | 0.9958 | 0.9958 | 0.9989 | 30.63 | 0.5447 |
