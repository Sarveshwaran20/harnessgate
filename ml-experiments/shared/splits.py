from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

from sklearn.model_selection import StratifiedGroupKFold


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
    del val_ratio, test_ratio  # 5-fold stratified group split yields ~60% train / 20% val / 20% test
    labels = [s.label for s in samples]
    groups = [s.group for s in samples]

    sgkf = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=seed)
    folds = list(sgkf.split(samples, labels, groups))

    test_idx = set(folds[0][1].tolist())
    val_idx = set(folds[1][1].tolist())

    train_samples: list[Sample] = []
    val_samples: list[Sample] = []
    test_samples: list[Sample] = []

    for i, s in enumerate(samples):
        if i in test_idx:
            test_samples.append(s)
        elif i in val_idx:
            val_samples.append(s)
        else:
            train_samples.append(s)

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
