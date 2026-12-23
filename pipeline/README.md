# pipeline/

| file | what |
|---|---|
| `seed_from_export.py` | one-off: WP export → `data/*.jsonl` / `options.json` |
| `import_sheet.py` | coupon import that replaces WordPress: Google Sheet (6 published CSV tabs) → `data/posts-coupon.jsonl`, `data/terms.jsonl`, `data/options.json`, `data/import-state.json` |
| `wp_compat.py` | ports of the WP core functions the import needs (`sanitize_title`, `remove_accents`, `wp_unique_*_slug`, `sanitize_term_name`, MySQL `utf8mb4_unicode_ci` matching, theme `km_fix_mojibake`, `kuponmat_store_name_key`, `kuponmat_expiry_parse_date`). `sanitize_title` was checked against real PHP WP 6.9 on 17,478 titles and store names: 0 mismatches. |
| `store_aliases.json` | Sheet store name → existing store slug (the WP All Import taxonomy mapping rules, which are not in the export) |
| `test_import_parity.py` | parity check against the WP state and the HTML snapshot |

## Running

```sh
python3 pipeline/import_sheet.py --dry-run          # fetch the Sheet, print the summary, write nothing
python3 pipeline/import_sheet.py                    # update data/ (only files that changed are written)
KM_DATA_DIR=/tmp/copy python3 pipeline/import_sheet.py --csv-dir saved-csv --now 1798026420 -v --report r.json
python3 pipeline/test_import_parity.py              # copy data/, import, diff against WP, check 30 stores
python3 pipeline/test_import_parity.py --stores 2000  # every store in the snapshot
python3 pipeline/test_import_parity.py --rest        # published sets vs the live REST API (GET only)
```

Only stdlib and `requests` are needed. The CSVs are published Sheet links, so **no secrets** are needed.
TLS is always verified. A tab that fails to download, or whose header is not a coupon CSV, is skipped for this run:
no updates are made from it and no feed-missing expiry is applied to it.

Output is deterministic and minimal-diff: rows are kept in id order, and untouched lines are written back byte for
byte. The first run on the seed changed 2 lines of `posts-coupon.jsonl` and 4 lines of `options.json`;
a second run changed nothing.

## What is ported (WordPress → `import_sheet.py`)

All six WP All Import Pro jobs, in order. `is_delete_missing = 0` everywhere, so the import never deletes a
coupon because it left the feed: the expiry sync expires it instead.

| job | tab (gid) | categories |
|---|---|---|
| 1 CJ Kupóny | `/d/1hfN…/export?format=csv` (first tab) | none |
| 2 eHUB Kupóny | 1887147007 | none |
| 3 AffiliatePort Kupóny | 179235327 | yes |
| 4 Dognet Kupóny | 482141568 | none |
| 5 Affial Kupóny | 1552541511 | none |
| 6 Ostatní kupóny | 1802973085 | yes |

### Per row

- **Cells:** every run of 4-byte UTF-8 characters (emoji, math letters) becomes one space, then trim, as MySQL
  utf8 did.
- **Unique key:** `external_id`, scoped to the import (`pmxi_posts`). A row whose content hash is unchanged is
  skipped (WPAI "skip unchanged"). Hashes are kept in `data/import-state.json`. Tabs 1–5 put today's date in
  `last_updated`, so their rows are re-imported once a day, as on WP.
- **Duplicate `external_id` in a tab:** the last row wins. Seen in tab 6: `muj_482`–`muj_490` appear twice, as
  Dobre-Knihy and as Mediskont/Dobra-Miska. WP imports both and the later one stays.
- **Title:** `"{title} na {store_name}"` using the raw CSV store name, then `km_fix_mojibake`. This includes the
  known 'Úž' → 'ڞ' quirk of that function.
- **Content:** blank-line paragraphs become `<!-- wp:paragraph -->` blocks, and a single newline becomes `<br>`.
  A description with non-inline markup (`<link>` and similar) becomes one `wp:freeform` block. Inline
  `<span class="flag …">` stays inside the paragraph.
- **Slug:** set on create only, as `wp_unique_post_slug(sanitize_title(title))`. It is never changed on update.
- **Status:** `status`. An empty value means `publish`.
- **Post date and modified:** WPAI re-saves every processed row. The templates set the date to "now", so both are
  set to the run time. 90 % of imported posts in the export have date ≈ modified. Rows get one second each, in
  processing order: only the order matters, because it is the date tie-break of the coupon lists.
- **Store** (`coupon-store`), resolved in this order:
  1. `store_aliases.json`
  2. `term_exists`: by slug `sanitize_title(name)`, then by name under the MySQL `unicode_ci` collation (case- and
     accent-insensitive)
  3. the theme's `pre_insert_term` block (`kuponmat_block_duplicate_store_term`). If the
     `kuponmat_store_name_key` matches an existing store with a different name, the term is refused and the coupon
     gets **no store**, exactly as on WP (9 such rows a day, e.g. "Lelosi Europe", "Shop.Telly.cz", "Foreo"). They
     are printed as `store_blocked`.
  4. otherwise `wp_insert_term`: name through `sanitize_term_name` (so `&` becomes `&amp;`), unique slug, and
     meta `km_store_bucket=eshop`, `store_rich_description=''`.
- **Category** (jobs 3 and 6 only): resolved by name the same way, without the store block. The taxonomy is
  replaced, not appended.
- **Couponis Import add-on:** applies only if ctype is not empty; a row without ctype is not processed at all.
  - `ctype`: saved. `expire`: set to the 99999999999 sentinel. The template does not map `expire` and
    `exclusive`, so a Sheet `exclusive=1` stays 0, as in WP.
  - `coupon_code`: saved for ctype 1/3, even if empty. `coupon_printable`: saved for ctype 2.
  - `coupon_url` and `coupon_affiliate`: saved only if non-empty.
  - Store `store_url` = the row's `coupon_affiliate`, for every processed row with an affiliate link.
- **Locks** (`affiliate-registry.php`):
  - A tracking `store_url` is not written to a store with `_km_clean_url`.
  - A tracking `coupon_affiliate` is not written over a clean link whose host is in `km_aff_noaff` (+ `cedok.cz`).
- **`pmxi_saved_post`:**
  - The mixit guard: a title containing the word *mixit*, or a store in `{mixit-cz: svetplodu-cz}`, deletes the
    coupon and its empty store.
  - `_km_disc_rank`: stored as a string.
- **Blacklist** (Apps Script `KM_EXCLUDED_STORES`): fondee, superdry, susenemasopelant, exasoft, bergam,
  royalfashion, havlikovaapoteka, mixit. Matching rows are skipped. No current row matches.

### After the six jobs

- **`kuponmat_sync_coupon_expiry`**
  - Feed dates are parsed by `kuponmat_expiry_parse_date`. A date without a time means the end of that day in
    Europe/Prague. The unique-key lookup is global across imports.
  - **Feed-missing:** a published coupon whose row is no longer in its tab gets `expire = now − 1 h`. The
    original expiry is kept in `km_feed_missing` and restored when the row returns. Safety limits: the tab has at
    least 10 rows, at least 60 % of the live coupons are in the feed, and at most 40 % would be expired. A store's
    last live coupon is never expired.
  - `km_feed_live_ids`: the PHP by-reference bug is replicated on purpose (see the open questions).
- **`kuponmat_seasonal_expiry`:** the 8 regex rules (Black Friday, Vánoce, …) on published coupons that have no
  expiry.
- **`kuponmat_store_hygiene`:** stores that share a name key and a real coupon host are merged, at most 5 per run,
  unless the pair is in `km_store_dupes_ok`. A merge moves the coupons (finance hook included), copies the logo,
  deletes the dropped term and adds a 301 in `km_store_slug_redirects`. Pairs that are not merged are printed as
  `store_review`.
- **Term counts:** the number of published coupons, recomputed for touched terms.
- **`km_expiry_last_sync`:** bumped when it is at least 6 h old. The templates print it as "verified" and as
  dateModified.

## Deliberate deviations from WP

- The sync runs after every import run. WP ran it at most every 6 h, but the data is the same: the import itself
  sets the sentinel, and the sync puts the feed date back.
- `km_store_blocked` and `km_store_hygiene` (diagnostics options) are not written. The same information is printed
  and stored in `--report`.
- The finance category hook (`set_object_terms` → `pujcky-a-finance`) is **not** applied to imported rows, because
  WPAI writes term relationships directly and the hook never fired for imports. Evidence: eHUB coupons of finance
  stores from Dec 23 have no category, and innogy job-6 coupons stay in "Služby". Older finance coupons carry
  `pujcky-a-finance` from earlier sweeps; they keep it until their row changes.
- **`_km_aff_prev` lock:** this meta was dropped by the seed (DROP_META), so the coupon lock is approximated.
- **Bootstrap:** the first run, without `import-state.json`, compares each row with the post instead of hashing.
  - A row whose re-import would not change the post is only hashed.
  - Tab 6 rows rarely change. A tab-6 row whose `last_updated` is not after the post's last save is kept as WP
    has it, because WP-side edits win until the row changes. These are listed as `bootstrap_kept`: 97 today.
    - 87 are categories re-assigned in WP. 72 are old Sheet names → new WP categories, e.g. "Móda a doplňky"
      → "Pánská a dámská móda". The other 15 are the finance sweep "Služby" → "Půjčky a finance".
    - 5 are `status` edits.
    - 5 are Slevomat links with UTM parameters.
  - When one of these rows changes in the Sheet, the Sheet value wins, as on WP. That can mean an old category
    name: "Elektronika a elektro" would be created as a new category. Clean up the Sheet's category column.
  - Run the bootstrap once on the freshly seeded data, and commit `data/import-state.json` with it.

## Parity (23. 12. 2026, Sheet CSVs of 12:47 CET, export ~11:00)

- **Data:**
  - Jobs 1–5 (998 rows): all unchanged after the store aliases.
  - Job 6 (8,665 unique rows): all unchanged.
  - The run changed 2 posts and 1 option, both from Sheet changes after the WP sync:
    - Awin Takko expiry: Sheet 22. 12. vs WP 21. 12.; both are already expired.
    - One store count in `km_feed_live_ids`, which depends on the clock.
  - No term changed, and no post was created or deleted.
- **Stores:** all 1,743 stores in the snapshot match on all of these: active coupon set (page 1 and the snapshot
  pages), expiry (`data-expire-ts`), ctype (badge), code (`partial-code`), and order inside each topic group. The
  order check uses `mainTaxQuery` order, then the stable `kuponmat_v2_sort_by_discount`. One store was skipped:
  nabubli-cz has no snapshot page (it is merged).
- **Synthetic run** (new rows, a new store with `&`, a new category, a blocked name, a changed row, 20 rows
  removed from tab 1): created posts, terms, counts and meta match the WP rules. Feed-missing expired 17 coupons
  and protected 8 last-coupon stores; `km_feed_missing` was filled in.

## Open questions

1. **`km_feed_live_ids` bug (WP):** for imports 1, 2, 3 and 5 the option holds `{store term_id: live count}`
   instead of post ids, because PHP overwrites `$live` by reference. It is replicated, and
   `src/tpl/store-helpers.ts` reads it faithfully. Fix it on both sides together, or keep it.
2. **Blocked store names leave coupons without a store** (9 rows/day: Lelosi Europe ×3, Ochranneskla.eu,
   Lovemosh.eu, Shop.Telly.cz, Foreo, Ecosupplements EU, Najáda.games CZ, eshop.penerini.cz). WP behaves the same;
   the runbook says this was meant to attach the existing store. The fix is an entry in `store_aliases.json` (or
   `STORE_RENAME` in the Apps Script).
3. **`store_aliases.json` is inferred:** 15 names that WP mapped to existing stores (Samsung CZ → Samsung.com,
   PIXIE CREW → Pixiecrew.cz, …). The real WPAI mapping rules are not in the export. A new name variant from a feed
   will hit the duplicate block until it is added.
4. **Duplicate `muj_482`–`muj_490`** in tab 6, with two different stores each: the last row wins, as on WP. The
   Sheet should give the second block new ids.
5. **Tab-6 rows with empty `status` and `last_updated` (658):** `''` is imported as `publish`. Five of them were
   set to draft in WP by hand and are kept until their row changes.
6. **Coupons without a `couponis_coupon_data` row** are seeded as an all-`null` cdata object. `coupons.ts`
   checks `!p.cdata`, so it would show them; they do not exist today. New posts always get cdata (ctype is
   required).
7. **`km_expiry_last_sync`** is bumped every 6 h, which makes 4 data commits (and builds) a day even when no coupon
   changed. That is faithful (the store pages print it), but the build could skip a diff that touches only that
   key.

## GitHub Actions

`.github/workflows/import.yml` (draft):
- Runs at minute 12 and 42 of each hour.
- Runs the import, commits `data/` if it changed, then starts the site build in quick mode with
  `gh workflow run build.yml -f quick=true`. A push made with `GITHUB_TOKEN` does not trigger workflows, but
  `workflow_dispatch` does.
- Needs `contents: write` and `actions: write`, and no secrets.
- Each run takes ~1 minute. In a **private** repo that is ~1,450 runner-minutes a month, over most of the shared
  2,000-minute Free quota. Keep the repo public, or lower the frequency.
- The build workflow (`build.yml` with a `quick` input) does not exist yet. Adjust the name or input once it does.
