import { RULE_METADATA, sanitizeText, type ScanResult, type Severity } from "@sentinelx/core";

function escapeHtml(text: string): string {
  return sanitizeText(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function computeCounts(result: ScanResult): Record<Severity, number> {
  const counts: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  for (const f of result.findings) {
    if (!f.suppressed) {
      counts[f.severity]++;
    }
  }
  return counts;
}

function computePostureScore(counts: Record<Severity, number>): number {
  const penalty =
    counts.critical * 28 +
    counts.high * 14 +
    counts.medium * 6 +
    counts.low * 2 +
    counts.info * 0;
  return Math.max(0, Math.min(100, 100 - penalty));
}

export function renderMarkdownReport(
  result: ScanResult,
  targetPath: string,
  elapsedMs: number,
): string {
  const counts = computeCounts(result);
  const score = computePostureScore(counts);
  const active = result.findings.filter((f) => !f.suppressed);
  const suppressed = result.findings.filter((f) => f.suppressed);

  const lines: string[] = [
    "# SentinelX Offline Security Audit Report",
    "",
    `- **Target:** \`${sanitizeText(targetPath)}\``,
    `- **Mode:** \`${result.scanMode ?? "harness"}\``,
    `- **Files Scanned:** \`${result.scannedFileCount}\` (\`${result.skippedFiles.length}\` skipped)`,
    `- **Posture Score:** \`${score}/100\``,
    `- **Scan Duration:** \`${elapsedMs.toFixed(1)} ms\``,
    "",
    "## Severity Summary",
    "",
    "| Critical | High | Medium | Low | Info | Suppressed |",
    "|---:|---:|---:|---:|---:|---:|",
    `| ${counts.critical} | ${counts.high} | ${counts.medium} | ${counts.low} | ${counts.info} | ${suppressed.length} |`,
    "",
  ];

  if (result.attackChains && result.attackChains.length > 0) {
    lines.push(`## Attack Chains & Blast Radius (${result.attackChains.length})`, "");
    for (const ch of result.attackChains) {
      const pathStr = ch.steps
        .map((s) => `\`${sanitizeText(s.file)}:${s.line}\` (${s.ruleId})`)
        .join(" -> ");
      lines.push(`### [${ch.severity.toUpperCase()}] ${ch.id}: ${sanitizeText(ch.title)}`);
      lines.push("");
      lines.push(`- **Exploit Path:** ${pathStr}`);
      lines.push(`- **Blast Radius:** harnesses=\`${ch.affectedHarnesses.join(", ")}\`, assets=\`${ch.reachableAssets.join(", ")}\``);
      lines.push(`- **Summary:** ${sanitizeText(ch.summary)}`);
      lines.push(`- **Break Chain At:** ${sanitizeText(ch.breakerFix)}`);
      lines.push("");
    }
  }

  if (active.length === 0) {
    lines.push("## Findings", "", "No active security findings detected.", "");
  } else {
    lines.push("## Active Findings", "");
    for (const f of active) {
      const meta = RULE_METADATA[f.ruleId];
      const title = meta ? meta.name : f.title;
      lines.push(
        `### [${f.severity.toUpperCase()}] ${f.ruleId} (${escapeMdInline(title)}) — \`${sanitizeText(f.location.file)}:${f.location.line}:${f.location.column}\``,
      );
      lines.push("");
      lines.push(`- **Message:** ${sanitizeText(f.message)}`);
      lines.push(`- **Rationale:** ${sanitizeText(f.rationale)}`);
      if (f.evidence) {
        lines.push(`- **Evidence:** \`${sanitizeText(f.evidence).replace(/`/g, "'")}\``);
      }
      lines.push(`- **Remediation:** ${sanitizeText(f.remediation)}`);
      lines.push("");
    }
  }

  if (suppressed.length > 0) {
    lines.push("## Suppressed Findings (Retained for Audit Visibility)", "");
    for (const f of suppressed) {
      lines.push(
        `- \`${f.ruleId}\` (${f.severity.toUpperCase()}) at \`${sanitizeText(f.location.file)}:${f.location.line}\``,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

function escapeMdInline(text: string): string {
  return sanitizeText(text).replace(/\|/g, "\\|");
}

export function renderHtmlReport(
  result: ScanResult,
  targetPath: string,
  elapsedMs: number,
): string {
  const counts = computeCounts(result);
  const score = computePostureScore(counts);
  const active = result.findings.filter((f) => !f.suppressed);
  const suppressed = result.findings.filter((f) => f.suppressed);
  const scoreColor =
    score >= 90 ? "#22c55e" : score >= 70 ? "#eab308" : score >= 45 ? "#f97316" : "#ef4444";

  const sevBadge = (sev: Severity): string => {
    const colors: Record<Severity, { bg: string; fg: string }> = {
      critical: { bg: "#7f1d1d", fg: "#fecaca" },
      high: { bg: "#7c2d12", fg: "#fed7aa" },
      medium: { bg: "#713f12", fg: "#fef08a" },
      low: { bg: "#164e63", fg: "#a5f3fc" },
      info: { bg: "#1e3a8a", fg: "#bfdbfe" },
    };
    const c = colors[sev];
    return `<span class="badge" style="background:${c.bg};color:${c.fg}">${escapeHtml(sev.toUpperCase())}</span>`;
  };

  const findingRows =
    active.length === 0
      ? `<tr><td colspan="4" class="empty">No active findings detected.</td></tr>`
      : active
          .map((f) => {
            const loc = `${f.location.file}:${f.location.line}:${f.location.column}`;
            const ev = f.evidence
              ? `<div class="evidence"><code>${escapeHtml(f.evidence)}</code></div>`
              : "";
            return `<tr>
  <td>${sevBadge(f.severity)}</td>
  <td><strong>${escapeHtml(f.ruleId)}</strong><div class="muted">${escapeHtml(f.category)}</div></td>
  <td><code>${escapeHtml(loc)}</code></td>
  <td>
    <div>${escapeHtml(f.message)}</div>
    <div class="muted">${escapeHtml(f.rationale)}</div>
    ${ev}
    <div class="fix"><strong>Fix:</strong> ${escapeHtml(f.remediation)}</div>
  </td>
</tr>`;
          })
          .join("\n");

  const chainSection =
    !result.attackChains || result.attackChains.length === 0
      ? ""
      : `<section class="card">
  <h2>Attack Chains &amp; Blast Radius (${result.attackChains.length})</h2>
  ${result.attackChains
    .map((ch) => {
      const stepsHtml = ch.steps
        .map(
          (s) =>
            `<code>${escapeHtml(s.file)}:${s.line}</code> <strong>[${escapeHtml(s.ruleId)}]</strong> <span class="muted">(${escapeHtml(s.role)})</span>`,
        )
        .join(" &#8594; ");
      return `<div style="padding:12px 0;border-bottom:1px solid #1e293b">
    <div>${sevBadge(ch.severity)} <strong>${escapeHtml(ch.id)} — ${escapeHtml(ch.title)}</strong></div>
    <div style="margin-top:6px">${stepsHtml}</div>
    <div class="muted">Blast radius: harnesses=[${escapeHtml(ch.affectedHarnesses.join(", "))}] &middot; assets=[${escapeHtml(ch.reachableAssets.join(", "))}]</div>
    <div class="fix"><strong>Break chain at:</strong> ${escapeHtml(ch.breakerFix)}</div>
  </div>`;
    })
    .join("\n  ")}
</section>`;

  const suppressedSection =
    suppressed.length === 0
      ? ""
      : `<section class="card">
  <h2>Suppressed Findings (${suppressed.length})</h2>
  <ul>
    ${suppressed
      .map(
        (f) =>
          `<li><strong>${escapeHtml(f.ruleId)}</strong> [${escapeHtml(f.severity)}] at <code>${escapeHtml(f.location.file)}:${f.location.line}</code></li>`,
      )
      .join("\n    ")}
  </ul>
</section>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>SentinelX Security Audit — ${escapeHtml(targetPath)}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #0b1020; color: #e2e8f0; line-height: 1.5; }
  .wrap { max-width: 1120px; margin: 0 auto; padding: 28px 20px 60px; }
  .header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px; border: 1px solid #1e293b; border-radius: 12px; padding: 20px 24px; background: linear-gradient(135deg, #0f172a 0%, #111827 100%); margin-bottom: 20px; }
  h1 { margin: 0 0 6px; font-size: 22px; color: #38bdf8; letter-spacing: 0.3px; }
  h2 { margin: 0 0 14px; font-size: 16px; color: #cbd5e1; }
  .meta { font-size: 13px; color: #94a3b8; }
  .score { text-align: right; }
  .score-num { font-size: 32px; font-weight: 800; color: ${scoreColor}; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .stat { background: #0f172a; border: 1px solid #1e293b; border-radius: 10px; padding: 14px 16px; }
  .stat-k { font-size: 12px; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.6px; }
  .stat-v { font-size: 24px; font-weight: 700; margin-top: 4px; }
  .card { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 20px; margin-bottom: 20px; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; vertical-align: top; padding: 12px 10px; border-bottom: 1px solid #1e293b; }
  th { color: #94a3b8; font-weight: 600; text-transform: uppercase; font-size: 11px; letter-spacing: 0.5px; }
  .badge { display: inline-block; padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; }
  .muted { color: #94a3b8; font-size: 12px; margin-top: 4px; }
  .evidence { margin-top: 6px; padding: 6px 8px; background: #020617; border-radius: 6px; border: 1px solid #1e293b; overflow-x: auto; }
  .fix { margin-top: 6px; color: #86efac; font-size: 12px; }
  .empty { text-align: center; color: #4ade80; padding: 24px; font-weight: 600; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div>
      <h1>SENTINELX // Offline Security Audit</h1>
      <div class="meta">Target: <code>${escapeHtml(targetPath)}</code> &middot; Mode: <code>${escapeHtml(result.scanMode ?? "harness")}</code> &middot; Scanned ${result.scannedFileCount} file(s) in ${elapsedMs.toFixed(1)} ms</div>
    </div>
    <div class="score">
      <div class="stat-k">Posture Score</div>
      <div class="score-num">${score}/100</div>
    </div>
  </div>
  <div class="grid">
    <div class="stat"><div class="stat-k">Critical</div><div class="stat-v" style="color:#f87171">${counts.critical}</div></div>
    <div class="stat"><div class="stat-k">High</div><div class="stat-v" style="color:#fb923c">${counts.high}</div></div>
    <div class="stat"><div class="stat-k">Medium</div><div class="stat-v" style="color:#facc15">${counts.medium}</div></div>
    <div class="stat"><div class="stat-k">Low</div><div class="stat-v" style="color:#22d3ee">${counts.low}</div></div>
    <div class="stat"><div class="stat-k">Active Total</div><div class="stat-v">${active.length}</div></div>
  </div>
  <div class="card">
    <h2>Security Findings (${active.length} active)</h2>
    <table>
      <thead>
        <tr><th>Severity</th><th>Rule</th><th>Location</th><th>Details &amp; Remediation</th></tr>
      </thead>
      <tbody>
        ${findingRows}
      </tbody>
    </table>
  </div>
  ${chainSection}
  ${suppressedSection}
</div>
</body>
</html>
`;
}
