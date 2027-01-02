import { describe, expect, it } from "vitest";
import { generateCodeFix, predictCodeFix } from "../../src/ml/engine.js";

describe("Phase 5 & 6 ONNX code-fixer models (classifier + RoPE generative Seq2Seq)", () => {
  it("classifies code/config vulnerabilities to exact repair strategies with high confidence", async () => {
    const samples = [
      'statusDiv.innerHTML = `SYS.HUNGER: <span>${spriteHunger}%</span>`;',
      "const parsed = eval(req.body.expr);",
      "requests.get(endpoint, verify=False)",
      "db.query(`SELECT * FROM users WHERE email = ${email}`);",
      'const s = process.env.JWT_SECRET || "dev-secret-123";',
      'sandbox_mode = "danger-full-access"',
      'el.textContent = "safe";',
      'res.setHeader("Access-Control-Allow-Origin", "*");',
    ];

    const preds = await predictCodeFix(samples);
    expect(preds[0]?.strategy).toBe("fix_innerhtml_to_textcontent");
    expect(preds[1]?.strategy).toBe("fix_eval_to_safe_parse");
    expect(preds[2]?.strategy).toBe("fix_restore_tls");
    expect(preds[3]?.strategy).toBe("fix_sql_to_parameterized");
    expect(preds[4]?.strategy).toBe("fix_secret_to_env_lookup");
    expect(preds[5]?.strategy).toBe("fix_harden_sandbox");
    expect(preds[6]?.strategy).toBe("manual_review");
    expect(preds[7]?.strategy).toBe("fix_cors_to_allowlist");
    for (const p of preds) {
      expect(p.confidence).toBeGreaterThan(0.75);
    }
  });

  it("generates secure replacement code via autoregressive RoPE Seq2Seq ONNX on unseen patterns", async () => {
    const prompts = [
      'fix:HG-019||if (outputDisplay) outputDisplay.innerHTML = "";',
      'fix:HG-019||statusDiv.innerHTML = `SYS.HUNGER: <span>${spriteHunger}%</span>`;',
      'fix:HG-019||panelEl.innerHTML = `SYS.<span class="pill">${orbitScore}ms</span>`;',
      'fix:HG-019||brandNewWidget42.query(`SELECT * FROM orders WHERE email = ${tenantSlug}`);',
      'fix:HG-019||exec(`node ${entryPath}`);',
      'fix:HG-019||res.setHeader("Access-Control-Allow-Origin", "*");',
      'fix:HG-010||"apiKey": "sk-ant-FakeSecret9876543210"',
      'fix:HG-019||const secretKey9 = process.env.PORTAL_SECRET || "fallback123";',
      'fix:HG-004||"enableAllProjectMcpServers": true',
    ];

    const generated = await generateCodeFix(prompts);
    expect(generated[0]?.generatedCode).toBe('if (outputDisplay) outputDisplay.textContent = "";');
    expect(generated[1]?.generatedCode).toBe('statusDiv.textContent = `SYS.HUNGER: ${spriteHunger}%`;');
    expect(generated[2]?.generatedCode).toBe('panelEl.textContent = `SYS.${orbitScore}ms`;');
    expect(generated[3]?.generatedCode).toBe(
      'brandNewWidget42.query("SELECT * FROM orders WHERE email = ?", [tenantSlug]);',
    );
    expect(generated[4]?.generatedCode).toBe('execFile("node", [entryPath]);');
    expect(generated[5]?.generatedCode).toBe(
      'res.setHeader("Access-Control-Allow-Origin", process.env.ALLOWED_ORIGIN);',
    );
    expect(generated[6]?.generatedCode).toBe('"apiKey": "${env:API_KEY}"');
    expect(generated[7]?.generatedCode).toBe("const secretKey9 = process.env.PORTAL_SECRET;");
    expect(generated[8]?.generatedCode).toBe('"enableAllProjectMcpServers": false');
    for (const g of generated) {
      expect(g.confidence).toBeGreaterThan(0.85);
    }
  });
});
