# Phase 6 — Generative Seq2Seq Code-Fixer Transformer

- **Architecture**: `PyTorch Pointer-Generator 2-Layer Encoder + 2-Layer Cross-Attention Causal Seq2Seq Transformer (BPE+Byte Vocab)`
- **Parameters**: `1,131,009` | **Vocab**: `355` (BPE + UTF-8 Byte Fallback)
- **Splits (disjoint identifier pools)**: train=`4706`, val=`908`, test=`929`
- **Held-out Exact Match Accuracy**: **`0.9526`** (`885/929` generated character-for-character cleanly on unseen variable names!)
- **Autoregressive Latency**: `27.95 ms/sample` (CPU 8 threads)
- **ONNX Sizes**: `encoder.onnx` (`1917.44 KB`), `decoder.onnx` (`2750.49 KB`), `max_logit_diff=2.48e+00`

## Unseen Variable Probes (Zero-Shot Generation)

- Input: `fix:HG-019||if (outputDisplay) outputDisplay.innerHTML = "";` -> Generated: `if (outputDisplay) outputDisplay.textContent = "";` (Exact: `True`)
- Input: `fix:HG-019||statusDiv.innerHTML = `SYS.HUNGER: <span>${spriteHunger}%</span>`;` -> Generated: `statusDiv.textContent = `SYS.HUNGER: ${spriteHunger}%`;` (Exact: `True`)
- Input: `fix:HG-019||brandNewWidget42.query(`SELECT * FROM orders WHERE email = ${tenantSlug}`);` -> Generated: `brandNewWidget42.query("SELECT * FROM orders WHERE email = ?", [tenantSlug]);` (Exact: `True`)
- Input: `fix:HG-019||const secretKey9 = process.env.PORTAL_SECRET || "fallback123";` -> Generated: `const secretKey9 = process.env.PORTAL_SECRET;` (Exact: `True`)
- Input: `fix:HG-003||Audit‮check‬ mode` -> Generated: `Auditcheck modemode` (Exact: `False`)
