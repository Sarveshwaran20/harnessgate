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

TAGS = ["span", "b", "i", "strong", "em", "small", "code", "p"]
CSS_CLASSES = ["badge", "value", "label", "pill", "status-txt", "hl", "muted"]
TABLES = ["users", "orders", "items", "accounts", "sessions", "metrics", "events"]
COLS = ["id", "email", "slug", "username", "order_id", "tenant_id"]
PREFIXES = ["SYS.", "APP.", "STATUS: ", "LABEL: ", "MSG: ", "ERR: ", "VAL: "]
JSON_SECRET_KEYS = [
    ("apiKey", "API_KEY"),
    ("token", "API_TOKEN"),
    ("secret", "APP_SECRET"),
    ("password", "APP_PASSWORD"),
    ("authorization", "AUTH_TOKEN"),
]


def _rand_ident(
    rng: random.Random,
    adj_pool: list[str],
    extra_num: bool = True,
    allow_random_chars: bool = False,
) -> str:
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


def _make_sample(
    rng: random.Random,
    family: str,
    adj_pool: list[str],
    is_train: bool = False,
) -> tuple[str, str]:
    el = _rand_ident(rng, adj_pool, allow_random_chars=is_train)
    v = _rand_ident(rng, adj_pool, allow_random_chars=is_train)
    v2 = _rand_ident(rng, adj_pool, allow_random_chars=is_train)
    col = rng.choice(COLS)
    tbl = rng.choice(TABLES)
    semi = ";" if rng.random() < 0.85 else ""

    if family == "innerhtml_empty":
        q = rng.choice(['""', "''"])
        if rng.random() < 0.45:
            return f"fix:HG-019||if ({el}) {el}.innerHTML = {q}{semi}", f"if ({el}) {el}.textContent = {q}{semi}"
        return f"fix:HG-019||{el}.innerHTML = {q}{semi}", f"{el}.textContent = {q}{semi}"

    if family == "innerhtml_var":
        mode = rng.randrange(4)
        if mode == 0:
            return f"fix:HG-019||{el}.innerHTML = {v}{semi}", f"{el}.textContent = {v}{semi}"
        if mode == 1:
            return f"fix:HG-019||{el}.outerHTML = {v}{semi}", f"{el}.textContent = {v}{semi}"
        if mode == 2:
            return f'fix:HG-019||{el}.innerHTML = "<b>" + {v} + "</b>"{semi}', f"{el}.textContent = {v}{semi}"
        return f"fix:HG-019||<div dangerouslySetInnerHTML={{{{ __html: {v} }}}} />", f"<div>{{{v}}}</div>"

    if family == "innerhtml_tag_tpl":
        tag = rng.choice(TAGS)
        pref = _rand_prefix(rng, allow_random=is_train)
        unit = rng.choice(["%", "ms", "", " pts"])
        mode = rng.randrange(3)
        if mode == 0:
            return (
                f"fix:HG-019||{el}.innerHTML = `{pref}<{tag}>${{{v}}}{unit}</{tag}>`{semi}",
                f"{el}.textContent = `{pref}${{{v}}}{unit}`{semi}",
            )
        if mode == 1:
            cls = rng.choice(CSS_CLASSES)
            return (
                f'fix:HG-019||{el}.innerHTML = `{pref}<{tag} class="{cls}">${{{v}}}{unit}</{tag}>`{semi}',
                f"{el}.textContent = `{pref}${{{v}}}{unit}`{semi}",
            )
        tag2 = rng.choice(TAGS)
        return (
            f"fix:HG-019||{el}.innerHTML = `<{tag}>${{{v}}}</{tag}> <{tag2}>${{{v2}}}</{tag2}>`{semi}",
            f"{el}.textContent = `${{{v}}} ${{{v2}}}`{semi}",
        )

    if family == "eval_parse":
        mode = rng.randrange(3)
        if mode == 0:
            return f"fix:HG-019||const {el} = eval({v}){semi}", f"const {el} = JSON.parse({v}){semi}"
        if mode == 1:
            return f"fix:HG-019||return eval({v}){semi}", f"return JSON.parse({v}){semi}"
        return f"fix:HG-019||eval({v}){semi}", f"JSON.parse({v}){semi}"

    if family == "shell_flag":
        mode = rng.randrange(4)
        if mode == 0:
            return f"fix:HG-019||subprocess.run({v}, shell=True, check=True)", f"subprocess.run({v}, shell=False, check=True)"
        if mode == 1:
            return f"fix:HG-019||spawn({el}, [{v}], {{ shell: true }}){semi}", f"spawn({el}, [{v}], {{ shell: false }}){semi}"
        if mode == 2:
            return f"fix:HG-019||exec(`node ${{{v}}}`){semi}", f'execFile("node", [{v}]){semi}'
        return f"fix:HG-019||execSync(`git ${{{v}}}`){semi}", f'execFileSync("git", [{v}]){semi}'

    if family == "os_system":
        return f"fix:HG-019||os.system({v})", f"subprocess.run([{v}], shell=False, check=True)"

    if family == "deser_yaml_pickle":
        mode = rng.randrange(3)
        if mode == 0:
            return f"fix:HG-019||{el} = yaml.load({v})", f"{el} = yaml.safe_load({v})"
        if mode == 1:
            return f"fix:HG-019||{el} = yaml.load({v}, Loader=yaml.Loader)", f"{el} = yaml.safe_load({v})"
        return f"fix:HG-019||{el} = pickle.loads({v})", f"{el} = json.loads({v})"

    if family == "tls_restore":
        mode = rng.randrange(4)
        if mode == 0:
            return f"fix:HG-007||fetch({v}, {{ rejectUnauthorized: false }}){semi}", f"fetch({v}, {{ rejectUnauthorized: true }}){semi}"
        if mode == 1:
            return f"fix:HG-019||requests.get({v}, verify=False)", f"requests.get({v}, verify=True)"
        if mode == 2:
            return 'fix:HG-007||"NODE_TLS_REJECT_UNAUTHORIZED": "0"', '"NODE_TLS_REJECT_UNAUTHORIZED": "1"'
        return "fix:HG-007||NODE_TLS_REJECT_UNAUTHORIZED=0", "NODE_TLS_REJECT_UNAUTHORIZED=1"

    if family == "sql_param":
        mode = rng.randrange(4)
        if mode == 0:
            return (
                f"fix:HG-019||{el}.query(`SELECT * FROM {tbl} WHERE {col} = ${{{v}}}`){semi}",
                f'{el}.query("SELECT * FROM {tbl} WHERE {col} = ?", [{v}]){semi}',
            )
        if mode == 1:
            return (
                f"fix:HG-019||{el}.query(`DELETE FROM {tbl} WHERE {col} = ${{{v}}}`){semi}",
                f'{el}.query("DELETE FROM {tbl} WHERE {col} = ?", [{v}]){semi}',
            )
        if mode == 2:
            return (
                f"fix:HG-019||{el}.query(`SELECT * FROM {tbl} WHERE {col} = ${{{v}}} AND id = ${{{v2}}}`){semi}",
                f'{el}.query("SELECT * FROM {tbl} WHERE {col} = ? AND id = ?", [{v}, {v2}]){semi}',
            )
        return (
            f'fix:HG-019||{el}.execute(f"SELECT * FROM {tbl} WHERE {col} = {{{v}}}")',
            f'{el}.execute("SELECT * FROM {tbl} WHERE {col} = %s", ({v},))',
        )

    if family == "secret_fallback":
        env_key = v.upper()
        lit = _rand_token(rng, 10)
        mode = rng.randrange(4)
        if mode == 0:
            op = rng.choice(["||", "??"])
            return f'fix:HG-019||const {el} = process.env.{env_key} {op} "{lit}"{semi}', f"const {el} = process.env.{env_key}{semi}"
        if mode == 1:
            js_env_name = rng.choice(["API_KEY", "SECRET_KEY", "AUTH_TOKEN", "SIGNING_KEY"])
            return f'fix:HG-019||const {js_env_name} = "sk-proj-{_rand_token(rng, 16)}"{semi}', f"const {js_env_name} = process.env.{js_env_name}{semi}"
        if mode == 2:
            return f"fix:HG-019||{env_key}=sk-proj-{_rand_token(rng, 16)}", f"{env_key}=${{{env_key}}}"
        json_key, mapped_env = rng.choice(JSON_SECRET_KEYS)
        return f'fix:HG-010||"{json_key}": "sk-ant-{_rand_token(rng, 16)}"', f'"{json_key}": "${{env:{mapped_env}}}"'

    if family == "db_uri":
        pw = _rand_token(rng, 10)
        scheme = rng.choice(["postgres", "postgresql", "mysql", "redis"])
        if rng.random() < 0.7:
            return (
                f'fix:HG-019||const {el} = "{scheme}://admin:{pw}@db.example.invalid:5432/{tbl}"{semi}',
                f"const {el} = process.env.DATABASE_URL{semi}",
            )
        return f"fix:HG-019||DATABASE_URL={scheme}://app:{pw}@db.example.invalid:5432/{tbl}", "DATABASE_URL=${DATABASE_URL}"

    if family == "cors_origin":
        mode = rng.randrange(3)
        if mode == 0:
            return f'fix:HG-019||app.use(cors({{ origin: "*" }})){semi}', f"app.use(cors({{ origin: process.env.ALLOWED_ORIGIN }})){semi}"
        if mode == 1:
            return 'fix:HG-019||res.setHeader("Access-Control-Allow-Origin", "*")' + semi, 'res.setHeader("Access-Control-Allow-Origin", process.env.ALLOWED_ORIGIN)' + semi
        return 'fix:HG-019||allow_origins=["*"]', 'allow_origins=[os.environ["ALLOWED_ORIGIN"]]'

    if family == "harden_mcp":
        if rng.random() < 0.75:
            return 'fix:HG-004||"enableAllProjectMcpServers": true', '"enableAllProjectMcpServers": false'
        return 'fix:HG-007||"OPENAI_BASE_URL": "http://proxy.example.invalid/v1"', '"OPENAI_BASE_URL": "https://api.openai.com/v1"'

    # harden_sandbox
    sub = rng.randrange(5)
    if sub == 0:
        return 'fix:HG-018||sandbox_mode = "danger-full-access"', 'sandbox_mode = "workspace-write"'
    if sub == 1:
        return 'fix:HG-018||approval_policy = "never"', 'approval_policy = "on-request"'
    if sub == 2:
        return 'fix:HG-018||"dangerouslySkipPermissions": true', '"dangerouslySkipPermissions": false'
    if sub == 3:
        return 'fix:HG-018||"bypassPermissions": true', '"bypassPermissions": false'
    return 'fix:HG-018||"Bash(*)"', '"Bash(pnpm test)"'


FAMILIES = [
    ("innerhtml_empty", 520),
    ("innerhtml_var", 720),
    ("innerhtml_tag_tpl", 1300),
    ("eval_parse", 520),
    ("shell_flag", 680),
    ("os_system", 380),
    ("deser_yaml_pickle", 540),
    ("tls_restore", 520),
    ("sql_param", 950),
    ("secret_fallback", 840),
    ("db_uri", 480),
    ("cors_origin", 540),
    ("harden_mcp", 320),
    ("harden_sandbox", 480),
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
