# Phase 1 — Prompt Injection & Malicious Instruction Detection

## Dataset

- **train_samples**: `1347`
- **val_samples**: `354`
- **test_samples**: `699`
- **classes**: `['benign_instruction', 'malicious_instruction']`
- **split_strategy**: `GroupShuffleSplit (zero template/group overlap across splits)`

## Model Comparison (Held-Out Test Set)

| Model | Accuracy | Macro F1 | ROC-AUC | Train Time (s) | Per-Sample Latency (ms) |
|---|---:|---:|---:|---:|---:|
| model1_tfidf_calibrated_linear | 1.0000 | 1.0000 | 1.0000 | 0.46 | 0.1505 |
| model2_lightgbm_gbdt | 1.0000 | 1.0000 | 1.0000 | 0.70 | 0.0762 |
| model3_pytorch_transformer | 0.9428 | 0.9356 | 1.0000 | 78.00 | 0.8975 |
