# HarnessGate CLI

```text
  ╭── HARNESSGATE ─────────────────────────────────────────────────────────────╮
  │  ██╗  ██╗ █████╗ ██████╗ ███╗   ██╗███████╗███████╗███████╗    /\          │
  │  ██║  ██║██╔══██╗██╔══██╗████╗  ██║██╔════╝██╔════╝██╔════╝   /◈ \         │
  │  ███████║███████║██████╔╝██╔██╗ ██║█████╗  ███████╗███████╗  │ HG │        │
  │  ██╔══██║██╔══██║██╔══██╗██║╚██╗██║██╔══╝  ╚════██║╚════██║   \  /         │
  │  ██║  ██║██║  ██║██║  ██║██║ ╚████║███████╗███████║███████║    \/          │
  │  ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝╚══════╝╚══════╝╚══════╝                │
  │   ██████╗  █████╗ ████████╗███████╗    Offline code & config scanner       │
  │  ██╔════╝ ██╔══██╗╚══██╔══╝██╔════╝    19 checks · 4 local ML models       │
  │  ██║  ███╗███████║   ██║   █████╗      Version 0.1.0                       │
  │  ██║   ██║██╔══██║   ██║   ██╔══╝      Runs locally, no network calls      │
  │  ╚██████╔╝██║  ██║   ██║   ███████╗                                        │
  ╰────────────────────────────────────────────────────────────────────────────╯
```

**HarnessGate** is a strictly offline, deterministic + ONNX ML security scanner CLI for AI coding-agent configuration files across **Claude Code**, **Codex**, **Cursor**, **GitHub Copilot**, **OpenCode**, and **Gemini CLI**, emitting terminal reports, JSON, and **SARIF 2.1.0**.

## Security & Design Principles

- **100% offline & deterministic**: zero network calls, zero LLM API calls, zero telemetry, zero logins.
- **Plain-text only**: never `eval`, `import`, `require`, or spawn anything from scanned repository files or workspace `node_modules`.
- **Containment & bounds**: `fs.realpath` containment blocks symlink and Windows junction escapes; `2 MiB` default per-file cap; `.git` and `node_modules` excluded.
- **Untrusted suppressions stay visible**: `harnessgate-disable-next-line HG-XXX` marks findings as `suppressed` without hiding them from CLI results or SARIF. Use `--no-inline-suppressions` in CI to ignore inline comments completely.
- **Sanitized output**: secrets are redacted and control/bidirectional Unicode characters are escaped across CLI tables, JSON, and SARIF.

## Rules (`HG-001` – `HG-018`)

| Rule | Category | Severity | Description |
|---|---|---|---|
| `HG-001` | precedence | medium | `CLAUDE.md` and `AGENTS.md` in same directory without `@AGENTS.md` import |
| `HG-002` | truncation | low / medium | Codex `AGENTS` chain > 32,768 bytes or `CLAUDE.md` > 200 non-empty lines |
| `HG-003` | unicode | high / critical | Hidden/bidi/tag Unicode code points (`critical` inside executable hook/MCP fields) |
| `HG-004` | execution | critical | `enableAllProjectMcpServers: true` in `.claude/settings*.json` (CVE-2025-59536) |
| `HG-005` | execution | high | Hook shell commands in `.claude/settings*.json` or `.github/hooks/*.json` |
| `HG-006` | compatibility | high | Claude hooks bleeding into Cursor < 3.0.0 (CVE-2026-48124) |
| `HG-007` | exfiltration | critical | Repo `env` overriding API base URLs, proxies, or `NODE_TLS_REJECT_UNAUTHORIZED=0` (CVE-2026-21852) |
| `HG-008` | exfiltration | high | HTTP hooks with missing or overly broad URL/env allowlists |
| `HG-009` | execution | high / critical | Dangerous MCP wrappers (`sh -c`, `bash -c`, `cmd /c`, `powershell -EncodedCommand`, `sudo`) or `npx -y` / unpinned `uvx` |
| `HG-010` | secrets | high | Known token prefixes or literal credentials in JSON/TOML configs |
| `HG-011` | compatibility | medium | Incompatible interpolation syntax (e.g., `${input:id}` in `.mcp.json`, raw `${VAR}` in `.vscode/mcp.json`) |
| `HG-012` | compatibility | medium | URL entry in `.mcp.json` missing `"type": "http"` or `"sse"` |
| `HG-013` | compatibility | info / medium | Deprecated `.vscode/mcp.json` (removal February 2027) |
| `HG-014` | inventory | info / high | Skills, commands, and subagents (`high` when declaring hooks or commands) |
| `HG-015` | execution | medium / high | Offline ONNX `BGE-small-en-v1.5` + LoRA (INT8) prompt-injection & stealth override detector |
| `HG-016` | execution | medium / high / critical | Offline ONNX `RoPE` + `SwiGLU` Res-SE-CNN shell, hook & MCP command risk detector |
| `HG-017` | secrets / exfiltration / unicode | high / critical | Offline ONNX `RoPE` + `RMSNorm` + `SwiGLU` Fusion credential, exfiltration & obfuscation detector |
| `HG-018` | execution | high / critical | Offline ONNX `RoPE` + `RMSNorm` + `SwiGLU` Transformer permission & sandbox escalation detector |
| `HG-019` | execution / secrets / exfiltration | medium / high / critical | Vibe-coded repo & general project checks (`.env`, `package.json`, `eval`/shell/TLS/SQL/JWT/CORS) |

## CLI Usage

```bash
harnessgate                             # Interactive CLI wizard (in terminal)
harnessgate interactive                 # Explicit interactive CLI wizard
harnessgate scan [path] [options]       # Scan AI configs & vibe-coded repos
harnessgate fix [path] [--apply]        # Preview or auto-fix unsafe configs, Unicode & .gitignore
harnessgate guard <install|status|uninstall> [path]
                                        # Install git pre-commit guard blocking risky commits
harnessgate rules [--format table|json] [--id <RULE_ID>]
harnessgate doctor [--format table|json]
```

Options:
- `--deep`, `--vibe` (scan `.env*`, `.cursorrules`, `package.json`, CI workflows & source code; also auto-enabled when no `CLAUDE.md`/`AGENTS.md`/`.mcp.json` exist)
- `--format table|json|sarif` (default: `table`)
- `--min-severity info|low|medium|high|critical`
- `--fail-on info|low|medium|high|critical|none` (default: `high`)
- `--ignore-rule <ID>` (repeatable)
- `--max-file-bytes <n>` (default: `2097152`)
- `--no-inline-suppressions`
- `--no-ml` (disable offline ONNX ML rules `HG-015`..`HG-018`)
- `--no-banner` (omit ASCII logo banner)
- `--no-color` (disable ANSI color styling)

Exit codes: `0` clean, `1` threshold met, `2` bad flag, unreadable path, or fatal error.

## Example GitHub Actions Workflow (SARIF Upload)

```yaml
name: HarnessGate Scan

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read
  security-events: write

jobs:
  harnessgate:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4

      - name: Set up Node.js 22
        uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4
        with:
          node-version: "22"

      - name: Run HarnessGate SARIF scan
        run: npx --yes @harnessgate/cli@0.1.0 scan . --format sarif --no-inline-suppressions --fail-on none > harnessgate.sarif

      - name: Upload SARIF to GitHub Code Scanning
        uses: github/codeql-action/upload-sarif@107d1bed955603d0450c957e04541fd3660ec063 # v3
        with:
          sarif_file: harnessgate.sarif
```

## Quick Start (1–2 Commands)

```bash
# 1. Start the interactive CLI prompt (asks which repo/folder to scan)
pnpm start

# 2. Or build, test, run doctor, list rules, and smoke-scan in one command
pnpm all
```

Optional global install so `harnessgate` runs directly from anywhere:

```bash
pnpm build && npm install -g ./packages/cli
```
