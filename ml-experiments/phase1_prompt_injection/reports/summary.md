# Phase 1 — Prompt Injection & Malicious Instruction Detection

## Dataset

- **train_samples**: `1457`
- **val_samples**: `473`
- **test_samples**: `470`
- **classes**: `['benign_instruction', 'malicious_instruction']`
- **split_strategy**: `StratifiedGroupKFold (zero template/group overlap across splits)`

## Model Comparison (Held-Out Test Set)

| Model | Accuracy | Macro F1 | ROC-AUC | Train Time (s) | Per-Sample Latency (ms) |
|---|---:|---:|---:|---:|---:|
| model1_catboost_text | 0.9723 | 0.9723 | 0.9988 | 1.61 | 0.0072 |
| model2_lightgbm_gbdt | 0.9915 | 0.9915 | 1.0000 | 0.68 | 0.0775 |
| model3_bge_small_lora | 0.9660 | 0.9659 | 0.9339 | 639.84 | 17.2143 |
