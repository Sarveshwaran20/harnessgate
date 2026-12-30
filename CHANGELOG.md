# Changelog

All notable changes to HarnessGate are documented in this file.

## [0.1.0] - 2026-12-30

### Added
- `@harnessgate/core`: deterministic offline static analysis engine, opt-in safety-guarded collector (`2 MiB` cap, `realpath` symlink/junction containment, `.git`/`node_modules` exclusion), precedence graph across 7 harnesses, rules `HG-001` through `HG-014`, untrusted inline suppression tracking, and OASIS SARIF 2.1.0 serializer.
- `@harnessgate/cli`: `harnessgate scan` CLI with `table`, `json`, and `sarif` output formats, `--min-severity`, `--fail-on`, `--ignore-rule`, `--max-file-bytes`, `--no-inline-suppressions`, and exit codes `0`/`1`/`2`.
- `harnessgate-vscode`: VS Code extension supporting Restricted Mode (`untrustedWorkspaces: limited`), Effective Authority TreeView, diagnostics, strict-CSP inspection webview, and suppression quick-fix code actions.
