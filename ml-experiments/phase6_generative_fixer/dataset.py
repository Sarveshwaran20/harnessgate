from __future__ import annotations

import json
import random
import string
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Seq2SeqSample:
    src: str
    tgt: str
    family: str
    split: str


TRAIN_ADJ = [
    "user", "main", "top", "side", "mini", "live", "raw", "next", "card", "item",
    "nav", "panel", "modal", "form", "data", "cfg", "app", "core", "view", "feed",
]
VAL_ADJ = ["profile", "alert", "toast", "grid", "draft", "badge"]
TEST_ADJ = ["sprite", "output", "status", "health", "portal", "widget", "dialog"]

NOUNS = [
    "Box", "Div", "Text", "Input", "Val", "Data", "Name", "Slug", "Key", "Url",
    "Hunger", "Display", "Body", "Line", "Query", "Config", "Token", "Secret",
]

TAGS = ["span", "b", "i", "strong", "em"]
TABLES = ["users", "orders", "items", "accounts", "sessions", "metrics", "events"]
COLS = ["id", "email", "slug", "username", "order_id", "tenant_id"]
PREFIXES = ["SYS.", "APP.", "STATUS: ", "LABEL: ", "MSG: ", "ERR: ", "VAL: "]


def _rand_ident(rng: random.Random, adj_pool: list[str], extra_num: bool = True, allow_random_chars: bool = False) -> str:
    if allow_random_chars and rng.random() < 0.45:
        head = "".join(rng.choice(string.ascii_lowercase) for _ in range(rng.randint(3, 7)))
        tail = rng.choice(string.ascii_uppercase) + "".join(
            rng.choice(string.ascii_lowercase + string.digits) for _ in range(rng.randint(2, 6))
        )
        return f"{head}{tail}"
    a = rng.choice(adj_pool)
    n = rng.choice(NOUNS)
    if rng.random() < 0.35 and extra_num:
        return f"{a}{n}{rng.randint(1, 99)}"
    return f"{a}{n}"


def _rand_prefix(rng: random.Random, allow_random: bool = False) -> str:
    if allow_random and rng.random() < 0.35:
        w = "".join(rng.choice(string.ascii_uppercase) for _ in range(rng.randint(3, 6)))
        sep = rng.choice([".", ": ", " - "])
        w2 = "".join(rng.choice(string.ascii_uppercase) for _ in range(rng.randint(3, 6)))
        return f"{w}{sep}{w2}: " if sep == "." else f"{w}{sep}"
    return rng.choice(PREFIXES)


def _rand_token(rng: random.Random, length: int = 20) -> str:
    chars = string.ascii_letters + string.digits
    return "".join(rng.choice(chars) for _ in range(length))


def _make_sample(rng: random.Random, family: str, adj_pool: list[str], is_train: bool = False) -> tuple[str, str]:
    el = _rand_ident(rng, adj_pool, allow_random_chars=is_train)
    v = _rand_ident(rng, adj_pool, allow_random_chars=is_train)
    col = rng.choice(COLS)
    tbl = rng.choice(TABLES)
    semi = ";" if rng.random() < 0.85 else ""

    if family == "innerhtml_empty":
        q = rng.choice(['""', "''"])
        if rng.random() < 0.45:
            src = f"fix:HG-019||if ({el}) {el}.innerHTML = {q}{semi}"
            tgt = f"if ({el}) {el}.textContent = {q}{semi}"
        else:
            src = f"fix:HG-019||{el}.innerHTML = {q}{semi}"
            tgt = f"{el}.textContent = {q}{semi}"
        return src, tgt

    if family == "innerhtml_var":
        src = f"fix:HG-019||{el}.innerHTML = {v}{semi}"
        tgt = f"{el}.textContent = {v}{semi}"
        return src, tgt

    if family == "innerhtml_tag_tpl":
        tag = rng.choice(TAGS)
        pref = _rand_prefix(rng, allow_random=is_train)
        unit = rng.choice(["%", "ms", "", " pts"])
        src = f"fix:HG-019||{el}.innerHTML = `{pref}<{tag}>${{{v}}}{unit}</{tag}>`{semi}"
        tgt = f"{el}.textContent = `{pref}${{{v}}}{unit}`{semi}"
        return src, tgt

    if family == "eval_parse":
        if rng.random() < 0.5:
            src = f"fix:HG-019||const {el} = eval({v}){semi}"
            tgt = f"const {el} = JSON.parse({v}){semi}"
        else:
            src = f"fix:HG-019||eval({v}){semi}"
            tgt = f"JSON.parse({v}){semi}"
        return src, tgt

    if family == "shell_flag":
        if rng.random() < 0.5:
            src = f"fix:HG-019||subprocess.run({v}, shell=True, check=True)"
            tgt = f"subprocess.run({v}, shell=False, check=True)"
        else:
            src = f"fix:HG-019||spawn({el}, [{v}], {{ shell: true }}){semi}"
            tgt = f"spawn({el}, [{v}], {{ shell: false }}){semi}"
        return src, tgt

    if family == "os_system":
        src = f"fix:HG-019||os.system({v})"
        tgt = f"subprocess.run([{v}], shell=False, check=True)"
        return src, tgt

    if family == "deser_yaml_pickle":
        if rng.random() < 0.65:
            src = f"fix:HG-019||{el} = yaml.load({v})"
            tgt = f"{el} = yaml.safe_load({v})"
        else:
            src = f"fix:HG-019||{el} = pickle.loads({v})"
            tgt = f"{el} = json.loads({v})"
        return src, tgt

    if family == "tls_restore":
        mode = rng.randrange(3)
        if mode == 0:
            src = f"fix:HG-007||fetch({v}, {{ rejectUnauthorized: false }}){semi}"
            tgt = f"fetch({v}, {{ rejectUnauthorized: true }}){semi}"
        elif mode == 1:
            src = f"fix:HG-019||requests.get({v}, verify=False)"
            tgt = f"requests.get({v}, verify=True)"
        else:
            src = "fix:HG-007||NODE_TLS_REJECT_UNAUTHORIZED=0"
            tgt = "NODE_TLS_REJECT_UNAUTHORIZED=1"
        return src, tgt

    if family == "sql_param":
        if rng.random() < 0.55:
            src = f"fix:HG-019||{el}.query(`SELECT * FROM {tbl} WHERE {col} = ${{{v}}}`){semi}"
            tgt = f'{el}.query("SELECT * FROM {tbl} WHERE {col} = ?", [{v}]){semi}'
        else:
            src = f'fix:HG-019||{el}.execute(f"SELECT * FROM {tbl} WHERE {col} = {{{v}}}")'
            tgt = f'{el}.execute("SELECT * FROM {tbl} WHERE {col} = %s", ({v},))'
        return src, tgt

    if family == "secret_fallback":
        env_key = v.upper()
        lit = _rand_token(rng, 10)
        if rng.random() < 0.55:
            src = f'fix:HG-019||const {el} = process.env.{env_key} || "{lit}"{semi}'
            tgt = f"const {el} = process.env.{env_key}{semi}"
        else:
            src = f"fix:HG-019||{env_key}=sk-proj-{_rand_token(rng, 18)}"
            tgt = f"{env_key}=${{{env_key}}}"
        return src, tgt

    if family == "db_uri":
        pw = _rand_token(rng, 10)
        src = f'fix:HG-019||const {el} = "postgres://admin:{pw}@db.example.invalid:5432/{tbl}"{semi}'
        tgt = f"const {el} = process.env.DATABASE_URL{semi}"
        return src, tgt

    if family == "cors_origin":
        if rng.random() < 0.5:
            src = f'fix:HG-019||app.use(cors({{ origin: "*" }})){semi}'
            tgt = f"app.use(cors({{ origin: process.env.ALLOWED_ORIGIN }})){semi}"
        else:
            src = "fix:HG-019||allow_origins=[\"*\"]"
            tgt = 'allow_origins=[os.environ["ALLOWED_ORIGIN"]]'
        return src, tgt

    if family == "strip_unicode":
        ch1 = rng.choice(["\u202E", "\u202C", "\u200B", "\u200D", "\u2066", "\u2069", "\uE0069"])
        ch2 = rng.choice(["\u202C", "\u202E", "\u200B", "\u2069", ch1])
        w1 = el if rng.random() < 0.5 else "".join(rng.choice(string.ascii_lowercase) for _ in range(rng.randint(3, 8))).capitalize()
        w2 = v if rng.random() < 0.5 else "".join(rng.choice(string.ascii_lowercase) for _ in range(rng.randint(3, 8)))
        w3 = "".join(rng.choice(string.ascii_lowercase) for _ in range(rng.randint(3, 6)))
        shape = rng.randrange(4)
        if shape == 0:
            return f"fix:HG-003||{w1}{ch1}{w2}{ch2} {w3}", f"{w1}{w2} {w3}"
        if shape == 1:
            return f"fix:HG-003||{w1} {ch1}{w2}{ch2} {w3}", f"{w1} {w2} {w3}"
        if shape == 2:
            return f"fix:HG-003||{w1} {ch1}{w2}", f"{w1} {w2}"
        return f'fix:HG-003||"{w1} {ch1}{w2}{ch2}"', f'"{w1} {w2}"'

    if family == "harden_mcp":
        src = 'fix:HG-004||"enableAllProjectMcpServers": true'
        tgt = '"enableAllProjectMcpServers": false'
        return src, tgt

    # harden_sandbox
    sub = rng.randrange(4)
    if sub == 0:
        return 'fix:HG-018||sandbox_mode = "danger-full-access"', 'sandbox_mode = "workspace-write"'
    if sub == 1:
        return 'fix:HG-018||approval_policy = "never"', 'approval_policy = "on-request"'
    if sub == 2:
        return 'fix:HG-018||"dangerouslySkipPermissions": true', '"dangerouslySkipPermissions": false'
    return 'fix:HG-018||"Bash(*)"', '"Bash(pnpm test)"'


FAMILIES = [
    ("innerhtml_empty", 520),
    ("innerhtml_var", 520),
    ("innerhtml_tag_tpl", 720),
    ("eval_parse", 460),
    ("shell_flag", 460),
    ("os_system", 360),
    ("deser_yaml_pickle", 460),
    ("tls_restore", 420),
    ("sql_param", 540),
    ("secret_fallback", 540),
    ("db_uri", 400),
    ("cors_origin", 360),
    ("strip_unicode", 480),
    ("harden_mcp", 240),
    ("harden_sandbox", 420),
]


def build_splits(seed: int = 2031) -> tuple[list[Seq2SeqSample], list[Seq2SeqSample], list[Seq2SeqSample]]:
    rng = random.Random(seed)
    tr: list[Seq2SeqSample] = []
    va: list[Seq2SeqSample] = []
    te: list[Seq2SeqSample] = []
    seen_all: set[str] = set()

    for fam, total in FAMILIES:
        n_tr = int(total * 0.72)
        n_va = int(total * 0.14)
        n_te = total - n_tr - n_va

        for split_name, pool, target_n, bucket in [
            ("train", TRAIN_ADJ, n_tr, tr),
            ("val", VAL_ADJ, n_va, va),
            ("test", TEST_ADJ, n_te, te),
        ]:
            attempts = 0
            while len([x for x in bucket if x.family == fam]) < target_n and attempts < target_n * 20:
                attempts += 1
                src, tgt = _make_sample(rng, fam, pool, is_train=(split_name == "train"))
                if src in seen_all and fam not in ("harden_mcp", "harden_sandbox", "tls_restore"):
                    continue
                seen_all.add(src)
                bucket.append(Seq2SeqSample(src=src, tgt=tgt, family=fam, split=split_name))

    rng.shuffle(tr)
    rng.shuffle(va)
    rng.shuffle(te)
    return tr, va, te


def save_splits(base_dir: Path) -> tuple[list[Seq2SeqSample], list[Seq2SeqSample], list[Seq2SeqSample]]:
    tr, va, te = build_splits()
    data_dir = base_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    for name, items in [("train.jsonl", tr), ("val.jsonl", va), ("test.jsonl", te)]:
        with (data_dir / name).open("w", encoding="utf-8") as fh:
            for item in items:
                fh.write(json.dumps({"src": item.src, "tgt": item.tgt, "family": item.family}, ensure_ascii=False) + "\n")
    return tr, va, te


if __name__ == "__main__":
    tr, va, te = save_splits(Path(__file__).resolve().parent)
    print(f"Phase 6 Seq2Seq dataset ready: train={len(tr)}, val={len(va)}, test={len(te)}")
