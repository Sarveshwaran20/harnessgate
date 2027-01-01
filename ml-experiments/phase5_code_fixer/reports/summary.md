# Phase 5 — Offline AI Code-Fixer & Security Advisor Model

## Dataset

- **train_samples**: `2530`
- **val_samples**: `837`
- **test_samples**: `833`
- **classes**: `['manual_review', 'fix_innerhtml_to_textcontent', 'fix_eval_to_safe_parse', 'fix_shell_exec_to_array', 'fix_unsafe_deserialization', 'fix_restore_tls', 'fix_sql_to_parameterized', 'fix_secret_to_env_lookup', 'fix_db_uri_to_env', 'fix_cors_to_allowlist', 'fix_strip_unicode', 'fix_harden_mcp', 'fix_harden_sandbox', 'fix_protect_dotenv']`
- **cpu_threads**: `8`
- **split_strategy**: `StratifiedGroupKFold (zero template/group overlap across splits)`

## Model Comparison (Held-Out Test Set)

| Model | Accuracy | Macro F1 | ROC-AUC | Train Time (s) | Per-Sample Latency (ms) |
|---|---:|---:|---:|---:|---:|
| model1_catboost_fixer | 0.9988 | 0.9990 | 1.0000 | 95.64 | 0.0027 |
| model2_lightgbm_fixer | 1.0000 | 1.0000 | 1.0000 | 4.00 | 0.1138 |
| model3_pytorch_rope_code_fixer | 1.0000 | 1.0000 | 1.0000 | 194.28 | 1.1194 |
