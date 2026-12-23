#!/usr/bin/env python3
"""Parity check of pipeline/import_sheet.py against the WordPress state.

1. Copies data/ to a temporary directory and runs the importer there (live Sheet CSVs, or --csv-dir), as a
   bootstrap run (no import-state.json): the result should be (nearly) a no-op, apart from coupons that arrived
   in the Sheet after the WP export (23. 12. 2026 ~11:00).
   Reports every post/term/option the importer changed, field by field.
2. Spot-checks N stores (default 30, spread over the six imports) of the importer output against
   - the WP HTML snapshot (default: ~/ai/tmp/km-cz-migrace/snapshot, meta.jsonl + html/<sha1>.html.gz):
     active coupon set, expiry (data-expire-ts), ctype (badge), code (partial-code = last 3 chars) and ordering
     (src/wp/coupons.ts mainTaxQuery: not expired first, _km_disc_rank DESC, expire ASC, date DESC, ID DESC;
     the store template splits that list into topic groups, so each group must be an ordered subsequence)
   - or, with --rest, the live WP REST API (GET only): published coupon ids per store.
data/ itself is never touched.

Usage: python3 pipeline/test_import_parity.py [--csv-dir DIR] [--stores 30] [--rest] [--keep DIR] [--now TS]
Exit code 0 = parity OK (differences only of the explained kinds), 1 = unexplained differences.
"""
import argparse
import gzip
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
from import_sheet import discount_info  # noqa: E402
DATA = ROOT / "data"
SNAP = Path(__file__).resolve().parents[3] / "tmp/km-cz-migrace/snapshot"
NO_EXPIRY = 99999999999
SNAPSHOT_NOW = 1798023600  # 2026-12-23 11:00 UTC, when the snapshot pages were fetched (11:00-12:23 CET)
STORE_PER_PAGE = 30


def load_jsonl(path):
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def run_importer(work, csv_dir, now):
    cmd = [sys.executable, str(ROOT / "pipeline" / "import_sheet.py"), "--data", str(work), "--report", str(work / "report.json")]
    if csv_dir:
        cmd += ["--csv-dir", str(csv_dir)]
    if now:
        cmd += ["--now", str(now)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write(r.stdout + r.stderr)
        raise SystemExit("importer failed (exit %d)" % r.returncode)
    return r.stdout, json.loads((work / "report.json").read_text(encoding="utf-8"))


# ---------------------------------------------------------------- 1. data diff

def diff_data(work):
    out = {"posts": [], "terms": [], "options": [], "new_posts": [], "new_terms": [], "deleted_posts": [], "deleted_terms": []}
    a = {p["id"]: p for p in load_jsonl(DATA / "posts-coupon.jsonl")}
    b = {p["id"]: p for p in load_jsonl(work / "posts-coupon.jsonl")}
    for pid in sorted(set(a) | set(b)):
        if pid not in b:
            out["deleted_posts"].append(pid)
        elif pid not in a:
            out["new_posts"].append((pid, b[pid]["ext_id"], b[pid]["title"]))
        elif a[pid] != b[pid]:
            fields = []
            for k in sorted(set(a[pid]) | set(b[pid])):
                if k == "meta":
                    fields += ["meta.%s" % m for m in sorted(set(a[pid]["meta"]) | set(b[pid]["meta"]))
                               if a[pid]["meta"].get(m) != b[pid]["meta"].get(m)]
                elif k == "cdata":
                    ca, cb = a[pid].get("cdata") or {}, b[pid].get("cdata") or {}
                    fields += ["cdata.%s" % m for m in sorted(set(ca) | set(cb)) if ca.get(m) != cb.get(m)]
                elif a[pid].get(k) != b[pid].get(k):
                    fields.append(k)
            out["posts"].append((pid, a[pid]["ext_id"], fields, a[pid], b[pid]))
    ta = {t["id"]: t for t in load_jsonl(DATA / "terms.jsonl")}
    tb = {t["id"]: t for t in load_jsonl(work / "terms.jsonl")}
    for tid in sorted(set(ta) | set(tb)):
        if tid not in tb:
            out["deleted_terms"].append(tid)
        elif tid not in ta:
            out["new_terms"].append((tid, tb[tid]["tax"], tb[tid]["name"]))
        elif ta[tid] != tb[tid]:
            fields = [k for k in sorted(set(ta[tid]) | set(tb[tid])) if k != "meta" and ta[tid].get(k) != tb[tid].get(k)]
            fields += ["meta.%s" % m for m in sorted(set(ta[tid]["meta"]) | set(tb[tid]["meta"]))
                       if ta[tid]["meta"].get(m) != tb[tid]["meta"].get(m)]
            out["terms"].append((tid, ta[tid]["name"], fields))
    oa = json.loads((DATA / "options.json").read_text(encoding="utf-8"))
    ob = json.loads((work / "options.json").read_text(encoding="utf-8"))
    for k in sorted(set(oa) | set(ob)):
        if oa.get(k) != ob.get(k):
            detail = ""
            if k == "km_feed_live_ids":
                ch = []
                for imp in sorted(set(oa[k]) | set(ob[k])):
                    x, y = oa[k].get(imp), ob[k].get(imp)
                    if x == y:
                        continue
                    if isinstance(x, dict) and isinstance(y, dict):
                        ch.append("import %s: %s" % (imp, ", ".join("store %s %s->%s" % (t, x.get(t), y.get(t))
                                                                     for t in sorted(set(x) | set(y), key=int) if x.get(t) != y.get(t))))
                    else:
                        ch.append("import %s: %s" % (imp, "ids +%d -%d" % (len(set(y or []) - set(x or [])), len(set(x or []) - set(y or [])))))
                detail = "; ".join(ch)
            out["options"].append((k, detail))
    # byte identity of untouched rows
    la = (DATA / "posts-coupon.jsonl").read_text(encoding="utf-8").splitlines()
    lb = (work / "posts-coupon.jsonl").read_text(encoding="utf-8").splitlines()
    out["lines_changed"] = sum(1 for x, y in zip(la, lb) if x != y) + abs(len(la) - len(lb))
    out["data_files_changed"] = sorted(f.name for f in DATA.iterdir() if f.is_file() and (work / f.name).exists()
                                       and (work / f.name).read_bytes() != f.read_bytes())
    return out


def explain_post_change(fields, a, b):
    """Known, expected reasons for a post change in a bootstrap run."""
    if set(fields) <= {"cdata.expire"}:
        return "feed expiry changed in the Sheet after the WP sync (or feed-missing)"
    if set(fields) <= {"date", "date_gmt", "modified", "modified_gmt", "title", "content", "tt", "meta.coupon_code", "meta.coupon_url",
                       "meta.coupon_affiliate", "meta._km_disc_rank", "cdata.ctype", "cdata.expire", "status", "slug"}:
        return "row changed in the Sheet after the export (re-import)"
    return None


# ---------------------------------------------------------------- 2. store spot-check

class Site:
    def __init__(self, d):
        self.posts = load_jsonl(d / "posts-coupon.jsonl")
        self.terms = {t["id"]: t for t in load_jsonl(d / "terms.jsonl")}
        self.by_tt = {t["tt"]: t for t in self.terms.values()}
        self.store_posts = defaultdict(list)
        for p in self.posts:
            for tt in p["tt"]:
                t = self.by_tt.get(tt)
                if t and t["tax"] == "coupon-store":
                    self.store_posts[t["id"]].append(p)

    @staticmethod
    def expire(p):
        e = (p.get("cdata") or {}).get("expire")
        return 0 if e in (None, "") else int(e)

    def main_query(self, term_id, now):
        """coupons.ts mainTaxQuery for a coupon-store term."""
        out = []
        for p in self.store_posts.get(term_id, []):
            if p["status"] != "publish" or not p.get("cdata"):
                continue
            e = self.expire(p)
            if 0 < e < NO_EXPIRY and e < now:
                continue
            out.append(p)

        def key(p):
            e = self.expire(p)
            return (1 if e < now else 0, -int(p["meta"].get("_km_disc_rank") or 0), e,
                    tuple(-ord(c) for c in p["date"]), -p["id"])
        return sorted(out, key=key)


ITEM_RE = re.compile(r'<div class="km-coupon-list-item( [^"]*)?" data-km-id="(\d+)" data-km-store="([^"]*)">(.*?)\n</div>', re.S)


def parse_store_html(html, slug):
    main = html.split('<section class="km-expired-section">')[0]
    groups = []
    for chunk in main.split('<div class="km-coupon-list">')[1:]:
        ids = []
        for m in ITEM_RE.finditer(chunk.split('<div class="km-coupon-list">')[0]):
            cls, cid, store, body = m.groups()
            if store != slug or "km-coupon-expired" in (cls or ""):
                continue
            badge = re.search(r'km-badge km-badge-(code|deal)">([^<]*)<', body)
            exp = re.search(r'data-expire-ts="(\d+)"', body)
            partial = re.search(r'<span class="partial-code">([^<]*)</span>', body)
            ids.append({"id": int(cid), "badge": badge.group(2) if badge else None,
                        "expire": int(exp.group(1)) if exp else None, "partial": partial.group(1) if partial else None})
        if ids:
            groups.append(ids)
    return groups


def snapshot_pages(meta, slug):
    pages = {}
    for r in meta.get(slug, []):
        m = re.match(r"^/shop/%s/(?:page/(\d+)/)?$" % re.escape(slug), r["path"])
        if m and r.get("status") == 200 and r.get("html"):
            pages[int(m.group(1) or 1)] = r["html"]
    return pages


def display_key(p):
    """kuponmat_v2_sort_by_discount key without the index (title suffix ' na <store>' does not change it)."""
    d = discount_info(p["title"])
    hc = 1 if str(p["meta"].get("coupon_code") or "").strip() else 0
    hd = 1 if d["pct"] > 0 or d["czk"] > 0 else 0
    tier = 0 if d["czk"] > 0 else 1 if d["pct"] > 0 and not d["upto"] else 2 if d["pct"] > 0 else 3
    return (-hc, -hd, tier, -d["czk"], -d["pct"])


def topic(p):
    """kuponmat_v2_coupon_group (small groups are appended to 'ostatni', so only same-topic neighbours are comparable)."""
    if str(p["meta"].get("coupon_code") or "").strip():
        return "kody"
    d = discount_info(p["title"])
    if d["pct"] > 0 or d["czk"] > 0:
        return "slevy"
    t = p["title"].lower()
    for name, rx in (("doprava", r"doprav|poštovn|postovn|výdejn|vydejn|osobní odběr|osobni odber"),
                     ("newsletter", r"newsletter|odběr novinek|odber novinek|první nákup|prvni nakup|registrac|uvítac|uvitac"),
                     ("klub", r"klub|věrnost|vernost|bonus|body\b|program|cashback|karta|členstv|clenstv"),
                     ("vraceni", r"vrácení|vraceni|vrátit|reklamac|záruk|zaruk|výměn|vymen"),
                     ("splatky", r"splátk|splatk|na splátky|platb|poukaz|dárkov|darkov"),
                     ("vyprodej", r"výprodej|vyprodej|outlet|doprodej|akce|sleva|slevy|bazar|rozbalen")):
        if re.search(rx, t):
            return name
    return "ostatni"


def badge_of(p):
    ct = str((p.get("cdata") or {}).get("ctype") or "")
    return {"1": "Kód", "2": "Kupón", "3": "Sleva"}.get(ct)


def pick_stores(site, n, available):
    """n stores spread over the imports (the import that supplies most of a store's coupons), deterministic."""
    by_job = defaultdict(list)
    for tid, plist in site.store_posts.items():
        t = site.terms[tid]
        if t["slug"] not in available:
            continue
        live = [p for p in plist if p["status"] == "publish"]
        if not live:
            continue
        job = Counter(p.get("import_id") or "-" for p in live).most_common(1)[0][0]
        by_job[job].append((hashlib.sha1(t["slug"].encode()).hexdigest(), tid))
    jobs = sorted(by_job)
    out, i = [], 0
    while len(out) < n and any(by_job.values()):
        j = jobs[i % len(jobs)]
        if by_job[j]:
            by_job[j].sort()
            out.append(by_job[j].pop(0)[1])
        i += 1
    return out


def spot_check(site, n, now, use_rest):
    meta = defaultdict(list)
    for line in open(SNAP / "meta.jsonl", encoding="utf-8"):
        r = json.loads(line)
        m = re.match(r"^/shop/([^/]+)/", r["path"])
        if m:
            meta[m.group(1)].append(r)
    results = []
    for tid in pick_stores(site, n, set(meta)):
        t = site.terms[tid]
        slug = t["slug"]
        exp = site.main_query(tid, now)
        res = {"store": slug, "term": tid, "expected": len(exp), "problems": []}
        if use_rest:
            import requests
            got, page = set(), 1
            while True:
                r = requests.get("https://kuponmat.cz/wp-json/wp/v2/coupon", params={"coupon-store": tid, "per_page": 100, "page": page,
                                                                                    "_fields": "id"}, timeout=30)
                if r.status_code == 400:
                    break
                r.raise_for_status()
                got |= {x["id"] for x in r.json()}
                if page >= int(r.headers.get("X-WP-TotalPages", "1")):
                    break
                page += 1
            published = {p["id"] for p in site.store_posts[tid] if p["status"] == "publish"}
            if got != published:
                res["problems"].append("REST published set differs: only WP %s, only import %s" % (sorted(got - published)[:10], sorted(published - got)[:10]))
            results.append(res)
            continue
        pages = snapshot_pages(meta, slug)
        html_groups = []
        for pg in sorted(pages):
            html = gzip.open(SNAP / "html" / (pages[pg] + ".html.gz")).read().decode("utf-8")
            html_groups += parse_store_html(html, slug)
        if not pages:   # e.g. a store merged away (301 via km_store_slug_redirects) after the snapshot
            res["skipped"] = "no snapshot page"
            results.append(res)
            continue
        covered = set(range(1, max(pages) + 1)) <= set(pages)
        exp_ids = [p["id"] for p in exp]
        if covered and len(pages) * STORE_PER_PAGE < len(exp_ids):
            exp_ids = exp_ids[:len(pages) * STORE_PER_PAGE]
        got_ids = [c["id"] for g in html_groups for c in g]
        res["html"] = len(got_ids)
        if set(got_ids) != set(exp_ids) and covered:
            res["problems"].append("active set: only WP %s, only import %s" % (sorted(set(got_ids) - set(exp_ids)), sorted(set(exp_ids) - set(got_ids))))
        # the store template re-sorts the main list with the stable kuponmat_v2_sort_by_discount (codes, Kč, %, rest)
        # and splits it into topic groups: inside a group, coupons with the same discount key keep the main order
        pos = {pid: i for i, pid in enumerate(p["id"] for p in exp)}
        byid = {p["id"]: p for p in exp}
        for g in html_groups:
            seq = [((display_key(byid[c["id"]]), topic(byid[c["id"]])), pos[c["id"]]) for c in g if c["id"] in pos]
            for x, y in zip(seq, seq[1:]):
                if x[0] == y[0] and x[1] > y[1]:
                    res["problems"].append("order within group differs: WP %s, import %s"
                                           % ([c["id"] for c in g], [p["id"] for p in exp if p["id"] in {c["id"] for c in g}]))
                    break
        for g in html_groups:
            for c in g:
                p = byid.get(c["id"])
                if not p:
                    continue
                e = Site.expire(p)
                want_exp = e if 0 < e < NO_EXPIRY else None
                if c["expire"] != want_exp:
                    res["problems"].append("expire %d: WP %s, import %s" % (p["id"], c["expire"], want_exp))
                if c["badge"] not in (None, "Bonus") and c["badge"] != badge_of(p):
                    res["problems"].append("ctype %d: WP badge %s, import ctype %s" % (p["id"], c["badge"], (p.get("cdata") or {}).get("ctype")))
                code = str(p["meta"].get("coupon_code") or "")
                if c["partial"] is not None:
                    want = code[-3:] if code not in ("", "0") else "..."
                    if c["partial"] != want:
                        res["problems"].append("code %d: WP …%s, import …%s" % (p["id"], c["partial"], want))
        results.append(res)
    return results


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--csv-dir", help="use saved CSVs (1.csv..6.csv) instead of fetching the Sheet")
    ap.add_argument("--stores", type=int, default=30)
    ap.add_argument("--rest", action="store_true", help="compare with the live WP REST API instead of the snapshot (GET only)")
    ap.add_argument("--now", type=int, help="importer clock (default: real time)")
    ap.add_argument("--keep", help="keep the importer output in this directory")
    a = ap.parse_args()

    tmp = Path(a.keep) if a.keep else Path(tempfile.mkdtemp(prefix="km-import-parity-"))
    if tmp.exists():
        shutil.rmtree(tmp)
    shutil.copytree(DATA, tmp, ignore=shutil.ignore_patterns("import-state.json"))
    try:
        t0 = time.time()
        stdout, report = run_importer(tmp, a.csv_dir, a.now)
        print("== importer (bootstrap run on a copy, %.1f s)" % (time.time() - t0))
        print("\n".join("   " + line for line in stdout.splitlines()[:16]))

        d = diff_data(tmp)
        print("\n== differences vs WP state (data/)")
        unexplained = 0
        print("   posts changed %d, new %d, deleted %d; terms changed %d, new %d, deleted %d; coupon lines changed %d; files changed %s"
              % (len(d["posts"]), len(d["new_posts"]), len(d["deleted_posts"]), len(d["terms"]), len(d["new_terms"]),
                 len(d["deleted_terms"]), d["lines_changed"], d["data_files_changed"]))
        for pid, ext, fields, pa, pb in d["posts"]:
            why = explain_post_change(fields, pa, pb)
            unexplained += why is None
            print("   post %d %s: %s%s" % (pid, ext, ",".join(fields), "  [%s]" % why if why else "  [UNEXPLAINED]"))
        for x in d["new_posts"]:
            print("   new post %d %s %r  [arrived in the Sheet after the export]" % x)
        for x in d["new_terms"]:
            print("   new term %d %s %r" % x)
        for x in d["terms"]:
            print("   term %d %r: %s" % (x[0], x[1], ",".join(x[2])))
            unexplained += not set(x[2]) <= {"count", "meta.store_url", "meta._km_disc_rank"}
        for pid in d["deleted_posts"]:
            print("   deleted post %d  [UNEXPLAINED unless removed-on-request store]" % pid)
            unexplained += 1
        for k, detail in d["options"]:
            print("   option %s changed %s" % (k, detail))
        kept = report["events"].get("bootstrap_kept", [])
        print("   bootstrap_kept: %d job-6 rows differ from WP but were not re-imported by WP either (WP-side edits)" % len(kept))

        snap_now = a.now or SNAPSHOT_NOW
        print("\n== store spot-check (%d stores, %s, clock %s)" % (a.stores, "live REST API" if a.rest else "snapshot", time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime(snap_now))))
        site = Site(tmp)
        res = spot_check(site, a.stores, snap_now, a.rest)
        bad = 0
        for r in res:
            status = "SKIP" if r.get("skipped") else "OK" if not r["problems"] else "DIFF"
            bad += bool(r["problems"])
            print("   %-4s %-32s expected %3d html %s" % (status, r["store"], r["expected"], r.get("html", "-")))
            for p in r["problems"][:6]:
                print("          " + p)
        print("\n== result: %d unexplained data differences, %d/%d stores differ" % (unexplained, bad, len(res)))
        return 1 if unexplained or bad else 0
    finally:
        if not a.keep:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
