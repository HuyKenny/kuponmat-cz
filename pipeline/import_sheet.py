#!/usr/bin/env python3
"""Coupon import: Google Sheet (6 published CSV tabs) -> data/posts-coupon.jsonl + data/terms.jsonl.

Replaces the WordPress import cycle of kuponmat.cz (REST kuponmat/v1/run-imports):
  1. WP All Import Pro jobs 1-6 (pmxi_imports) with the Couponis Import add-on and the theme hooks
     (pre_insert_term duplicate-store block, created_coupon-store bucket, wp_insert_post_data / meta mojibake fix, update_*_metadata affiliate locks, pmxi_saved_post mixit guard
     and _km_disc_rank),
  2. kuponmat_sync_coupon_expiry (feed dates, feed-missing expiry with safety limits, km_feed_live_ids),
  3. kuponmat_seasonal_expiry, 4. kuponmat_store_hygiene (duplicate store merge), then term counts.
Mapping and behaviour were reverse-engineered from the WP export (see pipeline/README.md for every rule and
the few deliberate deviations). WP never deletes coupons missing from the feed (is_delete_missing = 0 in all
jobs): it expires them instead; this port does the same.

    python3 pipeline/import_sheet.py [--dry-run] [--data DIR] [--csv-dir DIR] [--save-csv DIR] [--now TS]

Stdlib + requests only. KM_DATA_DIR overrides the data directory (use a copy when testing).
"""
import argparse
import csv
import hashlib
import io
import json
import os
import re
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wp_compat import (PRAGUE, kuponmat_expiry_parse_date, kuponmat_store_name_key, km_fix_mojibake, mysql_ci,  # noqa: E402
                       sanitize_term_name, sanitize_title, wp_unique_post_slug, wp_unique_term_slug)

SHEET_ID = "1hfNXFk0e7UxWrlIBI2xVq-nvvlT1SP3Odp6q0WPK1V0"
PUB = ("https://docs.google.com/spreadsheets/d/e/2PACX-1vTezLWCYFXN5EmiyOdDljOzspyRBgTUu1SFjLegeWQCMEPDWrL4NRgVA"
       "-JrNdFN4b8f-a-86FisqeiG/pub?gid={}&single=true&output=csv")
# pmxi_imports id -> (tab, path, job maps coupon-category). Job 1 has no gid: Google returns the FIRST tab (= CJ).
JOBS = [
    (1, "CJ Kupóny", "https://docs.google.com/spreadsheets/d/%s/export?format=csv" % SHEET_ID, False),
    (2, "eHUB Kupóny", PUB.format(1887147007), False),
    (3, "AffiliatePort Kupóny", PUB.format(179235327), True),
    (4, "Dognet Kupóny", PUB.format(482141568), False),
    (5, "Affial Kupóny", PUB.format(1552541511), False),
    (6, "Ostatní kupóny", PUB.format(1802973085), True),
]
NO_EXPIRY = "99999999999"
POST_STATUSES = ("publish", "draft", "pending", "private")
# Sheet-side blacklist (Apps Script KM_EXCLUDED_STORES = kuponmat-ehub-sheet-sync.py EXCLUDED_STORES): substring of the
# lower-cased store name. WP relies on the Sheet being clean; here it is also an import-side guard (rows are skipped).
EXCLUDED_STORES = ("fondee", "superdry", "susenemasopelant", "exasoft", "bergam", "royalfashion", "havlikovaapoteka", "mixit")
# includes/redirect404.php km_removed_on_request_stores(): stores taken down on request (slug => redirect target)
REMOVED_ON_REQUEST = {"mixit-cz": "svetplodu-cz"}
FIN_CAT_SLUG = "pujcky-a-finance"
TRACKERS = re.compile(r"(jdoqocy|dpbolvw|kqzyfj|tkqlhce|anrdoezrs|affiliateport|ehub\.cz|dognet|affial|tradedoubler|awin|ecomailapp|sendhub)")
# inline (phrasing) markup stays inside the paragraph block; anything else (seen: <link>) -> freeform block
PHRASING = {"a", "abbr", "b", "bdi", "bdo", "br", "cite", "code", "data", "del", "dfn", "em", "i", "ins", "kbd", "mark", "q", "s",
            "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var"}
SUPP = re.compile("[\U00010000-\U0010FFFF]+")


def now_ts():
    return int(os.environ.get("KM_IMPORT_NOW") or time.time())


def clean_cell(v):
    """WP All Import cell value: every run of 4-byte UTF-8 characters (emoji, math letters) becomes one space,
    then PHP trim(). Verified on the 23. 12. 2026 export (vinisto.cz emoji titles)."""
    return SUPP.sub(" ", v or "").strip(" \t\n\r\0\x0b")


def block_content(desc):
    """post_content as WP stores imported descriptions: paragraph blocks per blank-line separated part, single
    newlines -> <br>; a description containing markup becomes one classic (freeform) block."""
    if desc == "":
        return ""
    tags = {t.lower() for t in re.findall(r"</?([A-Za-z][A-Za-z0-9]*)", desc)}
    if re.search(r"<!", desc) or tags - PHRASING:
        return "<!-- wp:freeform -->\n" + desc + "\n<!-- /wp:freeform -->"
    parts = [p for p in re.split(r"\r?\n[ \t]*\r?\n", desc) if p.strip(" \t\r\n") != ""]
    return "\n\n".join("<!-- wp:paragraph -->\n<p>" + re.sub(r"\r?\n", "<br>", p) + "</p>\n<!-- /wp:paragraph -->" for p in parts)


def htmlspecialchars(s):
    return s.replace("&", "&amp;").replace('"', "&quot;").replace("'", "&#039;").replace("<", "&lt;").replace(">", "&gt;")


# ---------------------------------------------------------------- affiliate helpers (includes/affiliate-registry.php)
_NETS = ["ehub.cz", "dpbolvw.net", "anrdoezrs.net", "kqzyfj.com", "jdoqocy.com", "tkqlhce.com", "emjcd.com", "ftjcfx.com",
         "afcyhf.com", "affiliateport.eu", "affiliateport.com", "dognet.com", "dognet.sk", "dognet.cz", "espoluprace.cz",
         "affial.com", "a_aid=637035ea64181", "tradedoubler.com", "tradedoubler.net", "awin1.com", "zenaps.com",
         "admitad.com", "lenkmio.com", "tradetracker.net", "affilmaster.com", "partnerredirectaction.do"]


def kuponmat_affiliate_network_is_tracking(url):
    """kuponmat_aff_is_tracking(): http(s) URL whose kuponmat_affiliate_network() is not BEZ-ATRIBUCE."""
    if url == "" or not re.match(r"^https?://", url, re.I):
        return False
    u = url.lower()
    if any(h in u for h in _NETS):
        return True
    return bool(re.search(r"[?&](a_box|a_aid|a_bid)=", u) or re.search(r"[?&](idp|banner_id)=", u)
                or re.search(r"[?&]utm_term=q6q55khb\b", u) or re.search(r"[?&]ap=ww19wz\b", u))


def aff_host(url):
    from urllib.parse import urlparse
    try:
        h = (urlparse(url).hostname or "").lower()
    except ValueError:
        h = ""
    return re.sub(r"^www\.", "", h)


# ---------------------------------------------------------------- discount rank (includes/redesign.php)
def discount_info(title):
    t = title.lower()   # mb_strtolower(html_entity_decode(get_the_title()))
    import html as _html
    t = _html.unescape(t)
    out = {"pct": 0, "czk": 0, "upto": False}
    if not re.search(r"doprav|poštovn|postovn|výdejn|vydejn|osobní odběr|osobni odber", t):
        m = re.findall(r"(\d{1,2})\s?%", t)
        if m:
            out["pct"] = max(int(x) for x in m)
            out["upto"] = bool(re.search(r"\baž\b|\baz\b|\bdo\s\d{1,2}\s?%", t))
        if re.search(r"slev|dolů|dolu|zpět|zpet|kredit|ušetř|usetr", t):
            for mm in re.finditer(r"(?<!\d)(\d{1,3}(?:[ \u00A0]\d{3})+|\d+)\s?(?:kč|kc\b|,-)", t):
                if re.search(r"(?:\bnad|\bza|\bod|\bdo|\bpři nákupu|\bpri nakupu|\bcena|\bjen)\s*$", t[:mm.start(1)]):
                    continue
                v = int(re.sub(r"\D", "", mm.group(1)))
                if v < 20:
                    continue
                out["czk"] = v
                break
    return out


def disc_rank(post):
    d = discount_info(post["title"])
    code = post["meta"].get("coupon_code")
    r = 100000 if isinstance(code, str) and code.strip() != "" else 0
    if d["czk"] > 0:
        r += 40000 + min(d["czk"], 9999)
    elif d["pct"] > 0:
        r += (20000 if d["upto"] else 30000) + d["pct"]
    if post["meta"].get("_km_flagged") == "1":
        r = r // 10
    return r


SEASONS = [
    (re.compile(r"black\s*friday|black\s*week(end)?|černý\s*pátek|cyber\s*monday|cyber\s*week", re.I), 12, 1),
    (re.compile(r"halloween", re.I), 11, 1),
    (re.compile(r"singles\W*day|11\.\s?11\.", re.I), 11, 12),
    (re.compile(r"valent[ýy]n", re.I), 2, 15),
    (re.compile(r"den\s+matek", re.I), 5, 15),
    (re.compile(r"velikono[cč]", re.I), 4, 30),
    (re.compile(r"back\s*to\s*school|zpět\s+do\s+škol", re.I), 9, 30),
    (re.compile(r"letní\s+výprodej", re.I), 8, 31),
]


# ---------------------------------------------------------------- data store
def dumps(row):
    return json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


LETAKY_ID_BASE = 5_000_000  # post/term ids from here up are allocated by the leaflet sync


class Data:
    def __init__(self, ddir):
        self.dir = Path(ddir)
        self.post_lines, self.posts = {}, {}
        for line in open(self.dir / "posts-coupon.jsonl", encoding="utf-8"):
            if line.strip():
                p = json.loads(line)
                self.posts[p["id"]] = p
                self.post_lines[p["id"]] = line.rstrip("\n")
        self.term_lines, self.terms = {}, {}
        for line in open(self.dir / "terms.jsonl", encoding="utf-8"):
            if line.strip():
                t = json.loads(line)
                self.terms[t["id"]] = t
                self.term_lines[t["id"]] = line.rstrip("\n")
        # auto-increment = above every post id we know (all post types share wp_posts)
        mx = max(self.posts)
        for f in self.dir.glob("posts-*.jsonl"):
            if f.name != "posts-coupon.jsonl":
                for line in open(f, encoding="utf-8"):
                    m = re.search(r'"id":(\d+)', line)
                    if m and int(m.group(1)) < LETAKY_ID_BASE:
                        mx = max(mx, int(m.group(1)))
        self.next_post_id = mx + 1
        # ids >= LETAKY_ID_BASE belong to the leaflet sync (scripts/kuponmat/letaky, separate writer) - never collide
        low = [t for t in self.terms.values() if t["id"] < LETAKY_ID_BASE]
        self.next_term_id = max(max(t["id"] for t in low), max(t["tt"] for t in low)) + 1
        self.attachment_ids = set()
        af = self.dir / "posts-attachment.jsonl"
        if af.exists():
            for line in open(af, encoding="utf-8"):
                m = re.search(r'"id":(\d+)', line)
                if m:
                    self.attachment_ids.add(int(m.group(1)))
        self.options_raw = (self.dir / "options.json").read_text(encoding="utf-8")
        self.options = json.loads(self.options_raw)
        self.state_path = self.dir / "import-state.json"
        self.state = json.loads(self.state_path.read_text(encoding="utf-8")) if self.state_path.exists() else None
        self.deleted_posts, self.deleted_terms = set(), set()
        self.touched_posts, self.touched_terms = set(), set()
        self.reindex()

    def reindex(self):
        self._idx = {}
        self.tt2term = {t["tt"]: t for t in self.terms.values()}
        self.pmxi = {}
        self.by_ext = defaultdict(list)
        self.slugs = defaultdict(set)
        for p in self.posts.values():
            self.slugs[p["slug"]].add(p["id"])
            if p.get("ext_id") and p.get("import_id"):
                self.pmxi.setdefault((int(p["import_id"]), p["ext_id"]), p["id"])
                self.by_ext[p["ext_id"]].append(p["id"])
        self.term_slugs = defaultdict(set)
        for t in self.terms.values():
            self.term_slugs[t["slug"]].add(t["id"])

    def tax_terms(self, tax):
        return [t for t in self.terms.values() if t["tax"] == tax]

    def idx(self, tax):
        """slug / collation-name / store-name-key lookups per taxonomy; rebuilt after term changes."""
        if self._idx.get(tax) is None:
            by_slug, by_ci, by_key = defaultdict(list), defaultdict(list), defaultdict(list)
            for t in sorted(self.tax_terms(tax), key=lambda x: x["id"]):
                by_slug[t["slug"]].append(t)
                by_ci[mysql_ci(t["name"])].append(t)
            for t in sorted(self.tax_terms(tax), key=lambda x: (mysql_ci(x["name"]), x["id"])):
                by_key[kuponmat_store_name_key(t["name"])].append(t)
            self._idx[tax] = {"slug": by_slug, "ci": by_ci, "key": by_key}
        return self._idx[tax]

    def post_terms(self, p, tax):
        return [self.tt2term[x] for x in p["tt"] if x in self.tt2term and self.tt2term[x]["tax"] == tax]

    def set_post_terms(self, p, tax, terms):
        """wp_set_object_terms(..., append = false)."""
        keep = [x for x in p["tt"] if not (x in self.tt2term and self.tt2term[x]["tax"] == tax)]
        for t in self.post_terms(p, tax):
            self.touched_terms.add(t["id"])
        for t in terms:
            self.touched_terms.add(t["id"])
        p["tt"] = sorted(set(keep + [t["tt"] for t in terms]))

    def term_by_slug(self, tax, slug):
        for tid in sorted(self.term_slugs.get(slug, ())):
            t = self.terms[tid]
            if t["tax"] == tax:
                return t
        return None


# ---------------------------------------------------------------- the import
class Importer:
    def __init__(self, data, now, log):
        self.d = data
        self.now = now
        self.now_str = datetime.fromtimestamp(now, timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        self.log = log
        self.stats = defaultdict(Counter)
        self.events = defaultdict(list)       # kind -> [str]
        self.fields_changed = Counter()
        self.hashes = dict((data.state or {}).get("hashes", {}))
        self.bootstrap = data.state is None
        self.noaff = ["cedok.cz"] + list(self.d.options.get("km_aff_noaff") or [])
        self.store_live = None                # kuponmat_store_live_counts() static cache
        self.sim = False                      # bootstrap comparison mode: no side effects
        self.dated = []                       # posts saved by WPAI in processing order (post_date/modified = save time)
        af = Path(__file__).resolve().parent / "store_aliases.json"
        self.aliases = {k: v for k, v in json.loads(af.read_text(encoding="utf-8")).items() if not k.startswith("_")} if af.exists() else {}

    # --- terms -------------------------------------------------------------------------------------------------
    def term_exists(self, name, tax):
        name = name.strip()
        if name == "":
            return None
        ix = self.d.idx(tax)
        hits = ix["slug"].get(sanitize_title(name))
        if hits:
            return hits[0]
        hits = ix["ci"].get(mysql_ci(sanitize_term_name(name)))
        return hits[0] if hits else None

    def resolve_term(self, tax, name, ctx):
        """WP All Import: is_exists_term(name) || is_exists_term(htmlspecialchars(name)) || wp_insert_term(name).
        A WP_Error (theme's duplicate-store block) means the coupon gets NO term of that taxonomy."""
        if name == "":
            return None
        if tax == "coupon-store" and name in self.aliases:   # WPAI taxonomy mapping rules (store_aliases.json)
            t = self.d.term_by_slug(tax, self.aliases[name])
            if t:
                return t
        t = self.term_exists(name, tax) or self.term_exists(htmlspecialchars(name), tax)
        if t:
            return t
        if tax == "coupon-store":   # kuponmat_block_duplicate_store_term (pre_insert_term)
            key = kuponmat_store_name_key(name)
            if key != "":
                for s in self.d.idx(tax)["key"].get(key, [])[:1]:
                    if s["name"].lower() == name.lower():
                        break
                    if not self.sim:
                        self.events["store_blocked"].append("%s: '%s' -> exists as '%s' (term %d)" % (ctx, name, s["name"], s["id"]))
                    return None
        sname = sanitize_term_name(name)
        if sname == "":
            return None
        slug = sanitize_title(sname)
        for t in self.d.idx(tax)["ci"].get(mysql_ci(sname), []):   # wp_insert_term name_match -> WP_Error term_exists
            if t["name"].lower() == sname.lower():
                return None
        if self.sim:   # bootstrap comparison: a term would be created -> differs from any existing term
            return {"id": -1, "tt": -1, "tax": tax, "name": sname, "slug": "", "meta": {}}
        slug = wp_unique_term_slug(slug, tax, lambda s, tx: self.d.term_by_slug(tx, s) is not None,
                                   lambda s: bool(self.d.term_slugs.get(s)))
        tid = self.d.next_term_id
        self.d.next_term_id += 1
        meta = {}
        if tax == "coupon-store":
            meta = {"km_store_bucket": "eshop", "store_rich_description": ""}  # created_ / create_coupon-store hooks
        t = {"count": 0, "description": "", "id": tid, "meta": meta, "name": sname, "parent": 0, "slug": slug, "tax": tax, "tt": tid}
        self.d.terms[tid] = t
        self.d.tt2term[tid] = t
        self.d.term_slugs[slug].add(tid)
        self.d._idx[tax] = None
        self.d.touched_terms.add(tid)
        self.events["term_created"].append("%s %d '%s' /%s/ (%s)" % (tax, tid, sname, slug, ctx))
        return t

    def fin_sync(self, p):
        """includes/finance.php km_fin_sync_coupon (set_object_terms hook)."""
        cat = self.d.term_by_slug("coupon-category", FIN_CAT_SLUG)
        if not cat:
            return
        for s in self.d.post_terms(p, "coupon-store"):
            if s["meta"].get("km_store_kind") == "finance":
                cur = self.d.post_terms(p, "coupon-category")
                if not (len(cur) == 1 and cur[0]["id"] == cat["id"]):
                    self.d.set_post_terms(p, "coupon-category", [cat])
                return

    # --- couponis_coupon_data ----------------------------------------------------------------------------------
    @staticmethod
    def has_cdata(p):
        cd = p.get("cdata")
        return bool(cd) and any(v is not None for v in cd.values())

    def save_coupon_meta(self, p, key, value):
        """couponis_save_coupon_meta($value, $key, $post_id)."""
        value = "" if value is None else str(value)
        if key == "expire" and value in ("", "0"):
            value = NO_EXPIRY
        if self.has_cdata(p):
            p["cdata"][key] = value
        else:
            p["cdata"] = {"expire": NO_EXPIRY, "ctype": "", "exclusive": "0", "used": "0", "positive": "0", "negative": "0", "success": "0"}
            p["cdata"][key] = value

    # --- WP All Import record -------------------------------------------------------------------------------------
    def row_hash(self, header, row):
        return hashlib.md5(json.dumps([header, row], ensure_ascii=False).encode("utf-8")).hexdigest()

    def wpai_fields(self, job, rec):
        title = ("%s na %s" % (rec.get("title", ""), rec.get("store_name", ""))).strip()
        return {
            "slug_title": title,
            "title": km_fix_mojibake(title),
            "content": km_fix_mojibake(block_content(rec.get("description", ""))),
            "status": rec.get("status") if rec.get("status") in POST_STATUSES else "publish",
        }

    def apply_record(self, job, has_cat, rec, p, ctx):
        """Writes one CSV record into post p (new or existing) the way WP All Import + hooks do. Returns False when
        the pmxi_saved_post guard deleted the post."""
        f = self.wpai_fields(job, rec)
        p["title"], p["content"], p["status"] = f["title"], f["content"], f["status"]
        # taxonomies (update = replace)
        store = self.resolve_term("coupon-store", rec.get("store_name", ""), ctx)
        # WPAI writes term_relationships itself: no set_object_terms action, so the finance-category hook
        # (includes/finance.php) does not run on imports (verified: eHUB coupons of finance stores have no category)
        self.d.set_post_terms(p, "coupon-store", [store] if store else [])
        if has_cat:
            cat = self.resolve_term("coupon-category", rec.get("category", ""), ctx)
            self.d.set_post_terms(p, "coupon-category", [cat] if cat else [])
        # Couponis Import add-on (fields: type={ctype}, coupon_code, coupon_url, coupon_affiliate,
        # store_url={coupon_affiliate}; expire and exclusive are NOT mapped: a Sheet exclusive=1 stays 0 in WP)
        ctype = rec.get("ctype", "")
        if ctype != "":
            self.save_coupon_meta(p, "ctype", ctype)
            self.save_coupon_meta(p, "expire", NO_EXPIRY)   # template expire is empty -> 99999999999 (sync fixes it)
            if ctype in ("1", "3"):
                p["meta"]["coupon_code"] = km_fix_mojibake(rec.get("coupon_code", ""))
            elif ctype == "2":
                p["meta"]["coupon_printable"] = ""
            aff = rec.get("coupon_affiliate", "")
            if aff != "":
                cur = p["meta"].get("coupon_affiliate")
                # update_post_metadata lock (affiliate-registry.php); `_km_aff_prev` is not in the data export, so
                # the lock is approximated by "current link is clean and points to a km_aff_noaff host".
                locked = (kuponmat_affiliate_network_is_tracking(aff) and isinstance(cur, str) and cur != ""
                          and not kuponmat_affiliate_network_is_tracking(cur) and self.is_noaff(aff_host(cur)))
                if not locked:
                    p["meta"]["coupon_affiliate"] = km_fix_mojibake(aff)
            if rec.get("coupon_url", "") != "":
                p["meta"]["coupon_url"] = km_fix_mojibake(rec["coupon_url"])
            if store and aff != "" and not self.sim:
                # couponis_process_store: store_url; update_term_metadata lock while the store has _km_clean_url
                if not (kuponmat_affiliate_network_is_tracking(aff) and store["meta"].get("_km_clean_url")):
                    if store["meta"].get("store_url") != aff:
                        store["meta"]["store_url"] = aff
                        self.d.touched_terms.add(store["id"])
                        self.fields_changed["term.store_url"] += 1
        elif not self.sim:
            self.events["no_ctype"].append(ctx)
        # pmxi_saved_post: km_removed_store_import_guard (prio 5)
        if re.search(r"\bmixit\b", p["title"], re.I):
            return False
        for s in self.d.post_terms(p, "coupon-store"):
            if s["slug"] in REMOVED_ON_REQUEST:
                return False
        # pmxi_saved_post: kuponmat_v2_disc_rank_save (prio 99)
        p["meta"]["_km_disc_rank"] = str(disc_rank(p))
        return True

    def is_noaff(self, host):
        return any(host == h or host.endswith("." + h) for h in self.noaff)

    def differs_from_post(self, job, has_cat, rec, p):
        """Bootstrap only: would re-importing this record change what WP has now? (simulated on a copy)"""
        q = json.loads(json.dumps(p))
        touched = set(self.d.touched_terms)
        self.sim = True
        try:
            alive = self.apply_record(job, has_cat, rec, q, "bootstrap")
        finally:
            self.sim = False
            self.d.touched_terms = touched
        if not alive:
            return ["deleted"]
        out = [k for k in ("title", "content", "status", "tt") if q[k] != p[k]]
        for k in ("coupon_code", "coupon_url", "coupon_affiliate"):
            if q["meta"].get(k) != p["meta"].get(k):
                out.append(k)
        for k in ("ctype", "exclusive"):
            if (q.get("cdata") or {}).get(k) != (p.get("cdata") or {}).get(k):
                out.append(k)
        return out

    def run_job(self, job, name, has_cat, header, rows):
        st = self.stats["job%d" % job]
        hdr = [h.strip() for h in header]
        # the same external_id twice in a tab: WPAI saves both, the later row wins (and would flip the post every
        # cycle); only the last occurrence is imported here, with the same end state
        ie = hdr.index("external_id")
        last = {}
        for n, raw in enumerate(rows):
            last[clean_cell(raw[ie]) if ie < len(raw) else ""] = n
        dup = [r for n, r in enumerate(rows) if (clean_cell(r[ie]) if ie < len(r) else "") and last[clean_cell(r[ie])] != n]
        if dup:
            st["duplicate_rows"] += len(dup)
            self.events["duplicate_ids"].append("job%d: %s (last row wins)" % (job, ", ".join(sorted({clean_cell(r[ie]) for r in dup}))))
        rows = [r for n, r in enumerate(rows) if last.get(clean_cell(r[ie]) if ie < len(r) else "") == n or not (ie < len(r) and clean_cell(r[ie]))]
        for raw in rows:
            st["rows"] += 1
            rec = {h: clean_cell(raw[i] if i < len(raw) else "") for i, h in enumerate(hdr)}
            eid = rec.get("external_id", "")
            if eid == "":
                st["no_external_id"] += 1
                continue
            ctx = "job%d %s" % (job, eid)
            if any(x in rec.get("store_name", "").lower() for x in EXCLUDED_STORES):
                st["blacklisted"] += 1
                self.events["blacklisted"].append("%s (%s)" % (ctx, rec.get("store_name")))
                continue
            h = self.row_hash(hdr, raw)
            key = "%d:%s" % (job, eid)
            pid = self.d.pmxi.get((job, eid))
            p = self.d.posts.get(pid) if pid else None
            if p is not None:
                if self.bootstrap and key not in self.hashes:
                    diff = self.differs_from_post(job, has_cat, rec, p)
                    lu = rec.get("last_updated", "")
                    # job 6 rows rarely change: a row whose last_updated is not after the post's last save was already
                    # imported by WP; any difference comes from WP-side edits (sweeps, editors) that WP keeps until the
                    # row changes again (same-day Sheet edits after the export are the blind spot: see report)
                    if not diff or (job == 6 and not (lu and lu > p["modified"][:10])):
                        self.hashes[key] = h
                        if diff:
                            self.events["bootstrap_kept"].append("%s post %d differs in %s (last_updated '%s' <= modified %s): kept WP state"
                                                                 % (ctx, p["id"], ",".join(diff), lu, p["modified"]))
                        st["unchanged"] += 1
                        continue
                    self.events["bootstrap_update"].append("%s post %d: %s" % (ctx, p["id"], ",".join(diff)))
                if self.hashes.get(key) == h:
                    st["unchanged"] += 1
                    continue
                before = json.dumps(p, sort_keys=True)
                old = json.loads(before)
                alive = self.apply_record(job, has_cat, rec, p, ctx)
                self.hashes[key] = h
                if not alive:
                    self.delete_post(p, ctx)
                    st["deleted_guard"] += 1
                    continue
                # WP All Import re-saves the post: post_date ("now" in the templates) and post_modified move
                self.dated.append(p)
                self.d.touched_posts.add(p["id"])
                if json.dumps(p, sort_keys=True) != before:
                    for k in ("title", "content", "status", "tt", "cdata"):
                        if p.get(k) != old.get(k):
                            self.fields_changed[k] += 1
                    for k in sorted(set(p["meta"]) | set(old["meta"])):
                        if p["meta"].get(k) != old["meta"].get(k):
                            self.fields_changed["meta." + k] += 1
                    st["updated"] += 1
                    self.events["updated"].append("%s post %d" % (ctx, p["id"]))
                else:
                    st["updated_same_data"] += 1
                continue
            # create
            f = self.wpai_fields(job, rec)
            pid = self.d.next_post_id
            p = {"cdata": {k: None for k in ("expire", "ctype", "exclusive", "used", "positive", "negative", "success")},
                 "content": "", "date": self.now_str, "date_gmt": self.now_str, "excerpt": "", "ext_id": eid, "id": pid,
                 "import_id": str(job), "meta": {"_wp_page_template": "default"}, "modified": self.now_str,
                 "modified_gmt": self.now_str, "slug": "", "status": f["status"], "title": "", "tt": [], "type": "coupon"}
            if f["status"] not in ("draft", "pending"):
                p["slug"] = wp_unique_post_slug(sanitize_title(f["slug_title"]), pid, f["status"],
                                                lambda s, i: any(x != i for x in self.d.slugs.get(s, ())))
            alive = self.apply_record(job, has_cat, rec, p, ctx)
            self.hashes[key] = h
            if not alive:
                st["skipped_guard"] += 1
                self.events["guard_skip"].append("%s '%s' (removed-on-request store / mixit)" % (ctx, p["title"]))
                continue
            self.d.next_post_id += 1
            self.d.posts[pid] = p
            self.d.slugs[p["slug"]].add(pid)
            self.d.pmxi[(job, eid)] = pid
            self.d.by_ext[eid].append(pid)
            self.d.touched_posts.add(pid)
            self.dated.append(p)
            st["created"] += 1
            self.events["created"].append("%s post %d '%s' /kupon/%s/" % (ctx, pid, p["title"], p["slug"]))

    def delete_post(self, p, ctx):
        """wp_delete_post(force) from the mixit guard; an emptied removed-on-request store term goes too."""
        self.events["deleted"].append("%s post %d '%s' (km_removed_store_import_guard)" % (ctx, p["id"], p["title"]))
        stores = self.d.post_terms(p, "coupon-store")
        for t in self.d.post_terms(p, "coupon-store") + self.d.post_terms(p, "coupon-category"):
            self.d.touched_terms.add(t["id"])
        del self.d.posts[p["id"]]
        self.d.deleted_posts.add(p["id"])
        self.d.slugs[p["slug"]].discard(p["id"])
        self.d.reindex()
        for t in stores:
            if t["slug"] in REMOVED_ON_REQUEST and not any(t["tt"] in q["tt"] for q in self.d.posts.values() if q["status"] == "publish"):
                self.delete_term(t, "removed on request, no coupon left")

    def delete_term(self, t, why):
        for q in self.d.posts.values():
            if t["tt"] in q["tt"]:
                q["tt"] = [x for x in q["tt"] if x != t["tt"]]
                self.d.touched_posts.add(q["id"])
        del self.d.terms[t["id"]]
        self.d.deleted_terms.add(t["id"])
        self.events["term_deleted"].append("%s %d '%s' /%s/ (%s)" % (t["tax"], t["id"], t["name"], t["slug"], why))
        self.d.reindex()

    # --- kuponmat_sync_coupon_expiry --------------------------------------------------------------------------------
    @staticmethod
    def expire_int(p):
        cd = p.get("cdata") or {}
        e = cd.get("expire")
        try:
            return int(e) if e not in (None, "") else 0
        except ValueError:
            return 0

    def store_live_counts(self):
        if self.store_live is None:
            live = Counter()
            for p in self.d.posts.values():
                if p["status"] != "publish" or not self.has_cdata(p):
                    continue
                if self.expire_int(p) > self.now:
                    for t in self.d.post_terms(p, "coupon-store"):
                        live[t["id"]] += 1
            self.store_live = dict(live)
        return self.store_live

    def feed_missing_apply(self, job, seen, missing_map, live):
        res = {"zive": 0, "ve_feedu": len(seen), "expirovat": 0, "obnovit": 0}
        expirovat = {}
        rows = sorted((p for p in self.d.posts.values() if p.get("import_id") == str(job) and p.get("ext_id") and p["status"] == "publish"),
                      key=lambda p: p["id"])
        for p in rows:
            pid = p["id"]
            exp = self.expire_int(p)
            ziva = not (0 < exp < int(NO_EXPIRY) and exp < self.now)
            if p["ext_id"] in seen:
                live.append(pid)
                if str(pid) in missing_map:
                    res["obnovit"] += 1
                    self.save_coupon_meta(p, "expire", missing_map.pop(str(pid)))
                if ziva:
                    res["zive"] += 1
                continue
            if not ziva:
                continue
            res["zive"] += 1
            e = (p.get("cdata") or {}).get("expire")
            expirovat[pid] = "" if e is None else str(e)
        res["expirovat"] = len(expirovat)
        if not expirovat:
            return res, live
        if len(seen) < 10:
            res["preskoceno"] = "feed almost empty - nothing expired"
            return res, live
        if len(seen) < 0.6 * res["zive"]:
            res["preskoceno"] = "feed has too few rows against live coupons - nothing expired"
            return res, live
        if len(expirovat) > 0.4 * res["zive"]:
            res["preskoceno"] = "would expire over 40 % of live coupons - nothing expired, check manually"
            return res, live
        # PHP: `$live = kuponmat_store_live_counts();` overwrites the by-reference $live list with the store count
        # map, so km_feed_live_ids gets {term_id: count} for this import. Replicated on purpose (homepage parity).
        live = dict(self.store_live_counts())
        res["chraneno"] = 0
        pids = []
        for pid in sorted(expirovat):
            p = self.d.posts[pid]
            terms = [t["id"] for t in self.d.post_terms(p, "coupon-store")]
            if any(live.get(t, 0) <= 1 for t in terms):
                res["chraneno"] += 1
                continue
            for t in terms:
                live[t] -= 1
            pids.append(pid)
            puvodni = expirovat[pid]
            missing_map[str(pid)] = NO_EXPIRY if puvodni == "" else puvodni
            self.save_coupon_meta(p, "expire", str(self.now - 3600))
            self.d.touched_posts.add(pid)
        self.store_live = dict(live)
        res["expirovano"] = len(pids)
        if pids:
            self.events["feed_missing_expired"].append("job%d: %s" % (job, ",".join(map(str, pids))))
        return res, {str(k): v for k, v in sorted(live.items())}   # JSON object keys, as in the seeded option

    def sync_expiry(self, feeds):
        out = Counter()
        missing_map = dict(self.d.options.get("km_feed_missing") or {})
        live_map = dict(self.d.options.get("km_feed_live_ids") or {})
        report = {}
        for job, _name, _path, _cat in JOBS:
            if feeds.get(job) is None:
                report[job] = "download failed"
                continue
            header, rows = feeds[job]
            ix = {h.strip(): i for i, h in enumerate(header)}
            if "external_id" not in ix or "expire" not in ix:
                report[job] = "missing external_id or expire column"
                continue
            seen = {}
            n = 0
            for row in rows:
                out["rows"] += 1
                n += 1
                eid = row[ix["external_id"]].strip() if ix["external_id"] < len(row) else ""
                exp = row[ix["expire"]] if ix["expire"] < len(row) else ""
                if eid == "":
                    continue
                seen[eid] = True
                if exp.strip() == "":
                    out["no_date"] += 1
                    continue
                ts = kuponmat_expiry_parse_date(exp)
                if ts == 0:
                    out["bad_date"] += 1
                    continue
                pids = [x for x in self.d.by_ext.get(eid, ()) if x in self.d.posts]
                if not pids:
                    out["no_post"] += 1
                    continue
                p = self.d.posts[self.d.pmxi.get((job, eid)) if (job, eid) in self.d.pmxi and self.d.pmxi[(job, eid)] in self.d.posts else min(pids)]
                missing_map.pop(str(p["id"]), None)
                cur = (p.get("cdata") or {}).get("expire")
                if cur is not None and int(cur) == ts:
                    out["unchanged"] += 1
                    continue
                self.save_coupon_meta(p, "expire", str(ts))
                self.d.touched_posts.add(p["id"])
                out["set"] += 1
            live = []
            res, live = self.feed_missing_apply(job, seen, missing_map, live)
            report[job] = res
            if n > 0:
                live_map[str(job)] = live
        self.stats["expiry_sync"] = out
        self.stats["feed_missing"] = report
        return missing_map, live_map

    def seasonal_expiry(self):
        n = 0
        for p in sorted(self.d.posts.values(), key=lambda x: x["id"]):
            if p["status"] != "publish" or not self.has_cdata(p):
                continue
            e = self.expire_int(p)
            if not (e == 0 or e >= int(NO_EXPIRY)):
                continue
            for rx, mon, day in SEASONS:
                if not rx.search(p["title"]):
                    continue
                pub = datetime.strptime(p["date"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=PRAGUE)
                end = datetime(pub.year, mon, day, 23, 59, 59, tzinfo=PRAGUE)
                if end < pub:
                    end = end.replace(year=end.year + 1)
                self.save_coupon_meta(p, "expire", str(int(end.timestamp())))
                self.d.touched_posts.add(p["id"])
                self.events["seasonal"].append("post %d '%s' -> %s" % (p["id"], p["title"][:60], end.strftime("%Y-%m-%d")))
                n += 1
                break
        self.stats["seasonal"]["set"] = n

    # --- kuponmat_store_hygiene -------------------------------------------------------------------------------------
    def has_logo(self, t):
        try:
            i = int(t["meta"].get("store_image") or 0)
        except (TypeError, ValueError):
            i = 0
        return i > 0 and (i in self.d.attachment_ids or i in self.d.posts)

    def store_hosts(self, t):
        from urllib.parse import parse_qs, urlparse
        ps = [p for p in self.d.posts.values() if t["tt"] in p["tt"] and p["status"] not in ("trash", "auto-draft")]
        ps.sort(key=lambda p: (p["date"], p["id"]), reverse=True)
        hosts = []
        for p in ps[:6]:
            u = p["meta"].get("coupon_url") or ""
            if not isinstance(u, str) or u == "":
                continue
            try:
                pu = urlparse(u)
                h = pu.hostname or ""
                q = parse_qs(pu.query)
            except ValueError:
                continue
            for k in ("desturl", "url", "ulp"):
                if q.get(k) and q[k][-1]:
                    try:
                        h = urlparse(q[k][-1]).hostname or h
                    except ValueError:
                        pass
            h = re.sub(r"^(www|cz|eshop|shop)\.", "", h.lower())
            if h and not TRACKERS.search(h) and h not in hosts:
                hosts.append(h)
        return hosts

    def store_hygiene(self):
        counts = self.term_counts()
        groups = defaultdict(list)
        for t in self.d.tax_terms("coupon-store"):
            groups[kuponmat_store_name_key(t["name"])].append(t)
        budget = 5
        ok = list(self.d.options.get("km_store_dupes_ok") or [])
        redirects = dict(self.d.options.get("km_store_slug_redirects") or {})
        for key in sorted(groups):
            lst = groups[key]
            if len(lst) < 2:
                continue
            lst = sorted(lst, key=lambda x: (-int(self.has_logo(x)), -counts.get(x["id"], 0), x["id"]))
            lst = [x for x in lst if counts.get(x["id"], 0) > 0]
            if len(lst) < 2:
                continue
            keep = lst.pop(0)
            kh = self.store_hosts(keep)
            for dr in lst:
                if "%s ~ %s" % (keep["slug"], dr["slug"]) in ok or "%s ~ %s" % (dr["slug"], keep["slug"]) in ok:
                    continue
                dh = self.store_hosts(dr)
                if kh and dh and set(kh) & set(dh) and budget > 0:
                    budget -= 1
                    for p in self.d.posts.values():
                        if dr["tt"] in p["tt"]:
                            self.d.set_post_terms(p, "coupon-store", [keep])
                            self.fin_sync(p)
                            self.d.touched_posts.add(p["id"])
                    if not self.has_logo(keep) and self.has_logo(dr):
                        keep["meta"]["store_image"] = dr["meta"]["store_image"]
                    self.d.touched_terms.add(keep["id"])
                    redirects[dr["slug"]] = keep["slug"]
                    self.delete_term(dr, "merged into %s" % keep["slug"])
                    self.events["store_merged"].append("%s -> %s" % (dr["slug"], keep["slug"]))
                else:
                    self.events["store_review"].append("%s ~ %s" % (keep["slug"], dr["slug"]))
        return redirects

    # --- counts -----------------------------------------------------------------------------------------------------
    def term_counts(self):
        c = Counter()
        for p in self.d.posts.values():
            if p["status"] == "publish":
                for x in p["tt"]:
                    t = self.d.tt2term.get(x)
                    if t:
                        c[t["id"]] += 1
        return c

    def update_counts(self):
        c = self.term_counts()
        for tid in sorted(self.d.touched_terms):
            t = self.d.terms.get(tid)
            if t and t["tax"] in ("coupon-store", "coupon-category", "coupon-tag") and t["count"] != c.get(tid, 0):
                t["count"] = c.get(tid, 0)

    # --- run ----------------------------------------------------------------------------------------------------------
    def run(self, feeds):
        for job, name, _path, has_cat in JOBS:
            if feeds.get(job) is None:
                self.stats["job%d" % job]["download_failed"] = 1
                continue
            header, rows = feeds[job]
            self.run_job(job, name, has_cat, header, rows)
        # one second per saved record, in processing order, ending at the run time (WP saved ~1-2 records/s;
        # only the order matters: it is the date tie-break of the coupon lists)
        n = len(self.dated)
        for k, p in enumerate(self.dated):
            if p["id"] not in self.d.posts:
                continue
            ts = datetime.fromtimestamp(self.now - (n - 1 - k), timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
            p["date"] = p["date_gmt"] = p["modified"] = p["modified_gmt"] = ts
        # posts touched by the import keep their disc rank current (save_post / meta hooks)
        missing_map, live_map = self.sync_expiry(feeds)
        self.seasonal_expiry()
        redirects = self.store_hygiene()
        self.update_counts()
        opts = dict(self.d.options)
        opts["km_feed_missing"] = missing_map
        opts["km_feed_live_ids"] = live_map
        opts["km_store_slug_redirects"] = redirects
        last = opts.get("km_expiry_last_sync") or ""
        try:
            last_ts = int(datetime.strptime(last, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc).timestamp()) if last else 0
        except ValueError:
            last_ts = 0
        if not last_ts or self.now - last_ts >= 6 * 3600:   # WP ran the sync at most every 6 h; this is the "Ověřeno" date
            opts["km_expiry_last_sync"] = self.now_str
        return opts


# ---------------------------------------------------------------- IO
def fetch_feeds(csv_dir=None, save_dir=None, log=print):
    feeds = {}
    sess = None
    for job, name, path, _cat in JOBS:
        text = None
        if csv_dir:
            f = Path(csv_dir) / ("%d.csv" % job)
            if f.exists():
                text = f.read_text(encoding="utf-8")
        else:
            import requests
            sess = sess or requests.Session()
            for attempt in range(3):
                try:
                    r = sess.get(path, timeout=60, headers={"User-Agent": "Mozilla/5.0 (compatible; KuponMat import)"})
                    if r.status_code == 200:
                        r.encoding = "utf-8"
                        text = r.text
                        break
                    log("job%d: HTTP %d" % (job, r.status_code))
                except Exception as e:   # network error -> retry, then skip the job (like a failed WPAI download)
                    log("job%d: %s" % (job, type(e).__name__))
                time.sleep(3 * (attempt + 1))
        if text is None:
            feeds[job] = None
            continue
        if text.startswith("\ufeff"):
            text = text[1:]
        rows = list(csv.reader(io.StringIO(text, newline="")))
        if not rows or "external_id" not in [h.strip() for h in rows[0]]:
            log("job%d: not a coupon CSV (header %r) - skipped" % (job, rows[0][:3] if rows else None))
            feeds[job] = None
            continue
        if save_dir:
            Path(save_dir).mkdir(parents=True, exist_ok=True)
            (Path(save_dir) / ("%d.csv" % job)).write_text(text, encoding="utf-8")
        feeds[job] = (rows[0], [r for r in rows[1:] if any(c.strip() for c in r)])
    return feeds


def atomic_write(path, text):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def write_out(d, imp, opts, dry):
    changes = {"posts_changed": 0, "posts_new": 0, "posts_deleted": len(d.deleted_posts), "terms_changed": 0, "terms_new": 0,
               "terms_deleted": len(d.deleted_terms), "options_changed": []}
    post_out = []
    for pid in sorted(d.posts):
        line = dumps(d.posts[pid])
        old = d.post_lines.get(pid)
        if old is None:
            changes["posts_new"] += 1
        elif old != line:
            changes["posts_changed"] += 1
            line = line
        post_out.append(line if old != line else old)
    term_out = []
    for tid in sorted(d.terms):
        line = dumps(d.terms[tid])
        old = d.term_lines.get(tid)
        if old is None:
            changes["terms_new"] += 1
        elif old != line:
            changes["terms_changed"] += 1
        term_out.append(line if old != line else old)
    for k in sorted(set(opts) | set(d.options)):
        if json.dumps(opts.get(k), sort_keys=True) != json.dumps(d.options.get(k), sort_keys=True):
            changes["options_changed"].append(k)
    state = {"hashes": dict(sorted(imp.hashes.items()))}
    state_text = json.dumps(state, ensure_ascii=False, indent=0, sort_keys=True) + "\n"
    if dry:
        return changes
    if changes["posts_changed"] or changes["posts_new"] or changes["posts_deleted"]:
        atomic_write(d.dir / "posts-coupon.jsonl", "\n".join(post_out) + "\n")
    if changes["terms_changed"] or changes["terms_new"] or changes["terms_deleted"]:
        atomic_write(d.dir / "terms.jsonl", "\n".join(term_out) + "\n")
    if changes["options_changed"]:
        atomic_write(d.dir / "options.json", json.dumps(opts, ensure_ascii=False, indent=1, sort_keys=True))
    old_state = d.state_path.read_text(encoding="utf-8") if d.state_path.exists() else None
    if old_state != state_text:
        atomic_write(d.state_path, state_text)
    return changes


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", default=os.environ.get("KM_DATA_DIR") or str(Path(__file__).resolve().parent.parent / "data"))
    ap.add_argument("--csv-dir", help="read <job>.csv from this directory instead of downloading")
    ap.add_argument("--save-csv", help="save the downloaded CSVs here")
    ap.add_argument("--dry-run", action="store_true", help="print what would change, write nothing")
    ap.add_argument("--now", type=int, help="Unix time to use (tests)")
    ap.add_argument("--report", help="write the full JSON report here")
    ap.add_argument("-v", "--verbose", action="store_true", help="print every event")
    a = ap.parse_args(argv)
    if a.now:
        os.environ["KM_IMPORT_NOW"] = str(a.now)
    log = lambda *x: print(*x, file=sys.stderr)  # noqa: E731
    d = Data(a.data)
    feeds = fetch_feeds(a.csv_dir, a.save_csv, log)
    if all(v is None for v in feeds.values()):
        log("no feed could be read - nothing done")
        return 2
    imp = Importer(d, now_ts(), log)
    opts = imp.run(feeds)
    changes = write_out(d, imp, opts, a.dry_run)
    report = {"now": imp.now_str, "dry_run": a.dry_run, "bootstrap": imp.bootstrap, "changes": changes,
              "stats": {k: dict(v) if isinstance(v, Counter) else v for k, v in imp.stats.items()},
              "fields_changed": dict(imp.fields_changed), "events": {k: v for k, v in imp.events.items()}}
    print("kuponmat import %s%s%s" % (imp.now_str, " (dry run)" if a.dry_run else "", " (bootstrap of row hashes)" if imp.bootstrap else ""))
    for job, name, _p, _c in JOBS:
        s = imp.stats.get("job%d" % job, {})
        print("  job%d %-22s %s" % (job, name, " ".join("%s=%s" % kv for kv in sorted(s.items())) or "-"))
    print("  expiry sync: %s" % " ".join("%s=%s" % kv for kv in sorted(imp.stats["expiry_sync"].items())))
    for job, r in sorted(imp.stats["feed_missing"].items()):
        print("  feed-missing job%s: %s" % (job, r if isinstance(r, str) else " ".join("%s=%s" % kv for kv in r.items())))
    print("  seasonal: %d" % imp.stats["seasonal"]["set"])
    print("  changes: %s" % " ".join("%s=%s" % kv for kv in changes.items()))
    if imp.fields_changed:
        print("  fields: %s" % " ".join("%s=%d" % kv for kv in sorted(imp.fields_changed.items())))
    for kind in ("duplicate_ids", "created", "deleted", "guard_skip", "blacklisted", "term_created", "term_deleted", "store_merged", "store_blocked",
                 "store_review", "feed_missing_expired", "no_ctype", "bootstrap_update", "bootstrap_kept", "updated", "seasonal"):
        ev = imp.events.get(kind)
        if not ev:
            continue
        lim = None if a.verbose else (40 if kind in ("created", "deleted", "term_created", "store_merged", "term_deleted") else 8)
        print("  %s (%d):" % (kind, len(ev)))
        for e in ev[:lim]:
            print("    " + e)
        if lim and len(ev) > lim:
            print("    ... %d more (-v)" % (len(ev) - lim))
    if a.report:
        Path(a.report).write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
