/**
 * Port of every WordPress redirect the live site performs for a request PATH (query strings are handled
 * client-side, see km-out.js). Order follows the WP hook order on live:
 *
 *   wp@1   kuponmat_legacy_taxonomy_redirects, kuponmat_legacy_coupon_detail_redirect (404 only),
 *          kuponmat_old_slug_redirect_early, kuponmat_legacy_page_redirects (404 only)       — functions.php
 *   wp@10  Rank Math "redirect attachment URLs" (not reproducible: attachment slugs are not exported)
 *   wp@11  Rank Math Redirections module (data/rm-redirections.json)
 *   tr@0   kasina.php old URLs, kuponmat_seo_redirect_coupon_archive (/kupon/ → /slevove-kupony/)
 *   tr@1   kuponmat_store_slug_redirects, kuponmat_kupon_slug_redirects, km_post_redirects (redesign.php)
 *   tr@2   kuponmat_kupon_single_to_store (every live /kupon/<slug>/ → its store)
 *   tr@10  wp_old_slug_redirect (core, coupons by _wp_old_slug), redirect_guess_404_permalink (core)
 *   tr@20  km_redirect_404 (includes/redirect404.php)
 *
 * `resolvePath()` returns the FIRST hop like WordPress; `finalTarget()` follows our own chain.
 * Targets are site-relative paths ("/shop/x/") or absolute URLs for external hosts.
 */
import { db, type Post, type Term } from '../wp/db';
import { get_option, sanitize_title } from '../wp/wp';
import { mainTaxQuery, STORE_PER_PAGE, COUPONS_PER_PAGE } from '../wp/coupons';

const COLL = new Intl.Collator('und', { sensitivity: 'base' });

/* ---------- lookups ---------- */
const termBySlug = (tax: string, slug: string): Term | null => db().termBySlug.get(`${tax}:${slug}`) ?? null;
export const storeUrl = (slug: string): string => (termBySlug('coupon-store', slug) ? `/shop/${slug}/` : '');
export const catUrl = (slug: string): string => (termBySlug('coupon-category', slug) ? `/kupony/${slug}/` : '');

function metaValues(meta: any, key: string): string[] {
  const v = meta?.[key];
  if (v === undefined || v === null) return [];
  if (typeof v === 'object' && !Array.isArray(v) && '__multi__' in v) return (v.__multi__ as any[]).map(String);
  if (Array.isArray(v)) return v.map(String);
  return [String(v)];
}

let _pub: Map<string, Post> | null = null; // `${type}:${slug}` → published post
function published(type: string, slug: string): Post | null {
  if (!_pub) {
    _pub = new Map();
    for (const p of db().posts) if (p.status === 'publish') _pub.set(`${p.type}:${p.slug}`, p);
  }
  return _pub.get(`${type}:${slug}`) ?? null;
}
let _old: Map<string, Post> | null = null; // `${group}:${old_slug}` → published post (first by id)
function byOldSlug(group: 'postpage' | 'coupon', slug: string): Post | null {
  if (!_old) {
    _old = new Map();
    for (const p of [...db().posts].sort((a, b) => a.id - b.id)) {
      if (p.status !== 'publish') continue;
      const g = p.type === 'coupon' ? 'coupon' : p.type === 'post' || p.type === 'page' ? 'postpage' : null;
      if (!g) continue;
      for (const o of metaValues(p.meta, '_wp_old_slug')) if (!_old.has(`${g}:${o}`)) _old.set(`${g}:${o}`, p);
    }
  }
  return _old.get(`${group}:${slug}`) ?? null;
}
/** wp_get_post_terms($id, 'coupon-store') — ordered by name. */
function firstStoreOf(p: Post): Term | null {
  const ts: Term[] = [];
  for (const tt of p.tt) { const t = db().termByTT.get(tt); if (t && t.tax === 'coupon-store') ts.push(t); }
  ts.sort((a, b) => COLL.compare(a.name, b.name) || a.id - b.id);
  return ts[0] ?? null;
}
function pagePath(p: Post): string {
  const chain: string[] = [];
  let cur: Post | undefined = p;
  while (cur) { chain.unshift(cur.slug); cur = cur.parent ? db().postById.get(cur.parent) : undefined; }
  return chain.join('/');
}
function permalinkPath(p: Post): string {
  const front = String(db().options.page_on_front ?? '');
  if (p.type === 'page') return String(p.id) === front ? '/' : `/${pagePath(p)}/`;
  if (p.type === 'post') return `/${p.slug}/`;
  if (p.type === 'coupon') return `/kupon/${p.slug}/`;
  if (p.type === 'km_letak') return `/letak/${p.slug}/`;
  return '/';
}
let _pagePaths: Set<string> | null = null;
function pageExists(path: string): boolean {
  if (!_pagePaths) {
    _pagePaths = new Set();
    for (const p of db().postsByType.get('page') || []) if (p.status === 'publish') _pagePaths.add(pagePath(p));
  }
  return _pagePaths.has(path);
}

const _pages = new Map<number, number>();
/** Would WordPress resolve this path to a queried object (i.e. NOT is_404)? */
export function wpResolves(path: string): boolean {
  if (path === '') return true;
  const seg = path.split('/');
  let m: RegExpMatchArray | null;
  if (pageExists(path)) return true;
  if (seg.length === 1 && published('post', seg[0])) return true;
  if ((m = path.match(/^page\/\d+$/))) return true;
  if ((m = path.match(/^(shop|kupony)\/([^/]+)(?:\/page\/(\d+))?(?:\/feed)?$/))) {
    const t = termBySlug(m[1] === 'shop' ? 'coupon-store' : 'coupon-category', m[2]);
    if (!t) return false;
    if (!m[3]) return true;
    // WP max_num_pages of the archive main query (taxonomy-coupon-store.php 30 per page, categories 10)
    let n = _pages.get(t.id);
    if (n === undefined) { n = Math.max(1, Math.ceil(mainTaxQuery(t).length / (m[1] === 'shop' ? STORE_PER_PAGE : COUPONS_PER_PAGE))); _pages.set(t.id, n); }
    return Number(m[3]) <= n;
  }
  if ((m = path.match(/^coupon-tag\/([^/]+)(?:\/page\/\d+)?$/))) return !!termBySlug('coupon-tag', m[1]);
  if ((m = path.match(/^letaky\/([^/]+)(?:\/page\/\d+)?$/))) return !!termBySlug('km_letak_obchod', m[1]);
  if ((m = path.match(/^letak\/([^/]+)$/))) return !!published('km_letak', m[1]);
  if ((m = path.match(/^kupon\/([^/]+)$/))) return !!published('coupon', m[1]);
  if ((m = path.match(/^obchody\/pismeno\/[^/]+$/))) return true;
  // Rank Math strip_category_base: /<category-slug>/ and /blog/page/N/
  if (seg.length === 1 && db().terms.some((t) => t.tax === 'category' && t.slug === seg[0])) return true;
  if ((m = path.match(/^([^/]+)\/page\/\d+$/))) return pageExists(m[1]) || db().terms.some((t) => t.tax === 'category' && t.slug === m![1]);
  if (/^search\/[^/]+$/.test(path) || path === 'feed' || path === 'comments/feed') return true;
  if ((m = path.match(/^(.+)\/feed$/)) && !m[1].startsWith('kupon/')) return wpResolves(m[1]);
  return false;
}

/* ---------- functions.php ---------- */
const LEGACY_CATEGORY_MAP: Record<string, string> = {
  'moda-a-doplnky': 'panska-a-damska-moda', 'elektronika-a-elektro': 'elektronika-a-spotrebice', 'intimni-zdravi': 'lekarna-a-zdravi',
  sport: 'sport-a-vybaveni', 'hracky-pro-deti-a-miminka': 'detske-zbozi-a-hracky', 'hobby-a-kreativita': 'ostatni',
  'parfemy-a-kosmetika': 'kosmetika-zdravi-vyziva', 'deti-a-hracky': 'detske-zbozi-a-hracky', 'party-a-oslavy': 'kvetiny-a-darky',
  moda: 'panska-a-damska-moda', zdravi: 'kosmetika-zdravi-vyziva', jidlo: 'potraviny-a-napoje', darky: 'kvetiny-a-darky',
  'krasa-a-kosmetika': 'kosmetika-zdravi-vyziva', elektronika: 'elektronika-a-spotrebice', 'sperky-a-hodinky': 'doplnky-hodinky-a-sperky',
  'computer-hw': 'elektronika-a-spotrebice', 'health-food': 'zdrava-vyziva-a-superpotraviny', furniture: 'nabytek-a-bydleni',
};
export const LEGACY_CATEGORY_SLUGS = Object.keys(LEGACY_CATEGORY_MAP);

function kuponmat_legacy_taxonomy_redirects(path0: string): string {
  const path = path0.replace(/\/page\/\d+$/, '');
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^(?:kupony|coupon-category)\/([^/]+)$/))) {
    const slug = sanitize_title(m[1]);
    if (slug === 'page') return '';
    if (termBySlug('coupon-category', slug)) return path.startsWith('coupon-category/') ? `/kupony/${slug}/` : '';
    const to = LEGACY_CATEGORY_MAP[slug];
    return to ? catUrl(to) : '';
  }
  if ((m = path.match(/^coupon-store\/([^/]+)$/))) return storeUrl(sanitize_title(m[1]));
  return '';
}

const DOMAIN_TOKENS = new Set(['cz', 'sk', 'eu', 'com', 'net', 'de', 'pl', 'at', 'hu', 'io']);
export function kuponmat_store_from_dead_coupon_slug(slug: string): string {
  const tokens = slug.split('-');
  const n = tokens.length;
  if (n < 2) return '';
  const max = Math.min(6, n - 1);
  const cands: string[] = [];
  for (let k = max; k >= 1; k--) {
    const tail = tokens.slice(-k).join('-');
    if (tail.length < 4) continue;
    const prev = tokens[n - k - 1];
    if (prev !== 'na' && !DOMAIN_TOKENS.has(tokens[n - 1])) continue;
    cands.push(tail);
  }
  for (const c of cands) if (termBySlug('coupon-store', c)) return c;
  return '';
}

function kuponmat_legacy_coupon_detail_redirect(path: string): string {
  const m = path.match(/^(?:coupon|kupon)\/([^/]+)$/);
  if (!m) return '';
  const slug = sanitize_title(m[1]);
  if (!slug) return '';
  const live = published('coupon', slug);
  if (live) { const t = firstStoreOf(live); if (t) return `/shop/${t.slug}/`; }
  const s = kuponmat_store_from_dead_coupon_slug(slug);
  return s ? `/shop/${s}/` : '';
}

function kuponmat_old_slug_redirect_early(path: string): string {
  if (path === '' || path.includes('/')) return '';
  const slug = sanitize_title(path);
  if (!slug) return '';
  if (published('post', slug) || published('page', slug)) return '';
  const p = byOldSlug('postpage', slug);
  return p ? permalinkPath(p) : '';
}

export const LEGACY_PAGE_MAP: Record<string, string> = {
  'all-stores': '/obchody/', stores: '/obchody/', 'browse-coupons': '/slevove-kupony/',
  domu: '/', 'home-2': '/', 'home-2-2': '/', 'home-3': '/', 'homepage-as-list': '/', 'homepage-recash': '/',
  'greenshift-grid-homepage': '/', 'greenshift-homelist': '/', 'zasady-cookies': '/zasady-ochrany-osobnich-udaju/',
};

/* ---------- Rank Math Redirections ---------- */
let _rm: Map<string, string> | null = null;
function rmRedirections(path: string): string {
  if (!_rm) {
    _rm = new Map();
    for (const r of db().rmRedirections) {
      if (r.status !== 'active') continue;
      const pats = [...String(r.sources).matchAll(/s:7:"pattern";s:\d+:"([^"]*)";s:10:"comparison";s:\d+:"exact"/g)].map((x) => x[1]);
      for (const p of pats) _rm.set(p.replace(/^\/+|\/+$/g, ''), String(r.url_to).replace(/^https?:\/\/kuponmat\.cz/, ''));
    }
  }
  return _rm.get(path) ?? '';
}

/* ---------- template_redirect handlers ---------- */
function kasina(path: string): string {
  if (path !== 'kasina' && !path.startsWith('kasina/')) return '';
  const slug = sanitize_title(path.slice(7));
  return (slug && storeUrl(slug)) || '/kupony/kasina/';
}
function couponArchive(path: string): string {
  return path === 'kupon' || /^kupon\/page\/[0-9]+\/?$/.test(path) ? '/slevove-kupony/' : '';
}
function storeSlugMap(): Record<string, string> { return (get_option<Record<string, string>>('km_store_slug_redirects', {}) || {}) as Record<string, string>; }
function kuponmat_store_slug_redirects(path: string, rawNoSlash: boolean): string {
  let slug = '';
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^shop\/([^/]+)\/?$/))) slug = sanitize_title(m[1]);
  else if ((m = path.match(/^shop\/([^/]+)\/page\/\d+$/)) && termBySlug('coupon-store', m[1])) slug = m[1]; // is_tax('coupon-store')
  if (!slug) return '';
  const map = storeSlugMap();
  if (!map[slug]) {
    if (rawNoSlash && /^shop\/[^/]+$/.test(path) && termBySlug('coupon-store', slug)) return `/shop/${slug}/`;
    return '';
  }
  return storeUrl(sanitize_title(map[slug]));
}
const KUPON_SLUG_REDIRECTS: Record<string, string> = {
  'nabytek-skladem-slevy-az-40-na-dubok-cz-sk': 'dubok-cz',
  'nabytek-v-nabidce-slevy-az-40-na-dubok-cz': 'dubok-cz',
  'profesionalni-vybaveni-s-dopravou-a-podporou-z-evropy-na-expondo-cz-2': 'expondo',
  'sleva-12-na-sortiment-kavy-a-caje-na-kafista-cz': 'kafista-cz',
};
function kuponmat_kupon_slug_redirects(path: string): string {
  const m = path.match(/^kupon\/([^/]+)\/?$/);
  if (!m) return '';
  const slug = sanitize_title(m[1]);
  if (!KUPON_SLUG_REDIRECTS[slug] || published('coupon', slug)) return '';
  return storeUrl(KUPON_SLUG_REDIRECTS[slug]);
}
function kmPostRedirects(path: string): string {
  const map = (get_option<Record<string, string>>('km_post_redirects', {}) || {}) as Record<string, string>;
  return path !== '' && map[path] ? map[path] : '';
}
function kuponmat_kupon_single_to_store(path: string): string {
  const m = path.match(/^kupon\/([^/]+)$/);
  if (!m) return '';
  const p = published('coupon', m[1]);
  if (!p) return '';
  const t = firstStoreOf(p);
  return t ? `/shop/${t.slug}/` : '';
}
/** core wp_old_slug_redirect() — /kupon/<old>/ (post_type coupon) and /<old>/ (posts). */
function wp_old_slug_redirect(path: string): string {
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^kupon\/([^/]+)$/))) { const p = byOldSlug('coupon', m[1]); return p ? permalinkPath(p) : ''; }
  return '';
}

/* ---------- includes/redirect404.php ---------- */
const GONE_STORES: Record<string, string> = { 'royalfashion-cz': 'panska-a-damska-moda', 'exasoft-cz': 'elektronika-a-spotrebice', 'bergam-pl': 'kosmetika-zdravi-vyziva' };
export const REMOVED_ON_REQUEST: Record<string, string> = { 'mixit-cz': 'svetplodu-cz' };
export const LEGACY_STORES: Record<string, string> = {
  'dr-max-cz': 'shop:drmax-cz', 'shein-com': 'shop:sinsay-com', 'enbook-cz': 'shop:luxor-cz', 'knihydobrovsky-cz': 'shop:luxor-cz',
  'music-city-cz': 'shop:kytary-cz', 'cz-mobilfox-com': 'shop:mobilfox-com', 'mall-cz': 'shop:allegro-cz', amazon: 'shop:allegro-cz',
  'sonnentor-com-cs-cz': 'shop:sonnentor-com', 'atlasformen-cz': 'shop:zalando-cz', 'dajanarodriguez-cz': 'shop:answear-cz',
  'andreashop-cz': 'shop:aboutyou-cz', 'protein-cz': 'shop:myprotein-cz', 'penco-cz': 'shop:myprotein-cz', 'zooroyal-cz': 'chovatelske-potreby',
  'hbo-max': 'shop:skylink-cz', 'voyo-cz': 'shop:skylink-cz', 'dostupnyiphone-cz': 'shop:mp-cz', 'mobilego-cz': 'shop:mp-cz',
  'mobilmax-cz': 'shop:mp-cz', 'isaprio-cz': 'telefony-tablety-a-foto', 'e-beko-cz': 'shop:datart-cz', 'primazidle-cz': 'shop:jysk-cz',
  'dilego-cz': 'shop:bonami-cz', 'bilynabytek-cz': 'shop:sconto-cz', 'procentov-cz': 'shop:sconto-cz', 'estilofina-nabytek-cz': 'shop:sconto-cz',
  'loznice21-cz-povodne-picaso-m-cz': 'matrace-a-spanek', 'amiatex-cz': 'shop:jysk-cz', 'dracek-cz': 'shop:pompo-cz',
  'ministerstvohracek-cz': 'shop:pompo-cz', 'zabavnehry-cz': 'detske-zbozi-a-hracky', 'rajtricek-cz': 'detska-moda',
  'vifsports-cz': 'shop:sportisimo-cz', 'gamisport-cz': 'shop:sportisimo-cz', 'zlatnictvinoemi-cz': 'doplnky-hodinky-a-sperky',
  atreya: 'doplnky-hodinky-a-sperky', 'sperky4u-eu': 'doplnky-hodinky-a-sperky', 'klenotyamber-cz': 'doplnky-hodinky-a-sperky',
  'talismanek-cz': 'doplnky-hodinky-a-sperky', 'foreverhands-cz': 'shop:notino-cz', 'fabulo-cz': 'kosmetika-zdravi-vyziva',
  'etani-cz': 'shop:notino-cz', 'annemarieborlind-cz': 'shop:notino-cz', 'day-spa-shop-cz': 'shop:notino-cz', 'botovo-cz': 'shop:footshop-cz',
  'designshoes-cz': 'obuv', 'jkobuv-cz': 'obuv', 'ahinsashoes-cz': 'obuv', 'casnaboty-cz': 'obuv', 'vivaboty-cz': 'obuv',
  'flagranti-cz': 'eroticke-zbozi', 'intimninakupy-cz': 'eroticke-zbozi', 'vibratory-net': 'eroticke-zbozi', 'sexihracky-cz': 'eroticke-zbozi',
  'chocolissimo-cz': 'kvetiny-a-darky', 'darkovo-cz': 'kvetiny-a-darky', 'zdravykos-cz': 'kvetiny-a-darky', 'candylife-cz': 'potraviny-a-napoje',
  'ozdobdort-cz': 'potraviny-a-napoje', 'dortisimo-cz': 'potraviny-a-napoje', 'grenzemarkt-cz': 'potraviny-a-napoje',
  'shop-grenzemarkt-cz': 'potraviny-a-napoje', '2jakost-cz': 'potraviny-a-napoje', '8wines-cz': 'vina-kava-a-delikatesy',
  'vicom-vino-cz': 'vina-kava-a-delikatesy', 'avivawines-cz': 'vina-kava-a-delikatesy', 'otehotnet-cz': 'lekarna-a-zdravi',
  'capsle-cz': 'lekarna-a-zdravi', 'maxulen-cz': 'lekarna-a-zdravi', 'beststore-cz': 'lekarna-a-zdravi', 'herbalus-cz': 'lekarna-a-zdravi',
  'balicekzdravi-cz': 'zdrava-vyziva-a-superpotraviny', 'bioruze-cz': 'kosmetika-zdravi-vyziva', 'vsenavareni-cz': 'dum-a-zahrada',
  'vochoc-cz': 'dum-a-zahrada', 'eshopist-cz': 'dum-a-zahrada', 'reded-cz': 'dilna-naradi-a-stavebniny', 'bes-petrovice-cz': 'dilna-naradi-a-stavebniny',
  'knifestock-cz': 'dum-a-zahrada', 'kare-shop-cz': 'nabytek-a-bydleni', 'artmoment-cz': 'nabytek-a-bydleni', 'aaa-auto': 'auto-moto',
  'evergo-cz': 'auto-moto', 'scooter-tuning-cz': 'auto-moto', lime: 'shop:bolt-eu', liftago: 'shop:bolt-eu', 'fortuna-cz': 'kasina',
  'daka-cz': 'kasina', binance: 'pujcky-a-finance', 'xtb-com': 'pujcky-a-finance', 'laab-cz': 'telefony-tablety-a-foto',
  'vseprokamery-com': 'elektronika-a-spotrebice', 'anywhere-cz': 'elektronika-a-spotrebice', 'mfp-cz': 'kancelar-a-papirnictvi',
  'bagind-cz': 'moda-a-doplnky', 'brandit-store': 'panska-a-damska-moda', 'sam73-cz': 'panska-a-damska-moda',
  'bittersweetparis-cz': 'panska-a-damska-moda', 'gangstagroup-cz': 'panska-a-damska-moda', 'valknut-cz': 'panska-a-damska-moda',
  'nonari-cz': 'moda-a-doplnky', 'blackinsomnia-cz': 'vina-kava-a-delikatesy', 'chopsticks-cz': 'potraviny-a-napoje',
  'yoopy-cz': 'detske-zbozi-a-hracky', 'vesela-veverka-cz': 'detske-zbozi-a-hracky', 'krajinaomalovanek-cz': 'detske-zbozi-a-hracky',
  'hrackarium-cz': 'detske-zbozi-a-hracky', 'kouzelny-deda': 'detske-zbozi-a-hracky', 'dovolena-cz': 'cestovani-a-ubytovani',
  'zajo-cz-sk': 'outdoor-a-camping', 'fofrindex-cz': 'sluzby', 'kodano-cz-formerly-kontakto-cz-for-content-publishers': 'lekarna-a-zdravi',
  'caraplasma-cz': 'kosmetika-zdravi-vyziva', 'cos-eu': 'panska-a-damska-moda', 'bombastus-cz': 'kosmetika-zdravi-vyziva',
  'patro-cz': 'nakupni-galerie',
};
export const GONE_STORES_MAP = GONE_STORES;
function km_redirect_legacy_target(slug: string): string {
  const v = LEGACY_STORES[slug];
  if (!v) return '';
  return v.startsWith('shop:') ? storeUrl(v.slice(5)) : catUrl(v);
}
/** get_terms(name__like=$first, hide_empty, orderby count DESC, number N) */
function termsNameLike(tax: string, first: string, n: number): Term[] {
  const f = first.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return db().terms
    .filter((t) => t.tax === tax && t.count > 0 && t.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(f))
    .sort((a, b) => b.count - a.count || a.id - b.id).slice(0, n);
}
export function km_redirect_find_store(slug0: string): string {
  const slug = sanitize_title(slug0);
  let parts = slug.split('-');
  while (parts.length >= 1) {
    const u = storeUrl(parts.join('-'));
    if (u) return u;
    parts.pop();
    if (parts.length === 0) break;
  }
  const first = parts.length ? parts[0] : slug.split('-')[0];
  if (first.length >= 4) {
    for (const t of termsNameLike('coupon-store', first, 3)) if (t.slug.startsWith(first)) return `/shop/${t.slug}/`;
  }
  return '';
}
const FIND_CATEGORY_MAP: Record<string, string> = {
  'voucher-website': 'nakupni-galerie', finance: 'pujcky-a-finance', hracky: 'detske-zbozi-a-hracky', nabytek: 'nabytek-a-bydleni',
  cestovani: 'cestovani-a-ubytovani', 'elektronika-vsechno-pro-domacnost': 'elektronika-a-spotrebice',
};
export function km_redirect_find_category(slug: string): string {
  if (FIND_CATEGORY_MAP[slug]) { const u = catUrl(FIND_CATEGORY_MAP[slug]); if (u) return u; }
  const u = catUrl(slug);
  if (u) return u;
  const first = slug.split('-')[0];
  if (first.length >= 4) { const t = termsNameLike('coupon-category', first, 1)[0]; if (t) return `/kupony/${t.slug}/`; }
  return '';
}
function km_redirect_letak_chain(slug: string): string {
  if (!slug) return '';
  const base = slug.replace(/-letak(-.*)?$/, '');
  const parts = (base !== '' ? base : slug).split('-');
  while (parts.length) {
    const t = termBySlug('km_letak_obchod', parts.join('-'));
    if (t && String(t.meta?.km_lo_vypnuto ?? '') !== '1') return `/letaky/${t.slug}/`;
    parts.pop();
  }
  return '';
}
function km_redirect_404(path0: string): string {
  if (path0 === '' || /\.(php|js|json|yml|txt|xml|sqlite3?|env|png|jpe?g|webp|gif|svg|css|map)$/i.test(path0)) return '';
  let path = path0.replace(/^coupon-store\//, 'shop/').replace(/^coupon-category\//, 'kupony/');
  let m: RegExpMatchArray | null;
  for (const [gone, to] of Object.entries(REMOVED_ON_REQUEST)) {
    const q = gone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`^(shop/${q}(/.*)?|kupon/[^/]*-na-${q})$`).test(path)) { const u = storeUrl(to); if (u) return u; }
  }
  if ((m = path.match(/^letak(?:\/([^/]+))?(?:\/.*)?$/))) return km_redirect_letak_chain(m[1] ? sanitize_title(m[1]) : '') || '/letaky/';
  let target = '';
  if ((m = path.match(/^shop\/([^/]+)\/page\/\d+$/)) && storeUrl(sanitize_title(m[1]))) target = storeUrl(sanitize_title(m[1]));
  else if ((m = path.match(/^shop\/([^/]+)\/page\/\d+$/))) path = 'shop/' + m[1];
  if (target === '' && (m = path.match(/^kupony\/([^/]+)(\/page\/\d+)?$/))) {
    target = km_redirect_find_category(sanitize_title(m[1])) || '/slevove-kupony/';
  } else if (target !== '') {
    // pagination of an existing store
  } else if ((m = path.match(/^kupon\/([^/]+)$/))) {
    const mm = m[1].match(/-na-([a-z0-9-]+)$/);
    if (mm) target = km_redirect_legacy_target(mm[1]) || km_redirect_find_store(mm[1]);
    if (target === '') target = '/slevove-kupony/';
  } else if ((m = path.match(/^shop\/([^/]+)$/))) {
    const slug = sanitize_title(m[1]);
    if (GONE_STORES[slug]) target = catUrl(GONE_STORES[slug]);
    if (target === '') target = km_redirect_legacy_target(slug);
    if (target === '') target = km_redirect_find_store(slug);
    if (target === '') target = '/obchody/';
  } else if (/^(produkt|zbozi-vyprodej|pece-o-plet)(\/|$)/.test(path)) {
    target = catUrl(path.startsWith('produkt') ? 'doplnky-hodinky-a-sperky' : 'kosmetika-zdravi-vyziva') || '/slevove-kupony/';
  } else if (/^(leto|poznavaci-zajezdy|kempy|dovolena)(\/|$)/.test(path)) {
    target = catUrl('cestovani-a-ubytovani');
  } else if (/^coupon(\/|$)/.test(path)) {
    target = '/slevove-kupony/';
  }
  return target;
}

/* ---------- core redirect_guess_404_permalink ---------- */
let _guessRows: { id: number; type: string; slug: string }[] | null = null;
function guess404(path: string): string {
  let name = '';
  let types: string[] | null = null;
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^kupon\/([^/]+)$/))) { name = m[1]; types = ['coupon']; }
  else if (/^[^/]+$/.test(path)) name = path;
  if (!name || /^letak(\/|$)/.test(path)) return '';
  if (!_guessRows) {
    _guessRows = db().posts.filter((p) => p.status === 'publish' && ['post', 'page', 'coupon', 'km_letak'].includes(p.type))
      .map((p) => ({ id: p.id, type: p.type, slug: p.slug })).sort((a, b) => a.id - b.id);
  }
  const hit = _guessRows.find((r) => (!types || types.includes(r.type)) && r.slug.startsWith(name));
  if (!hit) return '';
  const p = db().postById.get(hit.id)!;
  return permalinkPath(p);
}

/* ---------- main ---------- */
export interface Hop { to: string; via: string }

/**
 * First redirect WordPress performs for `rawPath` (e.g. "/kupon/abc/"), or null (page served / 404).
 * `opts.guess` enables the core 404 guesser (fuzzy, used only to reproduce live behaviour on known URLs).
 */
export function resolvePath(rawPath: string, opts: { guess?: boolean } = {}): Hop | null {
  let decoded = rawPath;
  try { decoded = decodeURIComponent(rawPath); } catch { /* keep raw */ }
  const path = decoded.replace(/^\/+|\/+$/g, '');
  const rawNoSlash = !decoded.endsWith('/');
  const is404 = !wpResolves(path);
  let t: string;
  // wp@1
  if ((t = kuponmat_legacy_taxonomy_redirects(path))) return { to: t, via: 'legacy-taxonomy' };
  if (is404 && (t = kuponmat_legacy_coupon_detail_redirect(path))) return { to: t, via: 'legacy-coupon-detail' };
  if ((t = kuponmat_old_slug_redirect_early(path))) return { to: t, via: 'old-slug' };
  if (is404 && LEGACY_PAGE_MAP[path]) return { to: LEGACY_PAGE_MAP[path], via: 'legacy-page' };
  // wp@11
  if ((t = rmRedirections(path))) return { to: t, via: 'rank-math' };
  // template_redirect@0
  if ((t = kasina(path))) return { to: t, via: 'kasina' };
  if ((t = couponArchive(path))) return { to: t, via: 'coupon-archive' };
  // @1
  if ((t = kuponmat_store_slug_redirects(path, rawNoSlash))) return { to: t, via: 'store-slug' };
  if ((t = kuponmat_kupon_slug_redirects(path))) return { to: t, via: 'kupon-slug' };
  if ((t = kmPostRedirects(path))) return { to: t, via: 'post-redirects' };
  // @2
  if ((t = kuponmat_kupon_single_to_store(path))) return { to: t, via: 'kupon-to-store' };
  // @10
  if (is404 && (t = wp_old_slug_redirect(path))) return { to: t, via: 'wp-old-slug' };
  if (is404 && opts.guess && (t = guess404(path))) return { to: t, via: 'guess-404' };
  // @20
  if (is404 && (t = km_redirect_404(path))) return { to: t, via: 'redirect404' };
  return null;
}

/** Follow our own chain to the final target (max 6 hops). */
export function finalTarget(rawPath: string, opts: { guess?: boolean } = {}): Hop | null {
  let hop = resolvePath(rawPath, opts);
  if (!hop) return null;
  const seen = new Set([rawPath]);
  for (let i = 0; i < 6; i++) {
    if (/^https?:\/\//.test(hop.to) || seen.has(hop.to)) break;
    seen.add(hop.to);
    const next = resolvePath(hop.to, opts);
    if (!next) break;
    hop = { to: next.to, via: `${hop.via}>${next.via}` };
  }
  return hop;
}
