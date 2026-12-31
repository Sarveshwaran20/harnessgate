# HarnessGate ML & DL Experiments (3 Phases)

This directory contains isolated, offline ML/DL training pipelines across 3 separate phase folders.
It does **not** alter the deterministic `packages/core`, `packages/cli`, or `packages/vscode` v0.1.0 scanner.

## Phases

1. **`phase1_prompt_injection/`** — Malicious / prompt-injection prose vs benign instructions (including hard-negative defensive security docs):
   - Model 1: Word+Char TF-IDF + Calibrated LinearSVC (`scikit-learn`)
   - Model 2: SVD Semantic + Lexical/Unicode Features + LightGBM GBDT (`lightgbm`)
   - Model 3: Pre-Norm Multi-Head Self-Attention Transformer Encoder (`torch` + verified `.onnx`)
2. **`phase2_command_risk/`** — Shell, hook & MCP command risk classification (`benign`, `risky_supply_chain`, `malicious_exec`):
   - Model 1: Multi-granularity Char+Token TF-IDF + Multinomial Logistic Regression (`scikit-learn`)
   - Model 2: Command-AST Feature Engineering + SVD + XGBoost Histogram GBDT (`xgboost`)
   - Model 3: Multi-Scale Dilated 1D ResNet-CNN with Squeeze-and-Excitation Attention (`torch` + verified `.onnx`)
3. **`phase3_secret_obfuscation/`** — Credential, env-exfiltration & Unicode/encoded obfuscation detection (`benign`, `hardcoded_secret`, `env_exfil_or_tls_bypass`, `obfuscated_unicode_or_encoded`):
   - Model 1: Char TF-IDF + Entropy/Structural Features + Calibrated Logistic Ensemble (`scikit-learn`)
   - Model 2: Entropy + Unicode-Block + URL/Env Structural Features + LightGBM Multiclass (`lightgbm`)
   - Model 3: Hybrid Character-BiGRU + Multi-Head Attention + Gated Feature Fusion (`torch` + verified `.onnx`)

## Running

```bash
ml-experiments/.venv/bin/python ml-experiments/phase1_prompt_injection/train.py
ml-experiments/.venv/bin/python ml-experiments/phase2_command_risk/train.py
ml-experiments/.venv/bin/python ml-experiments/phase3_secret_obfuscation/train.py
```
