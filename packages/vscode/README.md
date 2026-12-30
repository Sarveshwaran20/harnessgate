# HarnessGate for VS Code

**HarnessGate** is a strictly offline, deterministic static scanner for AI coding-agent configuration files (**Claude Code**, **Codex**, **Cursor**, **GitHub Copilot**, **OpenCode**, **Gemini CLI**).

## Features

- **Runs safely in Restricted Mode**: scans agent configs as plain text before Workspace Trust is granted, with zero workspace code execution, tasks, terminals, or network requests.
- **Effective Authority TreeView**: visualizes configuration precedence per harness, nesting shadowed files under their winning configuration and keeping suppressed findings visible.
- **Inline Diagnostics & Inspection Webview**: exact 1-indexed line/column spans, sanitized/redacted evidence, rationale, and remediation guidance inside a strict-CSP, theme-native webview.
- **Suppression Quick Fix**: adds `harnessgate-disable-next-line HG-XXX` comments on demand without silently modifying files.

## Restricted Mode Behavior

In untrusted workspaces (`capabilities.untrustedWorkspaces.supported = "limited"`), HarnessGate disables `harnessgate.extraIgnoreRules`, `harnessgate.maxFileSizeBytes`, and `harnessgate.customRulePaths` and refreshes automatically when Workspace Trust is granted.
