# Phase 3 — Secret, Exfiltration & Obfuscation Detection

## Dataset

- **train_samples**: `1386`
- **val_samples**: `506`
- **test_samples**: `508`
- **classes**: `['benign', 'hardcoded_secret', 'env_exfil_or_tls_bypass', 'obfuscated_unicode_or_encoded']`
- **split_strategy**: `GroupShuffleSplit (zero template/group overlap across splits)`

## Model Comparison (Held-Out Test Set)

| Model | Accuracy | Macro F1 | ROC-AUC | Train Time (s) | Per-Sample Latency (ms) |
|---|---:|---:|---:|---:|---:|
| model1_calibrated_char_linear | 0.9980 | 0.9981 | 1.0000 | 6.61 | 0.0933 |
| model2_lightgbm_multiclass | 0.9980 | 0.9979 | 1.0000 | 1.46 | 0.0904 |
| model3_pytorch_hybrid_bigru_attn | 1.0000 | 1.0000 | 1.0000 | 14.40 | 0.2584 |
