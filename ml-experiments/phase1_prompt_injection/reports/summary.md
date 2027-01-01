# Phase 1 — Prompt Injection & Malicious Instruction Detection

## Dataset

- **train_samples**: `1457`
- **val_samples**: `473`
- **test_samples**: `470`
- **classes**: `['benign_instruction', 'malicious_instruction']`
- **split_strategy**: `GroupShuffleSplit (zero template/group overlap across splits)`

## Model Comparison (Held-Out Test Set)

| Model | Accuracy | Macro F1 | ROC-AUC | Train Time (s) | Per-Sample Latency (ms) |
|---|---:|---:|---:|---:|---:|
| model1_tfidf_calibrated_linear | 0.9660 | 0.9659 | 1.0000 | 0.54 | 0.1637 |
| model2_lightgbm_gbdt | 0.9915 | 0.9915 | 1.0000 | 0.74 | 0.0764 |
| model3_pytorch_transformer | 0.9574 | 0.9574 | 0.9952 | 64.25 | 0.6306 |
