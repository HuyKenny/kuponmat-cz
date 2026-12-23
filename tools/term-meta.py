#!/usr/bin/env python3
"""Read / write store (term) meta and site options in data/ — the WordPress-free replacement for km-run-php.py writes.

    python3 tools/term-meta.py get-meta  <term slug> [key]
    python3 tools/term-meta.py set-meta  <term slug> <key> <json value|string> [--tax coupon-store]
    python3 tools/term-meta.py get-opt   <option>
    python3 tools/term-meta.py set-opt   <option> <json value>

Every write keeps the previous value next to it (meta `_km_prev_<key>_<YYYYMMDD>` / option `<option>_prev_<YYYYMMDD>`),
like the WP scripts did, and keeps the exact serialisation the importer uses (terms: compact, sorted keys; options:
indent=1, sorted keys), so git diffs stay one line per term. Commit + push → site.yml builds and deploys.
"""
import datetime as dt
import json
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
STAMP = dt.date.today().strftime("%Y%m%d")


def _val(s: str):
    try:
        return json.loads(s)
    except json.JSONDecodeError:
        return s


def load_terms():
    lines = (DATA / "terms.jsonl").read_text(encoding="utf-8").splitlines()
    return lines, [json.loads(l) for l in lines]


def save_terms(lines):
    tmp = DATA / "terms.jsonl.tmp"
    tmp.write_text("\n".join(lines) + "\n", encoding="utf-8")
    tmp.replace(DATA / "terms.jsonl")


def set_meta(slug: str, key: str, value, tax: str = "coupon-store") -> bool:
    lines, terms = load_terms()
    for i, t in enumerate(terms):
        if t["tax"] == tax and t["slug"] == slug:
            old = t["meta"].get(key)
            if old == value:
                return False
            if old is not None:
                t["meta"][f"_km_prev_{key}_{STAMP}"] = old
            if value is None:
                t["meta"].pop(key, None)
            else:
                t["meta"][key] = value
            lines[i] = json.dumps(t, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
            save_terms(lines)
            return True
    raise SystemExit(f"term {tax}/{slug} not found")


def get_opts():
    return json.loads((DATA / "options.json").read_text(encoding="utf-8"))


def set_opt(name: str, value) -> bool:
    o = get_opts()
    if o.get(name) == value:
        return False
    if name in o:
        o[f"{name}_prev_{STAMP}"] = o[name]
    o[name] = value
    tmp = DATA / "options.json.tmp"
    tmp.write_text(json.dumps(o, ensure_ascii=False, indent=1, sort_keys=True), encoding="utf-8")
    tmp.replace(DATA / "options.json")
    return True


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        raise SystemExit(__doc__)
    tax = "coupon-store"
    if "--tax" in a:
        i = a.index("--tax"); tax = a[i + 1]; del a[i:i + 2]
    cmd = a[0]
    if cmd == "get-meta":
        t = next((t for t in load_terms()[1] if t["tax"] == tax and t["slug"] == a[1]), None)
        print(json.dumps(t["meta"].get(a[2]) if t and len(a) > 2 else (t or {}).get("meta"), ensure_ascii=False, indent=1))
    elif cmd == "set-meta":
        print("changed" if set_meta(a[1], a[2], _val(a[3]), tax) else "unchanged")
    elif cmd == "get-opt":
        print(json.dumps(get_opts().get(a[1]), ensure_ascii=False, indent=1))
    elif cmd == "set-opt":
        print("changed" if set_opt(a[1], _val(a[2])) else "unchanged")
    else:
        raise SystemExit(__doc__)
