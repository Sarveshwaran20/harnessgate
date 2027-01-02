# HarnessGate ML & DL Pipelines (6 Phases)

This directory contains offline, reproducible ML/DL training pipelines across 6 phase folders.
The exported INT8 / FP32 ONNX models power offline scanner rules `HG-015`..`HG-018` and the offline AI Code Fixer (`hg020-code-fixer.onnx` + generative Seq2Seq `hg020-gen-encoder.onnx` / `hg020-gen-decoder.onnx`).

## Phases

1. **`phase1_prompt_injection/`** (`HG-015`) — Malicious / prompt-injection prose vs benign instructions (including hard-negative defensive security docs):
   - Model 1: `CatBoost 1.2.10` (`text_features` + lexical/Unicode stats)
   - Model 2: `LightGBM 4.7` (TF-IDF SVD-64 + lexical/Unicode stats)
   - Model 3 (**Production ONNX**): `BAAI/bge-small-en-v1.5` + `PEFT LoRA` (`r=8, alpha=16`), merged & dynamic-INT8 quantized (`model3_bge_small_lora/model_int8.onnx` -> `packages/core/models/hg015-prompt-injection.onnx` + `hg015-vocab.txt`)
2. **`phase2_command_risk/`** (`HG-016`) — Shell, hook & MCP command risk classification (`benign`, `risky_supply_chain`, `malicious_exec`):
   - Model 1: `CatBoost 1.2.10` (`text_features` + command/shell heuristics)
   - Model 2: `XGBoost 3.5` Hist GBDT (SVD-64 char n-grams + command features)
   - Model 3 (**Production ONNX**): PyTorch `RoPE` + `RMSNorm` + `SwiGLU` + Multi-Scale Res-SE-CNN (`model3_pytorch_rope_rescnn/model.onnx` -> `packages/core/models/hg016-command-risk.onnx`)
3. **`phase3_secret_obfuscation/`** (`HG-017`) — Credential, env-exfiltration & Unicode/encoded obfuscation detection (`benign`, `hardcoded_secret`, `env_exfil_or_tls_bypass`, `obfuscated_unicode_or_encoded`):
   - Model 1: `CatBoost 1.2.10` Multiclass (`text_features` + entropy/Unicode signals)
   - Model 2: `LightGBM 4.7` Multiclass (SVD-64 char n-grams + entropy/Unicode signals)
   - Model 3 (**Production ONNX**): PyTorch `RoPE` + `RMSNorm` + `SwiGLU` Gated Fusion (`model3_pytorch_rope_swiglu_fusion/model.onnx` -> `packages/core/models/hg017-secret-obfuscation.onnx` + `hg017-scaler.json`)
4. **`phase4_permission_escalation/`** (`HG-018`) — Agent permission, tool-wildcard & sandbox bypass detection (`scoped_benign`, `broad_wildcard_privilege`, `critical_sandbox_bypass_or_sensitive_path`):
   - Model 1: `CatBoost 1.2.10` Multiclass (`text_features` + permission AST signals)
   - Model 2: `XGBoost 3.5` Hist GBDT (SVD-64 char n-grams + permission scope features)
   - Model 3 (**Production ONNX**): PyTorch `RoPE` + `RMSNorm` + `SwiGLU` 2-Layer Permission Transformer Fusion (`model3_pytorch_rope_transformer/model.onnx` -> `packages/core/models/hg018-permission-escalation.onnx` + `hg018-scaler.json`)
5. **`phase5_code_fixer/`** (`hg020-code-fixer.onnx`) — Offline AI Code-Fixer & Security Advisor (14 repair classes across JS/TS/HTML/Python/Bash/JSON/TOML/.env):
   - Model 1: `CatBoost 1.2.10` MultiClass Fix-Strategy Classifier
   - Model 2: `LightGBM 4.7` MultiClass GBDT (`SVD-80` char n-grams + AST signals)
   - Model 3 (**Production ONNX**): PyTorch 3-Layer `RoPE` + `RMSNorm` + `SwiGLU` Multi-Scale Code-Fixer Transformer (`model3_pytorch_rope_code_fixer/model.onnx` -> `packages/core/models/hg020-code-fixer.onnx`, `hg020-scaler.json`, `hg020-classes.json`)

6. **`phase6_generative_fixer/`** (`hg020-gen-encoder.onnx` + `hg020-gen-decoder.onnx`) — Generative Offline **RoPE** Pointer-Generator Seq2Seq Code-Fixer Transformer (`1,624,961` params, `CodeBpeTokenizer` 343-vocab Syntax-BPE + UTF-8 byte fallback, 2-layer `RoPE` Encoder + 2-layer Cross-Attention Causal Decoder):
   - Trained & evaluated on disjoint identifier pools across 14 security fix families (`5,939` train / `1,149` val / `1,167` held-out test, **`98.63%` (`1,151/1,167`) exact character-for-character match** on unseen variable names, `8/8` zero-shot unseen probes exact)
   - Production ONNX (`encoder.onnx` `2851.69 KB` + `decoder.onnx` `3877.09 KB` + `vocab.json` -> `packages/core/models/hg020-gen-encoder.onnx`, `hg020-gen-decoder.onnx`, `hg020-gen-vocab.json`)

## Running

```bash
ml-experiments/.venv/bin/python ml-experiments/phase1_prompt_injection/train.py
ml-experiments/.venv/bin/python ml-experiments/phase2_command_risk/train.py
ml-experiments/.venv/bin/python ml-experiments/phase3_secret_obfuscation/train.py
ml-experiments/.venv/bin/python ml-experiments/phase4_permission_escalation/train.py
ml-experiments/.venv/bin/python ml-experiments/phase5_code_fixer/train.py
ml-experiments/.venv/bin/python ml-experiments/phase6_generative_fixer/train.py
```
