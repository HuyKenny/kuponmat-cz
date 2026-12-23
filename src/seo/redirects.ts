/**
 * Cloudflare Pages `_redirects` + `_headers` generated at build time.
 *
 * Budget (Pages Free): 2,000 static + 100 dynamic rules, `_headers` max 100 rules. A static host cannot run the
 * WordPress redirect handlers (src/seo/resolve.ts is their port), so:
 *   1. STATIC exact rules for every URL that matters: data-driven sources (store slug map, post redirects, old
 *      slugs, legacy store/category maps, Rank Math redirections) + every URL Google/visitors know (GSC pages
 *      16 months, 404 inventory 22. 12., CF 404 log, live redirect snapshot). Target = final hop (no chains).
 *      If more than KM_MAX_STATIC (default 1,900) qualify, the lowest-weight ones go to an overflow CSV for
 *      Cloudflare Bulk Redirects (account level, 10,000 free) — see .km-gen/bulk-redirects-overflow.csv.
 *   2. DYNAMIC rules (placeholders/splats) only for legacy prefixes with no live pages underneath
 *      (/coupon-store/, /coupon-category/, /coupon/, /kasina/, /kupon/page/, /wp-content/uploads/, feeds, /search/).
 *      Splats over live paths are forbidden: Pages applies _redirects BEFORE static assets.
 *   3. Everything else (e.g. /kupon/<slug>/ of a live coupon nobody has linked yet, /shop/<dead>/, out-of-range
 *      pagination) falls through to the 404 page, where km-out.js resolves it client-side from /km-data/ JSON
 *      (same logic as redirect404.php) and calls location.replace(). Bots see a 404 there — see report.
 * The letáky agent's rules (src/gen/letaky-redirects.json) are merged in front of ours.
 * Build guard: throws when static > 1,900 or dynamic > 90 (KM_MAX_STATIC / KM_MAX_DYNAMIC override).
 */
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../wp/db';
import { get_option, MEDIA } from '../wp/wp';
import { sitemapFiles } from './sitemaps';
import { kuponShards, kmHash, K_SHARDS } from './kmdata';
import { resolvePath, finalTarget, wpResolves, LEGACY_PAGE_MAP, LEGACY_STORES, GONE_STORES_MAP, REMOVED_ON_REQUEST, LEGACY_CATEGORY_SLUGS } from './resolve';

const MAX_STATIC = Number(process.env.KM_MAX_STATIC || 1900);
const MAX_DYNAMIC = Number(process.env.KM_MAX_DYNAMIC || 90);
const SNAP = process.env.KM_SNAPSHOT_DIR || path.resolve(process.cwd(), '../../tmp/km-cz-migrace/snapshot');
const AUDIT = process.env.KM_404_AUDIT_DIR || path.resolve(process.cwd(), '../../reports/kuponmat-audit/404-2026-12-22');
const GEN_DIR = path.resolve(process.cwd(), '.km-gen');

export interface Rule { from: string; to: string; code: number; via: string; weight: number }

/* ---------- inputs ---------- */
function readJson(f: string): any { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
function readJsonl(f: string): any[] {
  try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
}
const toPath = (u: string): string => {
  const s = String(u || '').trim();
  if (!s) return '';
  const p = s.replace(/^https?:\/\/(www\.)?kuponmat\.cz/i, '');
  return p.startsWith('/') ? p : /^https?:\/\//.test(p) ? p : '/' + p;
};
const pathOnly = (u: string) => u.split('#')[0].split('?')[0];

interface Known { weight: number; liveFinal?: string | null; liveStatus?: number }

/** URLs that matter: GSC 16 months (weight = impressions), 404 inventory, CF 404 log, live redirect snapshot.
 *  Frozen into data/legacy-urls.json (committed) so CI builds give the same rules: KM_FREEZE_LEGACY=1 rewrites it
 *  from the raw local inputs (SNAP / AUDIT); otherwise the frozen file wins when it exists. */
const LEGACY_FILE = path.resolve(process.cwd(), 'data/legacy-urls.json');
function knownUrls(): Map<string, Known> {
  if (process.env.KM_FREEZE_LEGACY !== '1' && fs.existsSync(LEGACY_FILE)) {
    const rows: [string, number, number | null, string | null][] = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
    return new Map(rows.map(([p, w, st, fin]) => [p, { weight: w, ...(st != null ? { liveStatus: st } : {}), ...(fin !== undefined && st != null ? { liveFinal: fin } : {}) }]));
  }
  const out = knownUrlsRaw();
  if (process.env.KM_FREEZE_LEGACY === '1') {
    const rows = [...out.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([p, k]) => [p, k.weight, k.liveStatus ?? null, k.liveFinal ?? null]);
    fs.writeFileSync(LEGACY_FILE, '[\n' + rows.map((r) => JSON.stringify(r)).join(',\n') + '\n]\n');
  }
  return out;
}
function knownUrlsRaw(): Map<string, Known> {
  const out = new Map<string, Known>();
  const add = (p: string, k: Partial<Known>) => {
    if (!p || /^https?:/.test(p) || p.includes('?')) return;
    const cur = out.get(p) || { weight: 0 };
    out.set(p, { ...cur, ...k, weight: Math.max(cur.weight, k.weight ?? 0) });
  };
  const gsc = readJson(path.join(AUDIT, 'gsc-pages-cz.json')) || {};
  const status = readJson(path.join(AUDIT, 'status-cz.json')) || {};
  for (const [u, imp] of Object.entries(gsc)) add(toPath(u), { weight: 1 + Number(imp || 0) });
  // first-hop statuses (22. 12.) — followed later through our own chain
  for (const [u, v] of Object.entries<any>(status)) add(toPath(u), { liveStatus: Number(v[0]), liveFinal: v[1] ? toPath(v[1]) : null });
  // 404 inventory after the 22. 12. fix: [url, final status, final url, hops] — authoritative final targets
  for (const r of readJson(path.join(AUDIT, 'fixed-cz.json')) || []) {
    if (r[1] === 200 && r[2]) add(toPath(r[0]), { weight: 1, liveStatus: 301, liveFinal: toPath(r[2]) });
  }
  for (const [p, n] of Object.entries<any>(readJson(path.join(AUDIT, 'cf-404-kuponmat.cz.json')) || {})) add(p, { weight: 1 + Number(n || 0) });
  // live snapshots 23. 12. (first hop, not followed)
  for (const r of [...readJsonl(path.join(SNAP, 'meta.jsonl')), ...readJsonl(path.join(SNAP, 'redirects.jsonl'))]) {
    if (!r.path) continue;
    const st = Number(r.status);
    add(r.path, { weight: 1, liveStatus: st, liveFinal: st >= 300 && st < 400 && r.location ? toPath(r.location) : null });
  }
  return out;
}

/** Data-driven redirect sources (always kept, high weight). */
function dataSources(): string[] {
  const o: string[] = [];
  for (const k of Object.keys(get_option<Record<string, string>>('km_store_slug_redirects', {}) || {})) o.push(`/shop/${k}/`);
  for (const k of Object.keys(get_option<Record<string, string>>('km_post_redirects', {}) || {})) o.push(`/${k}/`);
  for (const p of db().posts) {
    if (p.status !== 'publish' || (p.type !== 'post' && p.type !== 'page')) continue;
    const v = p.meta?._wp_old_slug;
    const olds = v == null ? [] : typeof v === 'object' && '__multi__' in v ? v.__multi__ : [v];
    for (const s of olds) o.push(`/${s}/`);
  }
  for (const k of Object.keys(LEGACY_PAGE_MAP)) o.push(`/${k}/`);
  for (const k of [...Object.keys(LEGACY_STORES), ...Object.keys(GONE_STORES_MAP), ...Object.keys(REMOVED_ON_REQUEST)]) o.push(`/shop/${k}/`, `/coupon-store/${k}/`);
  for (const k of LEGACY_CATEGORY_SLUGS) o.push(`/kupony/${k}/`, `/coupon-category/${k}/`);
  for (const k of ['voucher-website', 'finance', 'hracky', 'nabytek', 'cestovani', 'elektronika-vsechno-pro-domacnost']) o.push(`/kupony/${k}/`);
  for (const r of db().rmRedirections) {
    for (const m of String(r.sources).matchAll(/s:7:"pattern";s:\d+:"([^"]*)"/g)) o.push(`/${m[1].replace(/^\/+|\/+$/g, '')}/`);
  }
  o.push('/kupon/', '/kupon', '/kasina/', '/kasina');
  for (const k of ['nabytek-skladem-slevy-az-40-na-dubok-cz-sk', 'nabytek-v-nabidce-slevy-az-40-na-dubok-cz',
    'profesionalni-vybaveni-s-dopravou-a-podporou-z-evropy-na-expondo-cz-2', 'sleva-12-na-sortiment-kavy-a-caje-na-kafista-cz']) o.push(`/kupon/${k}/`);
  return o;
}

/* ---------- dynamic rules ---------- */
export const DYNAMIC: [string, string, number][] = [
  ['/coupon-store/:slug/page/*', '/shop/:slug/', 301],
  ['/coupon-store/:slug/', '/shop/:slug/', 301],
  ['/coupon-store/:slug', '/shop/:slug/', 301],
  ['/coupon-category/:slug/page/*', '/kupony/:slug/', 301],
  ['/coupon-category/:slug/', '/kupony/:slug/', 301],
  ['/coupon-category/:slug', '/kupony/:slug/', 301],
  ['/coupon/*', '/slevove-kupony/', 301],
  // WP Rocket minify cache paths (still referenced by /akce/ pages built from the WP shell) -> original theme files
  ['/wp-content/cache/min/1/*', '/:splat', 301],
  ['/kupon/page/*', '/slevove-kupony/', 301],
  ['/kasina/*', '/kupony/kasina/', 301],
  ['/category/*', '/:splat', 301], // Rank Math strip_category_base: /category/x/ → /x/
  ['/shop/:slug/feed/', '/shop/:slug/', 301],
  ['/kupony/:slug/feed/', '/kupony/:slug/', 301],
  ['/search/:q/', '/hledani/?keyword=:q', 302],
  ['/search/:q', '/hledani/?keyword=:q', 302],
  ['/wp-content/uploads/*', `${MEDIA}/wp-content/uploads/:splat`, 301],
];
/** What a dynamic rule would do with a concrete path (to drop static rules it already covers). */
function dynamicTarget(p: string): string | null {
  let m: RegExpMatchArray | null;
  if ((m = p.match(/^\/coupon-store\/([^/]+)(?:\/page\/.*|\/)?$/))) return `/shop/${m[1]}/`;
  if ((m = p.match(/^\/coupon-category\/([^/]+)(?:\/page\/.*|\/)?$/))) return `/kupony/${m[1]}/`;
  if (/^\/coupon\/.+/.test(p) || /^\/kupon\/page\/.+/.test(p)) return '/slevove-kupony/';
  if (/^\/kasina\/.+/.test(p)) return '/kupony/kasina/';
  return null;
}

/* ---------- static rules that are not WP handlers but live behaviour of the server ---------- */
const FIXED: [string, string, number][] = [
  ['/sitemap.xml', '/sitemap_index.xml', 301], // Rank Math
  ['/wp-sitemap.xml', '/sitemap_index.xml', 301], // Rank Math (core sitemap disabled)
  ['/favicon.ico', `${MEDIA}/wp-content/uploads/2026/10/kuponmat-site-icon-40x40.png`, 302], // WP site icon
  // /feed/ itself is served as RSS by the blog family (src/pages/feed/index.html.ts), see headersFile()
  ['/comments/feed/', '/', 301],
];

/* ---------- other families' rules: src/gen/*-redirects.json (letáky, blog, ...) ---------- */
function letakyRules(): { from: string; to: string; code: number }[] {
  const dir = path.resolve(process.cwd(), 'src/gen');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('-redirects.json')).sort() : [];
  const rows: any[] = [];
  for (const f of files) {
    const j = readJson(path.join(dir, f));
    if (!j) continue;
    rows.push(...(Array.isArray(j) ? j : Array.isArray(j.rules) ? j.rules : Object.entries(j).map(([from, to]) => ({ from, to }))));
  }
  return rows.map((r) => (Array.isArray(r) ? { from: r[0], to: r[1], code: Number(r[2] || 301) } : { from: r.from ?? r.source, to: r.to ?? r.target ?? r.destination, code: Number(r.code ?? r.status ?? 301) }))
    .filter((r) => r.from && r.to);
}
const isDynamic = (from: string) => /[*:]/.test(from);

/* ---------- build ---------- */
export interface RedirectBuild { staticRules: Rule[]; dynamicRules: [string, string, number][]; overflow: Rule[]; mismatches: any[]; stats: Record<string, number> }

let _build: RedirectBuild | null = null;
export function buildRedirects(): RedirectBuild {
  if (_build) return _build;
  const stats: Record<string, number> = {};
  const inc = (k: string) => { stats[k] = (stats[k] || 0) + 1; };
  const known = knownUrls();
  const rules = new Map<string, Rule>();
  const mismatches: any[] = [];

  const liveFinalOf = (p: string): string | null => {
    // follow live first hops we know about, then our own chain for the rest
    let cur = p;
    const seen = new Set<string>();
    for (let i = 0; i < 8; i++) {
      const k = known.get(cur) ?? known.get(pathOnly(cur));
      if (!k || !k.liveFinal || seen.has(cur)) break;
      seen.add(cur);
      cur = k.liveFinal;
    }
    if (cur === p) return null;
    const ours = /^https?:/.test(cur) ? null : finalTarget(pathOnly(cur));
    return ours ? ours.to : cur;
  };

  // live redirects that were wrong guesses of WP's redirect_guess_404_permalink (a coupon that merely mentions the
  // store); the static site sends them to the store itself instead of copying the bug
  const LIVE_BUG_FIX: Record<string, string> = {
    '/coupon-store/alza/': '/shop/alza-cz/',
    '/coupon-store/twisto/': '/shop/twisto-cz/',
  };
  const consider = (from: string, weight: number, k?: Known) => {
    if (!from.startsWith('/') || /\s/.test(from) || from.length > 400) return;
    if (LIVE_BUG_FIX[from]) { if (!rules.has(from)) rules.set(from, { from, to: LIVE_BUG_FIX[from], code: 301, weight: Math.max(weight, 1e6), via: 'live-bug-fix' } as any); return; }
    if (rules.has(from)) { rules.get(from)!.weight = Math.max(rules.get(from)!.weight, weight); return; }
    const ours = finalTarget(from, { guess: !!(k && k.liveFinal) });
    const live = k && k.liveStatus && k.liveStatus >= 300 && k.liveStatus < 400 ? liveFinalOf(from) : null;
    let to: string | null = ours ? ours.to : null;
    let via = ours ? ours.via : '';
    if (live && (!to || to !== live)) {
      const norm = (u: string) => u.replace(/\/+$/, '') || '/';
      if (!to || norm(to) !== norm(live)) {
        mismatches.push({ from, ours: to, live, via });
        // a URL WordPress serves in our model must not be shadowed by a live-observed redirect
        const p = decodeURI(pathOnly(from)).replace(/^\/+|\/+$/g, '');
        if (!to && wpResolves(p)) { inc('skip-live-but-page'); return; }
        to = live; via = 'live-observed';
      }
    }
    if (!to) return;
    if (to === from || to.replace(/\/+$/, '') === from.replace(/\/+$/, '')) return;
    if (to === 'https://kuponmat.cz' || to === '') to = '/';
    rules.set(from, { from, to, code: 301, via, weight });
  };

  for (const p of dataSources()) consider(p, 1_000_000);
  for (const [p, k] of known) consider(p, k.weight, k);

  // drop what dynamic rules reproduce exactly
  const statics: Rule[] = [];
  for (const r of rules.values()) {
    if (dynamicTarget(r.from) === r.to) { inc('covered-by-dynamic'); continue; }
    statics.push(r);
  }
  for (const [from, to, code] of FIXED) statics.push({ from, to, code, via: 'fixed', weight: 2_000_000 });
  // letáky agent's rules first (they own /letak/ and /letaky/)
  const lr = letakyRules();
  const dyn: [string, string, number][] = [];
  const lStatic: Rule[] = [];
  for (const r of lr) {
    if (isDynamic(r.from)) dyn.push([r.from, r.to, r.code]);
    else lStatic.push({ from: r.from, to: r.to, code: r.code, via: 'letaky', weight: 3_000_000 });
  }
  const lFrom = new Set(lStatic.map((r) => r.from));
  const ours = statics.filter((r) => !lFrom.has(r.from));
  for (const r of ours) inc(`via:${r.via.split('>')[0]}`);
  ours.sort((a, b) => b.weight - a.weight || (a.from < b.from ? -1 : 1));
  const budget = Math.max(0, MAX_STATIC - lStatic.length);
  const keep = ours.slice(0, budget);
  const overflow = ours.slice(budget);
  dyn.push(...DYNAMIC);
  const staticRules = [...lStatic, ...keep];
  stats.static = staticRules.length; stats.dynamic = dyn.length; stats.overflow = overflow.length; stats.mismatches = mismatches.length;
  stats.letakyStatic = lStatic.length;
  if (staticRules.length > MAX_STATIC) throw new Error(`_redirects: ${staticRules.length} static rules > ${MAX_STATIC}`);
  if (dyn.length > MAX_DYNAMIC) throw new Error(`_redirects: ${dyn.length} dynamic rules > ${MAX_DYNAMIC}`);
  _build = { staticRules, dynamicRules: dyn, overflow, mismatches, stats };
  writeGen(_build);
  return _build;
}

function writeGen(b: RedirectBuild) {
  try {
    fs.mkdirSync(GEN_DIR, { recursive: true });
    const csv = ['source_url,target_url,status_code,preserve_query_string,subpath_matching'];
    for (const r of b.overflow) csv.push(`kuponmat.cz${r.from},${/^https?:/.test(r.to) ? r.to : 'https://kuponmat.cz' + r.to},${r.code},true,false`);
    fs.writeFileSync(path.join(GEN_DIR, 'bulk-redirects-overflow.csv'), csv.join('\n') + '\n');
    // Proposal only: every published /kupon/<slug>/ (live 301 → store) not already in _redirects, newest first,
    // capped at 9,000 rows (Free Bulk Redirects: 10,000 URL redirects per account). Without it these URLs are
    // 404 + client-side redirect by km-out.js (users fine, crawlers see 404).
    const have = new Set(b.staticRules.map((r) => r.from));
    const kcsv = ['source_url,target_url,status_code,preserve_query_string,subpath_matching'];
    const shards = kuponShards();
    const pub = (db().postsByType.get('coupon') || []).filter((x) => x.status === 'publish')
      .sort((x, y) => String(y.modified_gmt).localeCompare(String(x.modified_gmt)) || x.id - y.id);
    for (const x of pub) {
      const from = `/kupon/${x.slug}/`;
      const st = shards[kmHash(x.slug) % K_SHARDS][x.slug];
      if (!st || have.has(from) || kcsv.length > 9000) continue;
      kcsv.push(`kuponmat.cz${from},https://kuponmat.cz/shop/${st}/,301,true,false`);
    }
    fs.writeFileSync(path.join(GEN_DIR, 'bulk-redirects-kupon.csv'), kcsv.join('\n') + '\n');
    fs.writeFileSync(path.join(GEN_DIR, 'redirects-report.json'), JSON.stringify({ stats: b.stats, mismatches: b.mismatches }, null, 1));
  } catch { /* report only */ }
}

const enc = (p: string) => p.replace(/ /g, '%20');
export function redirectsFile(): string {
  const b = buildRedirects();
  const L: string[] = [
    '# Generated by src/seo/redirects.ts at build time — do not edit (kuponmat.cz, Cloudflare Pages).',
    `# static ${b.staticRules.length}/${MAX_STATIC}, dynamic ${b.dynamicRules.length}/${MAX_DYNAMIC}, overflow to Bulk Redirects ${b.overflow.length}`,
  ];
  for (const r of b.staticRules) L.push(`${enc(r.from)} ${enc(r.to)} ${r.code}`);
  for (const [f, t, c] of b.dynamicRules) L.push(`${f} ${t} ${c}`);
  return L.join('\n') + '\n';
}

/** `_headers` — live parity for robots/caching of non-HTML files (max 100 rules). */
export function headersFile(): string {
  const H: string[] = [
    '# Generated by src/seo/redirects.ts — kuponmat.cz on Cloudflare Pages',
    '/*',
    '  X-Content-Type-Options: nosniff',
    // hardening (23. 12. 2026): no framing by other sites (clickjacking), no powerful browser APIs, referrer = origin only
    // cross-site (the browser default, made explicit). HSTS is set on the zone (Cloudflare SSL/TLS → Edge certificates).
    '  X-Frame-Options: SAMEORIGIN',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    // preview + per-deployment hosts must never be indexed (only kuponmat.cz is canonical)
    'https://:project.pages.dev/*',
    '  X-Robots-Tag: noindex',
    'https://:version.:project.pages.dev/*',
    '  X-Robots-Tag: noindex',
    ...['sitemap_index.xml', 'main-sitemap.xsl', ...sitemapFiles().map((f) => f.name)].flatMap((n) => [`/${n}`, '  X-Robots-Tag: noindex']),
    '/rozcestnik-obchodu.xml',
    '  X-Robots-Tag: noindex, follow',
    '/rozcestnik-letaku.xml',
    '  X-Robots-Tag: noindex, follow',
    '/robots.txt',
    '  Cache-Control: public, max-age=300',
    '/feed/', // RSS of the blog family, emitted as feed/index.html
    '  ! Content-Type',
    '  Content-Type: application/rss+xml; charset=UTF-8',
    '/km-data/*',
    '  X-Robots-Tag: noindex, nofollow',
    '  Cache-Control: public, max-age=600',
    '  Access-Control-Allow-Origin: *',
    '/wp-content/themes/*',
    '  Cache-Control: public, max-age=31536000',
    '/wp-content/plugins/*',
    '  Cache-Control: public, max-age=31536000',
    '/wp-includes/*',
    '  Cache-Control: public, max-age=31536000',
  ];
  return H.join('\n') + '\n';
}

export { resolvePath };
