# Phase 3 — Secret, Exfiltration & Obfuscation Detection

## Dataset

- **train_samples**: `1386`
- **val_samples**: `506`
- **test_samples**: `508`
- **classes**: `['benign', 'hardcoded_secret', 'env_exfil_or_tls_bypass', 'obfuscated_unicode_or_encoded']`
- **split_strategy**: `StratifiedGroupKFold (zero template/group overlap across splits)`

## Model Comparison (Held-Out Test Set)

| Model | Accuracy | Macro F1 | ROC-AUC | Train Time (s) | Per-Sample Latency (ms) |
|---|---:|---:|---:|---:|---:|
| model1_catboost_text | 0.9961 | 0.9958 | 1.0000 | 10.73 | 0.0014 |
| model2_lightgbm_multiclass | 0.9980 | 0.9979 | 1.0000 | 1.44 | 0.1059 |
| model3_pytorch_rope_swiglu_fusion | 1.0000 | 1.0000 | 1.0000 | 11.68 | 0.2651 |
