# kuponmat.cz — WordPress → Astro (static, Cloudflare Pages), 1:1

Goal: every live URL renders the same HTML (same SEO head, same markup/classes, same texts), built statically.
Plan: `~/.claude/plans/jsi-senior-web-desgner-mutable-crystal.md`.

## Sources of truth
- PHP theme being ported: `/home/kenny/ai/weby/kuponmat/redesign-v2/couponis-child/` (functions.php, includes/*, templates).
- Parent theme + Couponis plugin PHP (read-only copies): `/home/kenny/ai/tmp/km-cz-migrace/parent/` (couponis, couponis-demo, couponis-import).
- Live snapshot (reference HTML, 23. 12. 2026): `/home/kenny/ai/tmp/km-cz-migrace/snapshot/` — `meta.jsonl` (path, status, location, head meta) + `html/<sha1>.html.gz`.
- Live coupon modal samples (admin-ajax show_code): `/home/kenny/ai/tmp/km-cz-migrace/modal-samples/`.
- Data = WP database export: `data/*.jsonl` (seeded by `pipeline/seed_from_export.py`, later updated by the import pipeline).

## Code layout
- `src/wp/db.ts` — in-memory WP DB (terms, posts, meta, options, attachments, rendered content of posts/pages).
- `src/wp/wp.ts` — WP core shim with PHP names (esc_html, get_term_meta, get_permalink, wp_get_attachment_image, date_i18n…).
- `src/wp/coupons.ts` — coupon main query (expired filter + ordering identical to WP), pagination.
- `src/wp/chrome.ts` — head (Rank Math block + assets), header, footer, wp_footer tail. `renderDocument(ctx, main)`.
- `src/wp/seo.ts` — JSON-LD graph node builders; `src/tpl/rankmath.ts` — Rank Math title/desc/robots helpers.
- `src/wp/theme.ts` — small shared theme helpers (breadcrumbs, cs_plural…).
- `src/tpl/<family>*.ts` — template ports: functions returning `{ ctx: PageCtx, main: string }` (main = the `<main>…</main>` HTML exactly as the PHP template echoes it).
- `src/pages/**` — Astro routes; each is a thin wrapper: `getStaticPaths()` + `<Wp ctx main />`. Guard with `only('<family>')` from `src/wp/only.ts`.

## Rules
- Port PHP logic faithfully (same conditions, same order, same strings). Keep PHP function names in TS (snake_case) so the port can be diffed.
- Media URLs: `https://media.kuponmat.cz/wp-content/uploads/...` (R2 mirror). Theme assets stay at `https://kuponmat.cz/wp-content/themes/...` (served from `public/`).
- No server: anything that was admin-ajax / REST / `?cout=` redirects must become static JSON in `public/km-data/` + small client JS.
- Time: `time()` comes from `KM_NOW_TS` (build time). WP site timezone is UTC (date_i18n/current_time/strtotime = UTC); only code that explicitly uses Europe/Prague in PHP does so in TS.
- Shared files (`src/wp/*`, `src/layouts/*`, `src/tpl/pages.ts`): only additive changes; put family-specific helpers in your own `src/tpl/<family>-*.ts`.
- Never put credentials or personal data into this repo (public).

## Build & check
```
export PATH=~/.nvm/versions/node/v22.24.0/bin:$PATH
KM_ONLY=stores KM_OUT=./dist-stores KM_CACHE=./.cache-stores KM_NOW_TS=$(date -d '2026-12-23 12:00' +%s) pnpm build
python3 tools/parity.py --dist dist-stores --prefix /shop/          # summary per section + worst pages
python3 tools/parity.py --dist dist-stores --diff /shop/mironet-cz/ # head + content diff of one page
```
Parity target: head fields identical (title, description, robots, canonical, hreflang, og:type/og:image, JSON-LD @types, H1) and body ratio ≥ 0.97.
Volatile live bits (counts that changed after the export, CF email obfuscation, WP Rocket lazyload) are acceptable differences.
