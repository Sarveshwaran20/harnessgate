from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

from sklearn.model_selection import GroupShuffleSplit


@dataclass(frozen=True)
class Sample:
    text: str
    label: int
    group: str
    meta: dict[str, object]


def group_disjoint_split(
    samples: list[Sample],
    seed: int = 42,
    val_ratio: float = 0.15,
    test_ratio: float = 0.20,
) -> tuple[list[Sample], list[Sample], list[Sample]]:
    groups = [s.group for s in samples]
    indices = list(range(len(samples)))

    gss_test = GroupShuffleSplit(n_splits=1, test_size=test_ratio, random_state=seed)
    train_val_idx, test_idx = next(gss_test.split(indices, groups=groups))

    train_val_samples = [samples[i] for i in train_val_idx]
    test_samples = [samples[i] for i in test_idx]

    adj_val_ratio = val_ratio / (1.0 - test_ratio)
    gss_val = GroupShuffleSplit(n_splits=1, test_size=adj_val_ratio, random_state=seed + 1)
    tr_idx, va_idx = next(
        gss_val.split(
            list(range(len(train_val_samples))),
            groups=[s.group for s in train_val_samples],
        )
    )
    train_samples = [train_val_samples[i] for i in tr_idx]
    val_samples = [train_val_samples[i] for i in va_idx]

    # Strict zero-leakage checks
    train_groups = {s.group for s in train_samples}
    val_groups = {s.group for s in val_samples}
    test_groups = {s.group for s in test_samples}
    assert len(train_groups & test_groups) == 0, "Group leakage between train and test"
    assert len(val_groups & test_groups) == 0, "Group leakage between val and test"
    assert len(train_groups & val_groups) == 0, "Group leakage between train and val"

    train_texts = {s.text for s in train_samples}
    test_texts = {s.text for s in test_samples}
    assert len(train_texts & test_texts) == 0, "Exact text leakage between train and test"

    return train_samples, val_samples, test_samples


def save_jsonl(path: Path, samples: Iterable[Sample]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        for s in samples:
            fh.write(
                json.dumps(
                    {
                        "text": s.text,
                        "label": s.label,
                        "group": s.group,
                        "meta": s.meta,
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )
