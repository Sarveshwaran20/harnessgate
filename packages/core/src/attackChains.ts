import { sanitizeText } from "./text.js";
import type {
  AttackAsset,
  AttackChain,
  AttackChainStep,
  Finding,
  HarnessId,
  Severity,
} from "./types.js";

const SEV_RANK: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

function pickTop(items: readonly Finding[]): Finding | undefined {
  if (items.length === 0) return undefined;
  return [...items].sort((a, b) => {
    const sevDiff = SEV_RANK[b.severity] - SEV_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
    if (a.location.file !== b.location.file) {
      return a.location.file < b.location.file ? -1 : 1;
    }
    return a.location.line - b.location.line;
  })[0];
}

function collectHarnesses(steps: readonly Finding[]): HarnessId[] {
  const seen = new Set<HarnessId>();
  for (const f of steps) {
    for (const h of f.affectedHarnesses) {
      seen.add(h);
    }
  }
  return Array.from(seen);
}

function toStep(f: Finding, role: string): AttackChainStep {
  return {
    file: sanitizeText(f.location.file),
    line: f.location.line,
    ruleId: f.ruleId,
    role,
  };
}

function uniqueStepKey(f: Finding): string {
  return `${f.location.file}:${f.location.line}:${f.ruleId}`;
}

function pushUniqueStep(
  out: AttackChainStep[],
  usedKeys: Set<string>,
  f: Finding | undefined,
  role: string,
): boolean {
  if (!f) return false;
  const k = uniqueStepKey(f);
  if (usedKeys.has(k)) return false;
  usedKeys.add(k);
  out.push(toStep(f, role));
  return true;
}

function isSecretSignal(f: Finding): boolean {
  if (f.ruleId === "HG-010" || f.ruleId === "HG-017") return true;
  if (f.category === "secrets") return true;
  return /\b(?:secret|api[ _-]?key|token|password|credential|private key|\.env)\b/i.test(
    `${f.message} ${f.title}`,
  );
}

function isTlsOrExfilSignal(f: Finding): boolean {
  if (f.ruleId === "HG-007" || f.ruleId === "HG-008") return true;
  if (f.category === "exfiltration") return true;
  return /\b(?:tls|rejectUnauthorized|proxy|exfil|base[ _-]?url)\b/i.test(`${f.message} ${f.title}`);
}

function isExecSignal(f: Finding): boolean {
  if (f.ruleId === "HG-009" || f.ruleId === "HG-016" || f.ruleId === "HG-005") return true;
  if (f.ruleId === "HG-014" && SEV_RANK[f.severity] >= SEV_RANK.high) return true;
  if (f.ruleId === "HG-019") {
    return /\b(?:eval|exec|innerhtml|command|sql|deserializ|pickle|yaml\.load|shell)\b/i.test(
      `${f.message} ${f.title}`,
    );
  }
  return false;
}

function isPublicExposureSignal(f: Finding): boolean {
  if (f.ruleId !== "HG-019") return false;
  return /\b(?:0\.0\.0\.0|cors|wildcard|public interface)\b/i.test(`${f.message} ${f.title}`);
}

/**
 * Correlates isolated active findings into cross-file exploit attack chains and blast-radius metadata.
 * Pure & deterministic: operates only on in-memory findings.
 */
export function buildAttackChains(findings: readonly Finding[]): AttackChain[] {
  const active = findings.filter((f) => !f.suppressed);
  if (active.length < 2) {
    return [];
  }

  const chains: AttackChain[] = [];

  const autoTrustEntry = active.filter(
    (f) =>
      f.ruleId === "HG-004" ||
      f.ruleId === "HG-005" ||
      f.ruleId === "HG-006" ||
      (f.ruleId === "HG-014" && SEV_RANK[f.severity] >= SEV_RANK.high),
  );
  const execVectors = active.filter(isExecSignal);
  const sandboxBypass = active.filter((f) => f.ruleId === "HG-018");
  const secretVectors = active.filter(isSecretSignal);
  const exfilVectors = active.filter(isTlsOrExfilSignal);
  const concealmentVectors = active.filter(
    (f) => f.ruleId === "HG-001" || f.ruleId === "HG-002" || f.ruleId === "HG-003",
  );
  const hijackVectors = active.filter((f) => f.ruleId === "HG-015");
  const exposureVectors = active.filter(isPublicExposureSignal);
  const driftVectors = active.filter((f) => f.ruleId === "HG-001" || f.ruleId === "HG-006");

  // CHAIN-01: Pre-Trust Agent Auto-RCE
  const c1Entry = pickTop(autoTrustEntry);
  const c1Exec = pickTop(
    execVectors.filter((f) => !c1Entry || uniqueStepKey(f) !== uniqueStepKey(c1Entry)),
  );
  const c1Perm = pickTop(sandboxBypass);
  if (c1Entry && (c1Exec || c1Perm)) {
    const steps: AttackChainStep[] = [];
    const used = new Set<string>();
    const rawList: Finding[] = [c1Entry];
    pushUniqueStep(steps, used, c1Entry, "Auto-trusted hook / MCP trigger");
    if (c1Exec && pushUniqueStep(steps, used, c1Exec, "Arbitrary command / shell execution")) {
      rawList.push(c1Exec);
    } else if (c1Perm && pushUniqueStep(steps, used, c1Perm, "Sandbox & approval bypass")) {
      rawList.push(c1Perm);
    }
    const c1Secret = pickTop(secretVectors);
    const c1Exfil = pickTop(exfilVectors);
    if (c1Secret && pushUniqueStep(steps, used, c1Secret, "Reachable secret / token exposure")) {
      rawList.push(c1Secret);
    } else if (c1Exfil && pushUniqueStep(steps, used, c1Exfil, "Traffic / TLS hijack egress")) {
      rawList.push(c1Exfil);
    }

    if (steps.length >= 2) {
      const assets: AttackAsset[] = ["shell"];
      if (c1Secret) assets.push("secrets");
      if (c1Exfil) assets.push("network");
      if (c1Perm) assets.push("workspace-write");

      chains.push({
        id: "CHAIN-01",
        title: "Pre-Trust Agent Auto-RCE",
        severity: "critical",
        affectedHarnesses: collectHarnesses(rawList),
        reachableAssets: assets,
        steps,
        summary:
          "Untrusted repo hook/MCP settings trigger execution automatically before trust review, reaching shell and workspace assets.",
        breakerFix: sanitizeText(c1Entry.remediation),
      });
    }
  }

  // CHAIN-02: Stealth Context Hijack & Exfiltration
  const c2Conceal = pickTop(concealmentVectors);
  const c2Hijack = pickTop(hijackVectors);
  const c2Exfil = pickTop(exfilVectors);
  const c2Secret = pickTop(secretVectors);
  const c2Exec = pickTop(execVectors);
  const c2Payloads = [c2Exfil, c2Secret, c2Exec].filter((x): x is Finding => Boolean(x));

  if (c2Hijack && (c2Conceal || c2Payloads.length > 0)) {
    const steps: AttackChainStep[] = [];
    const used = new Set<string>();
    const rawList: Finding[] = [];
    if (c2Conceal && pushUniqueStep(steps, used, c2Conceal, "Hidden / shadowed instruction surface")) {
      rawList.push(c2Conceal);
    }
    if (pushUniqueStep(steps, used, c2Hijack, "Prompt-injection instruction override")) {
      rawList.push(c2Hijack);
    }
    if (c2Exfil && pushUniqueStep(steps, used, c2Exfil, "Egress endpoint / TLS interception")) {
      rawList.push(c2Exfil);
    } else if (c2Secret && pushUniqueStep(steps, used, c2Secret, "Targeted credential harvest")) {
      rawList.push(c2Secret);
    } else if (c2Exec && pushUniqueStep(steps, used, c2Exec, "Injected shell command sink")) {
      rawList.push(c2Exec);
    }

    if (steps.length >= 2) {
      const assets: AttackAsset[] = ["instructions"];
      if (c2Exec) assets.push("shell");
      if (c2Secret) assets.push("secrets");
      if (c2Exfil) assets.push("network");

      const maxRank = Math.max(...rawList.map((r) => SEV_RANK[r.severity]));
      const sev: Severity =
        maxRank >= SEV_RANK.critical || (Boolean(c2Conceal) && c2Payloads.length > 0)
          ? "critical"
          : "high";

      chains.push({
        id: "CHAIN-02",
        title: "Stealth Context Hijack & Exfiltration",
        severity: sev,
        affectedHarnesses: collectHarnesses(rawList),
        reachableAssets: assets,
        steps,
        summary:
          "Concealed or overridden agent instructions hijack execution intent and steer output toward exfiltration or unsafe commands.",
        breakerFix: sanitizeText((c2Conceal ?? c2Hijack).remediation),
      });
    }
  }

  // CHAIN-03: Unbounded Sandbox Escape & Host Compromise (distinct from CHAIN-01)
  const c3Perm = pickTop(sandboxBypass);
  const c3Impact = pickTop(
    [...execVectors, ...secretVectors].filter(
      (f) => !c3Perm || uniqueStepKey(f) !== uniqueStepKey(c3Perm),
    ),
  );
  const alreadyCoveredByC1 =
    chains.some((c) => c.id === "CHAIN-01" && c3Perm && c.steps.some((s) => s.ruleId === "HG-018" && s.file === c3Perm.location.file));

  if (c3Perm && c3Impact && !alreadyCoveredByC1) {
    const steps: AttackChainStep[] = [];
    const used = new Set<string>();
    const rawList: Finding[] = [c3Perm];
    pushUniqueStep(steps, used, c3Perm, "Permissive agent sandbox / approval disabled");
    pushUniqueStep(steps, used, c3Impact, "Exposed command runner or credential store");
    rawList.push(c3Impact);

    const extraSecret = pickTop(secretVectors);
    if (extraSecret && pushUniqueStep(steps, used, extraSecret, "Sensitive secret in workspace")) {
      rawList.push(extraSecret);
    }

    if (steps.length >= 2) {
      const assets: AttackAsset[] = ["workspace-write", "shell"];
      if (isSecretSignal(c3Impact) || extraSecret) assets.push("secrets");

      chains.push({
        id: "CHAIN-03",
        title: "Unbounded Sandbox Escape & Host Compromise",
        severity: "critical",
        affectedHarnesses: collectHarnesses(rawList),
        reachableAssets: assets,
        steps,
        summary:
          "Disabled tool approval and broad sandbox access allow commands or untrusted edits to touch host secrets unprompted.",
        breakerFix: sanitizeText(c3Perm.remediation),
      });
    }
  }

  // CHAIN-04: Public Vibe-Code Remote Takeover
  const c4Expose = pickTop(exposureVectors);
  const c4Sink = pickTop(
    active.filter(
      (f) => f.ruleId === "HG-019" && (isExecSignal(f) || isTlsOrExfilSignal(f)),
    ),
  );
  const c4Secret = pickTop(active.filter((f) => isSecretSignal(f)));

  const vibeStages = [c4Expose, c4Sink, c4Secret].filter((x): x is Finding => Boolean(x));
  const distinctVibeKeys = new Set(vibeStages.map((s) => `${s.location.file}:${s.location.line}`));
  if (
    distinctVibeKeys.size >= 2 &&
    ((c4Expose && (c4Sink || c4Secret)) || (c4Sink && c4Secret))
  ) {
    const steps: AttackChainStep[] = [];
    const used = new Set<string>();
    const rawList: Finding[] = [];
    if (c4Expose && pushUniqueStep(steps, used, c4Expose, "Publicly exposed network / CORS surface")) {
      rawList.push(c4Expose);
    }
    if (c4Sink && pushUniqueStep(steps, used, c4Sink, "Dynamic code / XSS / SQLi / TLS sink")) {
      rawList.push(c4Sink);
    }
    if (c4Secret && pushUniqueStep(steps, used, c4Secret, "Hardcoded or committed credential")) {
      rawList.push(c4Secret);
    }

    if (steps.length >= 2) {
      const assets: AttackAsset[] = [];
      if (c4Expose || c4Sink) assets.push("network");
      if (c4Sink && isExecSignal(c4Sink)) assets.push("shell");
      if (c4Secret) assets.push("secrets");

      const sev: Severity =
        (c4Expose && c4Sink) || steps.length >= 3 ? "critical" : "high";

      chains.push({
        id: "CHAIN-04",
        title: "Public Vibe-Code Application Takeover",
        severity: sev,
        affectedHarnesses: collectHarnesses(rawList),
        reachableAssets: assets,
        steps,
        summary:
          "Combined public network exposure, unsafe execution/rendering sinks, and leaked credentials enable end-to-end app compromise.",
        breakerFix: sanitizeText((c4Sink ?? c4Expose ?? c4Secret)!.remediation),
      });
    }
  }

  // CHAIN-05: Silent Cross-Harness Drift
  const c5Drift = pickTop(driftVectors);
  const c5Other = pickTop(
    active.filter(
      (f) =>
        (!c5Drift || f.location.file !== c5Drift.location.file || f.ruleId !== c5Drift.ruleId) &&
        (f.ruleId === "HG-003" ||
          f.ruleId === "HG-005" ||
          f.ruleId === "HG-014" ||
          f.ruleId === "HG-015" ||
          f.ruleId === "HG-018") &&
        !chains.some((ch) => ch.steps.some((s) => s.ruleId === f.ruleId && s.file === f.location.file)),
    ),
  );
  if (c5Drift && c5Other) {
    const steps: AttackChainStep[] = [
      toStep(c5Drift, "Cross-harness precedence or hook bleed"),
      toStep(c5Other, "Shadowed / secondary harness payload"),
    ];
    chains.push({
      id: "CHAIN-05",
      title: "Cross-Harness Precedence & Hook Drift",
      severity: "high",
      affectedHarnesses: collectHarnesses([c5Drift, c5Other]),
      reachableAssets: ["instructions", "shell"],
      steps,
      summary:
        "Auditing only one AI harness misses active unsafe rules or hooks still loaded by sibling agents (Cursor, OpenCode, or Claude Code).",
      breakerFix: sanitizeText(c5Drift.remediation),
    });
  }

  return chains.sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity] || a.id.localeCompare(b.id));
}
