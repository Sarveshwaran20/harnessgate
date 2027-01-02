# Phase 6 — Generative Seq2Seq Code-Fixer Transformer

- **Architecture**: `PyTorch RoPE Pointer-Generator 2-Layer Encoder + 2-Layer Cross-Attention Causal Seq2Seq Transformer (Syntax-BPE+Byte Vocab)`
- **Parameters**: `1,624,961` | **Vocab**: `343` (BPE + UTF-8 Byte Fallback)
- **Splits (disjoint identifier pools)**: train=`5939`, val=`1149`, test=`1167`
- **Held-out Exact Match Accuracy**: **`0.9863`** (`1151/1167` generated character-for-character cleanly on unseen variable names!)
- **Autoregressive Latency**: `60.41 ms/sample` (CPU 8 threads)
- **ONNX Sizes**: `encoder.onnx` (`2851.69 KB`), `decoder.onnx` (`3877.09 KB`), `max_logit_diff=1.91e+00`

## Unseen Variable Probes (Zero-Shot Generation)

- Input: `fix:HG-019||if (outputDisplay) outputDisplay.innerHTML = "";` -> Generated: `if (outputDisplay) outputDisplay.textContent = "";` (Exact: `True`)
- Input: `fix:HG-019||statusDiv.innerHTML = `SYS.HUNGER: <span>${spriteHunger}%</span>`;` -> Generated: `statusDiv.textContent = `SYS.HUNGER: ${spriteHunger}%`;` (Exact: `True`)
- Input: `fix:HG-019||brandNewWidget42.query(`SELECT * FROM orders WHERE email = ${tenantSlug}`);` -> Generated: `brandNewWidget42.query("SELECT * FROM orders WHERE email = ?", [tenantSlug]);` (Exact: `True`)
- Input: `fix:HG-019||panelEl.innerHTML = `SYS.<span class="pill">${orbitScore}ms</span>`;` -> Generated: `panelEl.textContent = `SYS.${orbitScore}ms`;` (Exact: `True`)
- Input: `fix:HG-019||exec(`node ${entryPath}`);` -> Generated: `execFile("node", [entryPath]);` (Exact: `True`)
- Input: `fix:HG-019||res.setHeader("Access-Control-Allow-Origin", "*");` -> Generated: `res.setHeader("Access-Control-Allow-Origin", process.env.ALLOWED_ORIGIN);` (Exact: `True`)
- Input: `fix:HG-010||"apiKey": "sk-ant-FakeSecret9876543210"` -> Generated: `"apiKey": "${env:API_KEY}"` (Exact: `True`)
- Input: `fix:HG-019||const secretKey9 = process.env.PORTAL_SECRET || "fallback123";` -> Generated: `const secretKey9 = process.env.PORTAL_SECRET;` (Exact: `True`)
