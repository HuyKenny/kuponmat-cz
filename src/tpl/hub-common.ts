/**
 * Shared helpers for the hub family (category pages, page templates, front page).
 * Ports of functions.php / includes/redesign.php helpers that the hub templates use.
 * Store-specific helpers that another family owns (display name, logos) are mirrored here
 * only until src/tpl/store-helpers.ts provides them.
 */
import { db, type Post, type Term } from '../wp/db';
import {
  SITE, esc_attr, esc_html, esc_url, get_option, get_term, get_term_by, get_term_link, get_term_meta, get_post_meta,
  html_entity_decode, mb_strlen, mb_substr, phpDate, time, wp_get_attachment_image, wp_get_attachment_image_src,
  wp_strip_all_tags, wptexturize, crc32, current_time,
} from '../wp/wp';
import { kuponmat_cs_plural } from '../wp/theme';
import { expireOf, NO_EXPIRY } from '../wp/coupons';

export const DAY = 86400;
export {
  kuponmat_cs_month_nom, kuponmat_cs_month_low, kuponmat_cs_date, kuponmat_store_display_name, kuponmat_store_brand_alias, kuponmat_store_mod_phrase,
  kuponmat_logo_k, kuponmat_get_store_image, kuponmat_get_store_logo_fast, kuponmat_clean_coupon_title, kuponmat_discount_is_conditional,
  kuponmat_v2_feed_live_set, km_get_the_title, displayTerm,
} from './store-helpers';
import { kuponmat_store_display_name, kuponmat_get_store_image, kuponmat_v2_feed_live_set, km_get_the_title, coupon_store_raw, post_terms } from './store-helpers';
import { kuponmat_v2_discount_info, renderCouponListItem, renderCouponCard } from './coupon-item';
export { kuponmat_v2_discount_info };
export const hub_store_display_name = kuponmat_store_display_name;
/** WP_Term->name of a coupon-store term on the frontend (get_term filter replaces it with the display name). */
export const storeName = (t: Term) => kuponmat_store_display_name(t) || t.name;
export const storeKind = (id: number) => String(get_term_meta(id, 'km_store_kind') || '');
export const storeImageId = (id: number) => Number(get_term_meta(id, 'store_image') || 0) || 0;
/** get_term_meta(..., 'store_image', true) truthiness (non-empty, not "0"). */
export const hasStoreImageMeta = (id: number) => { const v = get_term_meta(id, 'store_image'); return !!v && String(v) !== '0'; };
/** date('n'/'Y', current_time('timestamp')) — local wall clock. */
export const localMonth = (ts = time()) => Number(phpDate('n', ts));
export const localYear = (ts = time()) => Number(phpDate('Y', ts));

/* ---------- months / dates ---------- */
/** kuponmat_seo_trim_desc: cut to $max chars on a word boundary, add an ellipsis. */
export function kuponmat_seo_trim_desc(text: string, max = 158): string {
  text = wp_strip_all_tags(String(text)).replace(/\s+/gu, ' ').trim();
  if (mb_strlen(text) <= max) return text;
  let cut = mb_substr(text, 0, max);
  const sp = [...cut].lastIndexOf(' ');
  if (sp > 0) cut = mb_substr(cut, 0, sp);
  return cut.replace(/[ ,;:\-–—]+$/u, '') + '…';
}

/* ---------- WP paginate_links() ---------- */
export interface PaginateArgs { base: (n: number) => string; total: number; current: number; endSize?: number; midSize?: number; prevNext?: boolean; prevText?: string; nextText?: string }
export function paginate_links_array(a: PaginateArgs): string[] {
  const end = a.endSize ?? 1, mid = a.midSize ?? 2, prevNext = a.prevNext ?? true;
  const out: string[] = [];
  if (a.total < 2) return out;
  if (prevNext && a.current > 1) out.push(`<a class="prev page-numbers" href="${esc_url(a.base(a.current - 1))}">${a.prevText ?? '&laquo; Previous'}</a>`);
  let dots = false;
  for (let n = 1; n <= a.total; n++) {
    if (n === a.current) {
      out.push(`<span aria-current="page" class="page-numbers current">${n}</span>`);
      dots = true;
    } else if (n <= end || (n >= a.current - mid && n <= a.current + mid) || n > a.total - end) {
      out.push(`<a class="page-numbers" href="${esc_url(a.base(n))}">${n}</a>`);
      dots = true;
    } else if (dots) {
      out.push('<span class="page-numbers dots">&hellip;</span>');
      dots = false;
    }
  }
  if (prevNext && a.current < a.total) out.push(`<a class="next page-numbers" href="${esc_url(a.base(a.current + 1))}">${a.nextText ?? 'Next &raquo;'}</a>`);
  return out;
}
/** Pretty-permalink page URL: page 1 = base, else base + page/N/. */
export const pagedUrl = (base: string) => (n: number) => (n === 1 ? base : `${base}page/${n}/`);

/* ---------- stores (mirror of functions.php helpers; see header comment) ---------- */
/** Store cards (front page / nove-obchody / newest-in-category): <a class="km-store-card"> with logo, name, count. */
export function storeCard(store: Term, countWords: [string, string, string], indent = '                '): string {
  const img = kuponmat_get_store_image(store.id, 'kuponmat-store-logo');
  if (!img) return '';
  return `${indent}<a href="${esc_url(get_term_link(store))}" class="km-store-card">
${indent}    ${img}
${indent}    <div>
${indent}        <div class="store-name">${esc_html(hub_store_display_name(store))}</div>
${indent}        <div class="store-count">${esc_html(store.count)} ${esc_html(kuponmat_cs_plural(store.count, ...countWords))}</div>
${indent}    </div>
${indent}</a>
`;
}

/* ---------- coupons ---------- */
/** Store of a coupon = first coupon-store term by name (get_the_terms), raw term. */
export const couponStore = (p: Post): Term | null => coupon_store_raw(p.id);
export const couponStoreIds = (p: Post): number[] => { const t = couponStore(p); return t ? [t.id] : []; };
export const couponCode = (p: Post) => String(p.meta.coupon_code ?? '');
export const ctype = (p: Post) => Number(p.cdata?.ctype || 0) || 1;
export const the_title = (p: Post) => km_get_the_title(p);

/** couponis WP_Coupons_Query 'expired' => false filter: coupons.expire >= current_time('timestamp'). */
export function notExpiredLocal(p: Post): boolean {
  if (!p.cdata) return false;
  const e = p.cdata.expire;
  if (e == null || e === '') return false;
  return Number(e) >= Number(current_time('timestamp'));
}
/** kuponmat_coupon_is_expired (expired-ids table): 0 < expire < NO_EXPIRY && expire < now (local-shifted). */
export function kuponmat_coupon_is_expired(p: Post): boolean {
  const e = expireOf(p);
  return e > 0 && e < NO_EXPIRY && e < Number(current_time('timestamp'));
}
/** Published coupons, post_date DESC (equal post_date: ID ASC, which matched the live lists). */
let _byDate: Post[] | null = null;
export function couponsByDate(): Post[] {
  if (!_byDate) {
    _byDate = (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish')
      .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? 1 : -1));
  }
  return _byDate;
}
/** WP_Query on a coupon-category (include_children) ordered by date DESC, limited. */
export function categoryCouponsByDate(catId: number, includeChildren = true): Post[] {
  const ids = new Set<number>(db().objectsByTerm.get(catId) || []);
  if (includeChildren) {
    const stack = [catId];
    while (stack.length) {
      const pid = stack.pop()!;
      for (const t of db().terms) if (t.parent === pid && t.tax === 'coupon-category') { (db().objectsByTerm.get(t.id) || []).forEach((i) => ids.add(i)); stack.push(t.id); }
    }
  }
  return couponsByDate().filter((p) => ids.has(p.id));
}

/* ---------- MySQL utf8mb4_unicode_ci-like ordering (term names) ---------- */
const PUNCT_ORDER = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789";
function collKey(s: string): string {
  const base = html_entity_decode(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let out = '';
  for (const ch of base) {
    const i = PUNCT_ORDER.indexOf(ch);
    if (i >= 0) out += String.fromCharCode(0x20 + i);
    else if (ch >= 'a' && ch <= 'z') out += String.fromCharCode(0x80 + ch.charCodeAt(0));
    else out += String.fromCharCode(0x200 + ch.charCodeAt(0));
  }
  return out;
}
const _ck = new Map<string, string>();
export function collate(a: string, b: string): number {
  let ka = _ck.get(a); if (ka === undefined) { ka = collKey(a); _ck.set(a, ka); }
  let kb = _ck.get(b); if (kb === undefined) { kb = collKey(b); _ck.set(b, kb); }
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

/* ---------- discounts (redesign.php) ---------- */
/** kuponmat_v2_disc_rank() */
export function kuponmat_v2_disc_rank(p: Post): number {
  const d = kuponmat_v2_discount_info(p.id);
  let r = couponCode(p).trim() !== '' ? 100000 : 0;
  if (d.czk > 0) r += 40000 + Math.min(d.czk, 9999);
  else if (d.pct > 0) r += (d.upto ? 20000 : 30000) + d.pct;
  if (String(get_post_meta(p.id, '_km_flagged') ?? '') === '1') r = Math.trunc(r / 10);
  return r;
}
/* ---------- store lists (redesign.php / functions.php) ---------- */
const storeTerms = () => db().terms.filter((t) => t.tax === 'coupon-store');
/** kuponmat_v2_top_demand_stores() */
export function kuponmat_v2_top_demand_stores(): Term[] {
  const slugs = ['datart-cz', 'alza-cz', 'zalando-cz', 'aboutyou-cz', 'drmax-cz', 'wolt-com', 'tchibo-cz', 'gymbeam-cz',
    'notino-cz', 'temu-com', 'eobuv-cz', 'sportisimo-cz', 'knihy-dobrovsky-cz', 'lidl-shop-cz', 'benu-cz', 'luxor-cz',
    'planeo-cz', 'hm', 'answear-cz', 'smarty-cz', 'lounge-by-zalando-cz', 'allegro-cz', 'foodora-cz', 'aktin-cz',
    'bonprix-cz', 'ikea-cz', 'jysk-cz', 'sconto-cz', 'pilulka-cz', 'zasilkovna-cz', 'reserved-com', 'booking-com',
    'kfc-cz', 'flixbus-cz', 'mixit-cz', 'megaknihy-cz', 'bonami-cz', 'fabini-cz', 'mkluzkoviny-cz', 'astratex-cz',
    'grizly-cz', 'kosik-cz', 'cedok-cz', 'deichmann-com', 'mcdonalds-cz', 'insportline-cz', 'carvertical-com', 'brainmarket-cz'];
  const out: Term[] = [];
  for (const s of slugs) { const t = get_term_by('slug', s, 'coupon-store'); if (t && t.count > 0 && hasStoreImageMeta(t.id)) out.push(t); }
  return out;
}
/** kuponmat_v2_new_stores() */
export function kuponmat_v2_new_stores(limit = 18): Term[] {
  const terms = storeTerms().filter((t) => t.count > 0).sort((a, b) => b.id - a.id).slice(0, 300);
  const out: Term[] = [];
  for (const t of terms) {
    if (['casino', 'finance'].includes(storeKind(t.id))) continue;
    if (t.count >= 3 && hasStoreImageMeta(t.id)) out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}
/** kuponmat_v2_rotating_stores() */
export function kuponmat_v2_rotating_stores(limit = 48): Term[] {
  const week = isoWeek(time());
  const skip = new Set<number>([...kuponmat_v2_new_stores(36), ...kuponmat_v2_top_demand_stores()].map((t) => t.id));
  const rank: [number, number][] = [];
  // get_terms(hide_empty) default orderby name
  const terms = storeTerms().filter((t) => t.count > 0).sort((a, b) => collate(a.name, b.name) || a.id - b.id);
  for (const t of terms) {
    if (skip.has(t.id) || t.count < 3) continue;
    if (['casino', 'finance'].includes(storeKind(t.id))) continue;
    if (!hasStoreImageMeta(t.id)) continue;
    rank.push([t.id, crc32(`${t.id}|${week}`)]);
  }
  rank.sort((a, b) => a[1] - b[1]);
  return rank.slice(0, limit).map(([id]) => get_term(id)!).filter(Boolean);
}
/** date('o-W') in site time. */
export function isoWeek(ts: number): string {
  const Y = Number(phpDate('Y', ts)), m = Number(phpDate('n', ts)), d = Number(phpDate('j', ts));
  const dt = new Date(Date.UTC(Y, m - 1, d));
  const dow = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dow);
  const yStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const w = Math.ceil(((dt.getTime() - yStart.getTime()) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-${String(w).padStart(2, '0')}`;
}
/** kuponmat_v2_newest_stores() */
export function kuponmat_v2_newest_stores(limit = 300, catTermId = 0): Term[] {
  let cand: number[];
  if (catTermId) {
    const pool = new Set<number>();
    for (const p of categoryCouponsByDate(catTermId).slice(0, 400)) for (const t of storesOf(p)) pool.add(t.id);
    cand = [...pool].sort((a, b) => b - a);
  } else {
    cand = storeTerms().filter((t) => t.count > 0).sort((a, b) => b.id - a.id).slice(0, limit * 2).map((t) => t.id);
  }
  const ids: number[] = [];
  for (const sid of cand) {
    if (['casino', 'finance'].includes(storeKind(sid))) continue;
    if (!hasStoreImageMeta(sid)) continue;
    ids.push(sid);
    if (ids.length >= limit) break;
  }
  return ids.map((id) => get_term(id)!).filter((t) => t && t.count > 0);
}
export const storesOf = (p: Post): Term[] => post_terms(p.id, 'coupon-store');

/** kuponmat_priority_stores() */
export function kuponmat_priority_stores(): string[] {
  return [
    'peterlegwood-cz', 'vegmart-cz', 'shop-reckonasbavi-cz', 'dreamlux-cz', 'flirtkontakt-cz', 'lihovarek-cz', 'dialekarna-cz',
    'trip-com', 'expondo', 'stradivarius', 'brasty-cz', 'vaporism-cz', 'dermacol-cz', 'ruzovyslon-cz', 'fielmann-cz',
    'zazitky-cz', 'joom-com', 'e-sportshop-cz', 'hairburst-cz', 'parfumdreams-cz', 'newbalance-cz', 'erika-fashion',
    'vip-pradlo-cz', 'remixshop-cz', 'desigual-cz', 'skinners-cz', 'brunoshop-cz', 'calzedonia-com', 'outdoormarket-cz',
    'spongr-cz', 'fc-moto', 'hospodynkam-cz', 'breastextra-cz', 'breuninger-com', 'luxusnipradlo-cz', 'medvidkovehracky-cz',
    'trotec-com', 'gramodesky-cz', 'hillvitalshop-cz', 'skvelecesko-cz', 'babymall-cz', 'levna-koupelna-cz', 'vzdusin-cz',
    'sexshop51-cz', 'lindt-cz', 'wearmedicine-cz', 'parolek-shop-cz', 'bookshop-cz', 'fordshop-cz', 'herbal-store-cz',
    'mojeparty-cz', 'warehouse1-cz', 'renovality-cz', 'babickarstvi-cz', 'proalergiky-cz', 'najada-games', 'zdravi-global-cz',
    'dvedeti-cz', 'f-mobil-cz', 'jabkolevne-cz', 'kondela-cz', 'korejskakrasa-eu', 'legenio-cz', 'smartpress-cz', 'eppi-cz',
    'fieldmann-cz', 'slevomat-cz', 'decodoma-cz', 'houseland-cz', '4home-cz', 'lidl-shop-cz', 'dubok-cz', 'pidilidi-cz',
    'kvalitex-cz', 'maluna-cz', 'hubata-cernoska-cz', 'loberon-cz', 'nefertitis-cz', 'natures-finest', 'evona-cz', 'parfemy-cz',
    'istyle-cz', 'dormeo-cz', 'samsung-com', 'bestdrive-cz', 'bushman-cz', 'airalo-com', 'lentiamo-cz', 'kosmas-cz', 'sevt-cz',
    'autodoc-cz', 'giftlab', 'krasa-cz', 'natu-cz', 'alensa-cz', 'aliexpress-com', 'carnomed-cz', 'gorenje-cz', 'kabelecky-cz',
    'lekarna-cz', 'manutea-cz', 'nazuby-cz', 'queens-cz', 'teta-drogerie', 'vyprodejpovleceni-cz', 'atranet-cz', 'iprima-cz',
    'maxxwin-cz', 'aboutyou-cz', 'sinsay-com', 'notino-cz', 'humanic-cz', 'answear-cz', 'zoohit-cz', 'allegro-cz', 'bolt-eu',
    'eobuv-cz', 'decathlon-cz', 'vivantis-cz', 'kiehls-cz', 'wittchen-cz', 'leo-express', 'loccitane-cz', 'bezednamiska-cz',
    'boardstar-cz', 'banggood-com', 'puzzleyou-cz', 'knihy-dobrovsky-cz', 'hot-chip-cz', 'meatfly-cz', 'philips-cz', 'cropp-com',
    'naturalprotein-cz', 'axa-assistance-cz', 'albi-cz', 'leontyna-cz', 'marimex-cz', 'xxxlutz-cz', 'pandora-cz', 'panakeia-cz',
    'lg-com', 'douglas-cz', 'myprotein-cz', 'elis-design-cz', 'dobre-knihy-cz', 'gourmetkava-cz', 'triola-cz', 'svetnapoju-cz',
    'sexshop-cz', 'kinguin-net', 'asko-nabytek-cz', 'carneo-cz', 'concept-cz', 'bonprix-cz', 'rejnokobuv-cz', 'elmich-cz',
    'geekbuying-com', 'levandulezmoravy-cz', 'krasnevune-cz', 'oxe-cz', 'vosime-cz', 'oneplus-uk-emea', 'familium-cz',
    'modivo-cz', 'trikon-cz', 'exisport-cz'];
}
export function kuponmat_priority_store_ids(): number[] {
  const out: number[] = [];
  for (const s of kuponmat_priority_stores()) { const t = get_term_by('slug', s, 'coupon-store'); if (t) out.push(t.id); }
  return out;
}
/** kuponmat_priority_store_links(): label = kuponmat_store_anchor() = display name. */
export function kuponmat_priority_store_links(limit = 0): { url: string; label: string }[] {
  const links = kuponmat_priority_store_ids().map((id) => get_term(id)!).map((t) => ({ url: get_term_link(t), label: storeName(t) }));
  return limit > 0 ? links.slice(0, limit) : links;
}

/** kuponmat_crawl_push_html() (includes/store-content.php) */
export function kuponmat_crawl_push_html(n = 0, nadpis = 'Další ověřené obchody'): string {
  let slugs = (get_option<string[]>('km_crawl_push', []) || []) as string[];
  if (!slugs.length) return '';
  if (n > 0 && slugs.length > n) {
    const day = Math.floor(Number(current_time('timestamp')) / DAY);
    const start = (day * n) % slugs.length;
    slugs = [...slugs, ...slugs].slice(start, start + n);
  }
  const rows: { name: string; url: string }[] = [];
  for (const s of slugs) {
    const t = get_term_by('slug', String(s), 'coupon-store');
    if (!t || t.count < 1) continue;
    rows.push({ name: hub_store_display_name(t), url: get_term_link(t) });
  }
  if (!rows.length) return '';
  let h = `<section class="km-section"><div class="km-container"><div class="km-section-header"><h2>${esc_html(nadpis)}</h2></div><div class="km-store-chips">`;
  for (const r of rows) h += `<a class="km-cat-store-chip" href="${esc_url(r.url)}">${esc_html(r.name)} slevový kód</a>`;
  return h + '</div></div></section>';
}

/** kuponmat_get_popular_categories() */
export function kuponmat_get_popular_categories(count = 8): Term[] {
  return db().terms.filter((t) => t.tax === 'coupon-category' && t.parent === 0 && t.count > 0)
    .sort((a, b) => b.count - a.count || a.id - b.id).slice(0, count)
    .filter((c) => !['kasina', 'pujcky-a-finance'].includes(c.slug));
}

/* ---------- feed / homepage ids ---------- */
let _homeIds: number[] | null = null;
/** kuponmat_v2_homepage_ids() */
export function kuponmat_v2_homepage_ids(): number[] {
  if (_homeIds) return _homeIds;
  const set = kuponmat_v2_feed_live_set();
  if (set === null) return (_homeIds = []);
  const cutoff = phpDate('Y-m-d H:i:s', time() - 90 * DAY, { tz: 'UTC' });
  let ids = [...set];
  for (const p of db().postsByType.get('coupon') || []) {
    if (p.status === 'publish' && p.modified_gmt > cutoff && (p.import_id == null || p.import_id === '')) ids.push(p.id);
  }
  // coupons of stores without a logo
  const nologo = new Set<number>();
  for (const t of storeTerms()) {
    if (Number(get_term_meta(t.id, 'store_image') || 0) > 0) continue;
    for (const id of db().objectsByTerm.get(t.id) || []) nologo.add(id);
  }
  ids = ids.filter((id) => !nologo.has(id));
  ids = ids.filter((id) => { const p = db().postById.get(id); return !(p && p.meta && '_km_sd_id' in p.meta); });
  return (_homeIds = ids);
}

/* ---------- hreflang (includes/hreflang-sk.php) ---------- */
import HREFLANG from './hub-hreflang-map.json';
/** [hreflang, href] pairs for a path (cs-CZ self, sk-SK, pl-PL, x-default); empty when the path has no cluster. */
export function kuponmat_hreflang(path: string): [string, string][] {
  const alts = (HREFLANG as Record<string, Record<string, string>>)[path];
  if (!alts) return [];
  const self = SITE + path;
  const out: [string, string][] = [['cs-CZ', self]];
  // live prints "https&#58;//" (WP Rocket workaround); the decoded URL is identical, so plain https:// here
  if (alts.sk) out.push(['sk-SK', alts.sk]);
  if (alts.pl) out.push(['pl-PL', alts.pl]);
  out.push(['x-default', self]);
  return out;
}

/** wp_json_encode(…, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) */
export function jsonUnescaped(v: unknown): string {
  return JSON.stringify(v).replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16));
}

/** kuponmat_v2_recently_expired_ids(): expired in the last 14 days (real time()), newest first, unique titles. */
export function kuponmat_v2_recently_expired_ids(termId: number, limit = 6): number[] {
  const now = time();
  const rows: Post[] = [];
  for (const id of db().objectsByTerm.get(termId) || []) {
    const p = db().postById.get(id);
    if (!p || p.type !== 'coupon' || p.status !== 'publish' || !p.cdata) continue;
    const e = parseFloat(String(p.cdata.expire ?? '')) || 0;
    if (e > now - 14 * DAY && e <= now) rows.push(p);
  }
  // ORDER BY cd.expire+0 DESC LIMIT 60: MySQL tie order is undefined (priority-queue filesort); ID ASC matches most snapshot pages
  rows.sort((a, b) => (parseFloat(String(b.cdata!.expire)) - parseFloat(String(a.cdata!.expire))) || a.id - b.id);
  const ids: number[] = []; const seen = new Set<string>();
  for (const p of rows.slice(0, 60)) {
    const t = p.title.trim().toLocaleLowerCase('cs');
    if (seen.has(t)) continue;
    seen.add(t); ids.push(p.id);
    if (ids.length >= limit) break;
  }
  return ids;
}
/** kuponmat_v2_render_coupon_rows(): WP_Coupons_Query post__in, expired => true (is_expired ASC, then post__in). */
export function kuponmat_v2_render_coupon_rows(ids: number[], tpl: 'list' | 'card' = 'list'): string {
  const nowLocal = Number(current_time('timestamp'));
  const posts = ids.map((id) => db().postById.get(id)).filter((p): p is Post => !!p && p.status === 'publish' && !!p.cdata);
  const ex = (p: Post) => (Number(p.cdata!.expire) < nowLocal ? 1 : 0);
  posts.sort((a, b) => ex(a) - ex(b) || ids.indexOf(a.id) - ids.indexOf(b.id));
  return posts.map((p) => (tpl === 'card' ? renderCouponCard(p) : renderCouponListItem(p))).join('');
}
/** kuponmat_v2_recently_expired_section() */
export function recentlyExpiredSection(term: Term, _tax: string, label: string): string {
  const ids = kuponmat_v2_recently_expired_ids(term.id, 6);
  if (!ids.length) return '';
  return '<section class="km-expired-section">' + `<h2>${esc_html('Nedávno skončilé kupóny ' + label)}</h2>`
    + '<p class="km-section-sub">Tyhle nabídky už neplatí. Necháváme je tu pár dní, ať víte, co obchod nabízel.</p>'
    + '<div class="km-coupon-list">' + kuponmat_v2_render_coupon_rows(ids) + '</div></section>';
}
