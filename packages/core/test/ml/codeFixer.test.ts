import { describe, expect, it } from "vitest";
import { predictCodeFix } from "../../src/ml/engine.js";

describe("Phase 5 ONNX code-fixer model (hg020-code-fixer.onnx)", () => {
  it("classifies code/config vulnerabilities to exact repair strategies with high confidence", async () => {
    const samples = [
      'statusDiv.innerHTML = `SYS.HUNGER: <span>${spriteHunger}%</span>`;',
      "const parsed = eval(req.body.expr);",
      "requests.get(endpoint, verify=False)",
      "db.query(`SELECT * FROM users WHERE email = ${email}`);",
      'const s = process.env.JWT_SECRET || "dev-secret-123";',
      'sandbox_mode = "danger-full-access"',
      'el.textContent = "safe";',
    ];

    const preds = await predictCodeFix(samples);
    expect(preds[0]?.strategy).toBe("fix_innerhtml_to_textcontent");
    expect(preds[1]?.strategy).toBe("fix_eval_to_safe_parse");
    expect(preds[2]?.strategy).toBe("fix_restore_tls");
    expect(preds[3]?.strategy).toBe("fix_sql_to_parameterized");
    expect(preds[4]?.strategy).toBe("fix_secret_to_env_lookup");
    expect(preds[5]?.strategy).toBe("fix_harden_sandbox");
    expect(preds[6]?.strategy).toBe("manual_review");
    for (const p of preds) {
      expect(p.confidence).toBeGreaterThan(0.8);
    }
  });
});
