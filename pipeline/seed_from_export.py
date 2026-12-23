#!/usr/bin/env python3
"""One-off (23. 12. 2026): WP export (scripts/kuponmat/migrace-cz/export.php) -> data/*.jsonl, the WP-like
database the Astro build reads and the Sheet import updates. One JSON object per line, sorted by ID, so git
diffs stay small. Drops secrets and internal history meta (public repo).

    python3 pipeline/seed_from_export.py <export-dir> [data-dir]"""
import gzip, json, re, sys
from phpser import maybe_unserialize
from pathlib import Path

DROP_META = re.compile(r"^(_edit_|rank_math_internal_links_processed$|_km_bespoke_prev|_km_.*_prev(_|$)|_km_editorial_previous|"
                       r"_km_logo_previous|_km_logo_fixed_source|_km_bfclean_prev|_km_prev_content|_encloseme|_pingme|_wp_trash|_km_conversion_coupon_generated_at)")
OPT_KEEP = {"blogname", "blogdescription", "permalink_structure", "page_for_posts", "page_on_front", "show_on_front", "category_base",
            "tag_base", "posts_per_page", "date_format", "time_format", "timezone_string", "gmt_offset", "WPLANG",
            "rank-math-options-general", "rank-math-options-titles", "rank-math-options-sitemap", "theme_mods_couponis-child",
            "sidebars_widgets", "widget_custom_html", "widget_text", "widget_nav_menu"}
OPT_DROP = {"km_import_cursor", "km_store_hygiene", "km_clicks_db", "km_votes_db"}
SECRET_KEYS = re.compile(r"(token|secret|password|api_?key|oauth|license|client_id)", re.I)


def scrub(v):
    if isinstance(v, dict):
        return {k: ("" if SECRET_KEYS.search(str(k)) else scrub(x)) for k, x in v.items()}
    if isinstance(v, list):
        return [scrub(x) for x in v]
    return v


def meta(m):
    if not m:
        return {}
    out = {}
    for k, vals in m.items():
        if DROP_META.search(k):
            continue
        vals = [maybe_unserialize(x) for x in vals]
        out[k] = vals[0] if len(vals) == 1 else {"__multi__": vals}
    return out


def jsonl(path, rows):
    with open(path, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")


def main():
    ex = Path(sys.argv[1]); out = Path(sys.argv[2] if len(sys.argv) > 2 else "data"); out.mkdir(parents=True, exist_ok=True)
    L = lambda n: json.load(gzip.open(ex / f"{n}.json.gz"))
    terms = L("terms")
    keep_tax = {"coupon-store", "coupon-category", "coupon-tag", "km_letak_obchod", "category", "post_tag", "blog_category", "nav_menu"}
    trows = []
    for t in sorted(terms, key=lambda x: int(x["term_id"])):
        if t["taxonomy"] not in keep_tax:
            continue
        trows.append({"id": int(t["term_id"]), "tt": int(t["term_taxonomy_id"]), "tax": t["taxonomy"], "name": t["name"], "slug": t["slug"],
                      "description": t["description"], "parent": int(t["parent"]), "count": int(t["count"]), "meta": meta(t["meta"])})
    jsonl(out / "terms.jsonl", trows)
    for typ in ("coupon", "km_letak", "post", "page", "attachment", "nav_menu_item", "wp_block"):
        rows = L(f"posts-{typ}")
        prow = []
        for p in sorted(rows, key=lambda x: int(x["ID"])):
            if typ == "attachment":
                prow.append({"id": int(p["ID"]), "parent": int(p["post_parent"]), "guid": p["guid"], "mime": p["post_mime_type"],
                             "title": p["post_title"], "excerpt": p["post_excerpt"],
                             "meta": {k: v for k, v in meta(p["meta"]).items() if k in ("_wp_attached_file", "_wp_attachment_metadata", "_wp_attachment_image_alt")}})
                continue
            r = {"id": int(p["ID"]), "type": typ, "status": p["post_status"], "slug": p["post_name"], "title": p["post_title"],
                 "content": p["post_content"], "excerpt": p["post_excerpt"], "date": p["post_date"], "date_gmt": p["post_date_gmt"],
                 "modified": p["post_modified"], "modified_gmt": p["post_modified_gmt"], "parent": int(p["post_parent"]),
                 "menu_order": int(p["menu_order"]), "author": int(p["post_author"]), "tt": sorted(p.get("tt") or []), "meta": meta(p["meta"])}
            if typ == "coupon":
                cd = p.get("cdata") or {}
                r["cdata"] = {k: cd.get(k) for k in ("expire", "ctype", "exclusive", "used", "positive", "negative", "success")}
                r["ext_id"] = (p.get("pmxi") or {}).get("unique_key")
                r["import_id"] = (p.get("pmxi") or {}).get("import_id")
                r.pop("menu_order"); r.pop("parent"); r.pop("author")
            prow.append(r)
        jsonl(out / f"posts-{typ}.jsonl", prow)
    rend = L("rendered")
    jsonl(out / "rendered.jsonl", [{"id": int(k), **v} for k, v in sorted(rend.items(), key=lambda kv: int(kv[0]))])
    opts = L("options")
    o = {}
    for k, v in sorted(opts.items()):
        if k in OPT_DROP or "token" in k or "oauth" in k:
            continue
        if k.startswith("km_") or k in OPT_KEEP:
            o[k] = scrub(v)
    (out / "options.json").write_text(json.dumps(o, ensure_ascii=False, indent=1, sort_keys=True))
    tables = L("tables")
    (out / "rm-redirections.json").write_text(json.dumps(tables.get("rm_redirections", []), ensure_ascii=False, indent=0))
    (out / "menus.json").write_text(json.dumps(L("menus"), ensure_ascii=False, indent=1))
    print("terms", len(trows), "options", len(o))


if __name__ == "__main__":
    main()
