# Changelog

All notable changes to SentinelX are documented in this file.

## [0.1.0] - 2027-01-02

### Added
- `@sentinelx/core`: deterministic offline static analysis engine, opt-in safety-guarded collector (`2 MiB` cap, `realpath` symlink/junction containment, `.git`/`node_modules`/`.sentinelx` exclusion), precedence graph across 7 harnesses, deterministic rules `HG-001`..`HG-014` & `HG-019`, offline ONNX ML/DL rules `HG-015`..`HG-018` + `hg020` generative Pointer-Generator Seq2Seq code-fixer (`hg020-gen-encoder/decoder.onnx`), untrusted inline suppression tracking, and OASIS SARIF 2.1.0 serializer.
- `@sentinelx/cli` (`bin: sentinelx`): standalone CLI-only tool with cyber ASCII logo reveal, custom HUD animations (`scan`, `neural`, `verify`), ANSI color badges, `scan` (`table`, `json`, `sarif`, `html`, `md`, `--out`), `fix` (offline Seq2Seq patch generation + `.sentinelx/backups` snapshots), `undo` rollback, live `watch` watchdog, git pre-commit `guard`, `rules` catalog, and `doctor` diagnostics with exit codes `0`/`1`/`2`.
