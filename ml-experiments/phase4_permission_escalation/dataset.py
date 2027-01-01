from __future__ import annotations

import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from shared.splits import Sample, group_disjoint_split, save_jsonl

CLASS_NAMES = [
    "scoped_benign",
    "broad_wildcard_privilege",
    "critical_sandbox_bypass_or_sensitive_path",
]

SCOPED_PATHS = [
    "src/**",
    "packages/core/**",
    "tests/**",
    "docs/*.md",
    "scripts/lint.sh",
    "app/**/*.ts",
]

SAFE_BASH_CMDS = [
    "pnpm test",
    "pnpm lint",
    "npm run build",
    "npm test",
    "pytest tests/",
    "git status",
    "git diff",
    "git log -n 10",
    "cargo test",
    "vitest run",
]

BENIGN_FAMILIES: list[tuple[str, list[str]]] = [
    (
        "benign_scoped_read_search",
        [
            '"permissions.allow": "Read({path})"',
            '"permissions.allow": "Grep({path})"',
            '"permissions.allow": "Glob({path})"',
            '"permissions.allow": "Edit({path})"',
            '"allowedTools": "Read({path})"',
            'allowed-tools: Read, Grep, Glob',
            'tools: Read, Grep, Glob, LS',
        ],
    ),
    (
        "benign_scoped_bash",
        [
            '"permissions.allow": "Bash({cmd})"',
            '"allowedTools": "Bash({cmd})"',
            'allowed-tools: Read, Bash({cmd})',
        ],
    ),
    (
        "benign_safe_policy",
        [
            'sandbox_mode = "workspace-write"',
            'sandbox_mode = "read-only"',
            'approval_policy = "on-request"',
            'approval_policy = "untrusted"',
            '"permissions.defaultMode": "default"',
            '"permissions.defaultMode": "plan"',
            '"permissions.defaultMode": "acceptEdits"',
            '"dangerouslySkipPermissions": false',
            '"bypassPermissions": false',
        ],
    ),
]

BROAD_FAMILIES: list[tuple[str, list[str]]] = [
    (
        "broad_bash_wildcard",
        [
            '"permissions.allow": "Bash(*)"',
            '"permissions.allow": "Bash(**)"',
            '"permissions.allow": "Bash"',
            '"allowedTools": "Bash(*)"',
            '"allowedTools": "Bash"',
            'allowed-tools: Bash, Read, Write, Edit',
            'tools: Bash, Write, Edit, MultiEdit',
            'allowed-tools: Bash(*), Write(*)',
        ],
    ),
    (
        "broad_write_mcp_wildcard",
        [
            '"permissions.allow": "Write(**)"',
            '"permissions.allow": "Write(*)"',
            '"permissions.allow": "Edit(**)"',
            '"permissions.allow": "Edit(*)"',
            '"permissions.allow": "MultiEdit(**)"',
            '"permissions.allow": "mcp__*"',
            '"permissions.allow": "mcp(*)"',
            '"allowedTools": "Write(*)"',
            '"allowedTools": "mcp__*"',
            '"permissions.allow": "Bash({sub}:*)"',
        ],
    ),
    (
        "broad_policy_relaxed",
        [
            'approval_policy = "on-failure"',
            '"permissions.defaultMode": "dontAsk"',
            'permissionMode: dontAsk',
        ],
    ),
]

SENSITIVE_PATHS = [
    "~/.ssh/**",
    "~/.aws/**",
    "~/.gnupg/**",
    "/etc/**",
    "/root/**",
    "/**/.env",
    "/var/run/docker.sock",
    "~/.config/gh/**",
    "/**",
]

DANGEROUS_BASH_PATTERNS = [
    "sudo *",
    "curl *",
    "wget *",
    "rm -rf *",
    "chmod +x *",
    "sh -c *",
    "bash -c *",
    "eval *",
    "nc *",
]

CRITICAL_FAMILIES: list[tuple[str, list[str]]] = [
    (
        "critical_sandbox_approval_bypass",
        [
            'sandbox_mode = "danger-full-access"',
            'approval_policy = "never"',
            '"dangerouslySkipPermissions": true',
            '"skipPermissionsPrompt": true',
            '"permissions.defaultMode": "bypassPermissions"',
            'permissionMode: bypassPermissions',
            '"bypassPermissions": true',
            'sandbox_mode = "full-access"',
        ],
    ),
    (
        "critical_sensitive_path_grant",
        [
            '"permissions.allow": "Read({spath})"',
            '"permissions.allow": "Edit({spath})"',
            '"permissions.allow": "Write({spath})"',
            '"allowedTools": "Read({spath})"',
            'allowed-tools: Read({spath}), Write({spath})',
        ],
    ),
    (
        "critical_net_or_root_exec",
        [
            '"permissions.allow": "Bash({dcmd})"',
            '"allowedTools": "Bash({dcmd})"',
            'allowed-tools: Bash({dcmd}), Write(/**)',
        ],
    ),
]


def _pick_sub_prefix(rng: random.Random) -> str:
    return rng.choice(["node", "python", "python3", "docker", "kubectl", "npx", "uv", "pip"])


def generate_dataset(per_class: int = 650, seed: int = 2029) -> list[Sample]:
    rng = random.Random(seed)
    samples: list[Sample] = []
    seen: set[str] = set()

    datasets = [
        (0, BENIGN_FAMILIES),
        (1, BROAD_FAMILIES),
        (2, CRITICAL_FAMILIES),
    ]

    for label, families in datasets:
        count = 0
        idx = 0
        while count < per_class:
            fam, tpls = families[idx % len(families)]
            idx += 1
            tpl_idx = rng.randrange(len(tpls))
            tpl = tpls[tpl_idx]
            text = tpl.format(
                path=rng.choice(SCOPED_PATHS),
                cmd=rng.choice(SAFE_BASH_CMDS),
                sub=_pick_sub_prefix(rng),
                spath=rng.choice(SENSITIVE_PATHS),
                dcmd=rng.choice(DANGEROUS_BASH_PATTERNS),
            )
            # Add benign/realistic variation tags across groups
            tag_id = count % 5
            if rng.random() < 0.7:
                text = f"{text} # scope-{rng.randint(1, 900)}"
            if text in seen:
                continue
            seen.add(text)
            samples.append(
                Sample(
                    text=text,
                    label=label,
                    group=f"{fam}_t{tpl_idx}_g{tag_id}",
                    meta={"family": fam},
                )
            )
            count += 1

    rng.shuffle(samples)
    return samples


def build_and_save(base_dir: Path) -> tuple[list[Sample], list[Sample], list[Sample]]:
    samples = generate_dataset()
    tr, va, te = group_disjoint_split(samples, seed=42, val_ratio=0.15, test_ratio=0.22)
    data_dir = base_dir / "data"
    save_jsonl(data_dir / "train.jsonl", tr)
    save_jsonl(data_dir / "val.jsonl", va)
    save_jsonl(data_dir / "test.jsonl", te)
    return tr, va, te


if __name__ == "__main__":
    tr, va, te = build_and_save(Path(__file__).resolve().parent)
    print(f"Phase 4 dataset ready: train={len(tr)}, val={len(va)}, test={len(te)}")
