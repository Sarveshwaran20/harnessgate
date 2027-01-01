# Changelog

All notable changes to HarnessGate are documented in this file.

## [0.1.0] - 2027-01-01

### Added
- `@harnessgate/core`: deterministic offline static analysis engine, opt-in safety-guarded collector (`2 MiB` cap, `realpath` symlink/junction containment, `.git`/`node_modules` exclusion), precedence graph across 7 harnesses, deterministic rules `HG-001`..`HG-014`, offline ONNX ML/DL rules `HG-015`..`HG-018` (`BGE-small+LoRA INT8`, `RoPE+SwiGLU Res-SE-CNN`, `RoPE+RMSNorm+SwiGLU Fusion`, `RoPE+SwiGLU Permission Transformer`), untrusted inline suppression tracking, and OASIS SARIF 2.1.0 serializer.
- `@harnessgate/cli`: standalone CLI-only tool with custom ASCII logo banner, ANSI color badges (`--no-banner`, `--no-color`), `scan` (`table`, `json`, `sarif`, `--min-severity`, `--fail-on`, `--ignore-rule`, `--max-file-bytes`, `--no-inline-suppressions`, `--no-ml`), `rules` catalog, and `doctor` diagnostics with exit codes `0`/`1`/`2`.
