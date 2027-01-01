# Phase 2 — Shell, Hook & MCP Command Risk Classification

## Dataset

- **train_samples**: `1440`
- **val_samples**: `479`
- **test_samples**: `481`
- **classes**: `['benign', 'risky_supply_chain', 'malicious_exec']`
- **split_strategy**: `GroupShuffleSplit (zero template/group overlap across splits)`

## Model Comparison (Held-Out Test Set)

| Model | Accuracy | Macro F1 | ROC-AUC | Train Time (s) | Per-Sample Latency (ms) |
|---|---:|---:|---:|---:|---:|
| model1_char_token_logistic | 0.9958 | 0.9958 | 1.0000 | 2.15 | 0.0923 |
| model2_xgboost_hist | 0.9979 | 0.9979 | 1.0000 | 0.85 | 0.0891 |
| model3_pytorch_multiscale_rescnn | 1.0000 | 1.0000 | 1.0000 | 38.23 | 0.6198 |
