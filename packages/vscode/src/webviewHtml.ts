import { sanitizeText, type Finding } from "@harnessgate/core";

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeField(input: string): string {
  return escapeHtml(sanitizeText(input));
}

export function renderInspectionWebviewHtml(
  finding: Finding,
  nonce: string,
  isTrusted: boolean,
): string {
  const sev = escapeHtml(finding.severity.toUpperCase());
  const ruleId = escapeHtml(finding.ruleId);
  const title = safeField(finding.title);
  const location = `${safeField(finding.location.file)}:${finding.location.line}:${finding.location.column}`;
  const harnesses = finding.affectedHarnesses.map((h) => escapeHtml(h)).join(", ");
  const message = safeField(finding.message);
  const rationale = safeField(finding.rationale);
  const remediation = safeField(finding.remediation);
  const evidence = finding.evidence ? safeField(finding.evidence) : "";
  const shadowedBy = finding.shadowedBy ? safeField(finding.shadowedBy) : "";
  const suppressionBanner =
    finding.suppressed && finding.suppression
      ? `<div class="banner warning"><strong>Inline Suppression Present (Kept Visible):</strong> <code>${safeField(finding.suppression.directive)}</code> at <code>${safeField(finding.suppression.location.file)}:${finding.suppression.location.line}</code>.${isTrusted ? "" : " Workspace is untrusted; inline suppressions do not hide findings."}</div>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${escapeHtml(nonce)}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${ruleId} — HarnessGate Inspection</title>
  <style>
    :root {
      color-scheme: dark light;
    }
    body {
      font-family: var(--vscode-font-family, sans-serif);
      font-size: var(--vscode-font-size, 13px);
      color: var(--vscode-editor-foreground);
      background-color: var(--vscode-editor-background);
      margin: 0;
      padding: 20px;
      line-height: 1.5;
    }
    .header {
      border-bottom: 1px solid var(--vscode-panel-border);
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 3px;
      font-weight: 600;
      font-size: 11px;
      background-color: var(--vscode-badge-background);
      color: var(--vscode-badge-foreground);
      margin-right: 8px;
    }
    .badge-sev-critical, .badge-sev-high {
      border: 1px solid var(--vscode-editorError-foreground);
      color: var(--vscode-editorError-foreground);
      background: transparent;
    }
    .badge-sev-medium {
      border: 1px solid var(--vscode-editorWarning-foreground);
      color: var(--vscode-editorWarning-foreground);
      background: transparent;
    }
    .badge-sev-low, .badge-sev-info {
      border: 1px solid var(--vscode-editorInfo-foreground);
      color: var(--vscode-editorInfo-foreground);
      background: transparent;
    }
    h1 {
      font-size: 18px;
      margin: 8px 0 4px 0;
      color: var(--vscode-editor-foreground);
    }
    .meta {
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
    }
    .section {
      margin-bottom: 16px;
      padding: 12px;
      border: 1px solid var(--vscode-panel-border);
      background-color: var(--vscode-sideBar-background, var(--vscode-editor-background));
      border-radius: 4px;
    }
    .section h2 {
      margin: 0 0 6px 0;
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vscode-descriptionForeground);
    }
    pre, code {
      font-family: var(--vscode-editor-font-family, monospace);
      background-color: var(--vscode-textCodeBlock-background);
      color: var(--vscode-editor-foreground);
    }
    pre {
      margin: 0;
      padding: 8px 10px;
      border-radius: 3px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .banner {
      padding: 10px 12px;
      margin-bottom: 16px;
      border-radius: 4px;
      border: 1px solid var(--vscode-editorWarning-foreground);
      background-color: var(--vscode-inputValidation-warningBackground, transparent);
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <span class="badge">${ruleId}</span>
      <span class="badge badge-sev-${escapeHtml(finding.severity)}">${sev}</span>
      <span class="badge">${escapeHtml(finding.category)}</span>
    </div>
    <h1>${title}</h1>
    <div class="meta">
      Location: <code>${location}</code> &middot; Harnesses: <code>${harnesses}</code> &middot; Workspace: ${isTrusted ? "Trusted" : "Restricted Mode"}
    </div>
  </div>

  ${suppressionBanner}

  <div class="section">
    <h2>Finding</h2>
    <p>${message}</p>
  </div>

  ${evidence ? `<div class="section"><h2>Sanitized Evidence</h2><pre>${evidence}</pre></div>` : ""}
  ${shadowedBy ? `<div class="section"><h2>Shadowed By</h2><p><code>${shadowedBy}</code></p></div>` : ""}

  <div class="section">
    <h2>Rationale</h2>
    <p>${rationale}</p>
  </div>

  <div class="section">
    <h2>Remediation</h2>
    <p>${remediation}</p>
  </div>

  <script nonce="${escapeHtml(nonce)}">
    // Offline static inspection view — no dynamic execution
  </script>
</body>
</html>`;
}
