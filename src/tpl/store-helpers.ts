/**
 * Store / coupon helpers shared by store pages, coupon rows and other families (categories, hubs, search).
 * Ports of couponis-child functions.php + includes/{kasina,finance,money,redesign}.php. PHP names kept.
 *
 * Display names: on the live site a `get_term` filter (redesign.php) swaps every coupon-store term name for
 * kuponmat_store_display_name() during page renders. Use displayTerm()/kuponmat_get_coupon_store() to get the
 * same objects the templates see; the raw term (db) is what admin-ajax and the queried object carry.
 */
import { db, dataJson, type Post, type Term } from '../wp/db';
import {
  current_time, esc_attr, esc_url, get_option, get_post, get_post_meta, get_term, get_term_by, get_term_meta, html_entity_decode,
  mb_strlen, number_format_i18n, phpDate, time, wp_get_attachment_image, wp_get_attachment_image_src, wp_strip_all_tags, wpautop, crc32,
} from '../wp/wp';
import { NO_EXPIRY } from '../wp/coupons';
import { kuponmat_cs_plural } from '../wp/theme';

const memo = <T>(m: Map<any, T>, k: any, f: () => T): T => { if (m.has(k)) return m.get(k)!; const v = f(); m.set(k, v); return v; };

/**
 * PHP sets PCRE2_UCP together with UTF for the /u modifier, so \w, \b and \d are Unicode-aware there
 * („\baž\b“ matches in PHP). JS \w/\b stay ASCII even with the u flag → rewrite the pattern once.
 */
const _ucp = new Map<string, RegExp>();
const UW = '\\p{L}\\p{N}\\p{Mn}\\p{Pc}';
export function U(re: RegExp): RegExp {
  const key = re.source + '/' + re.flags;
  let out = _ucp.get(key);
  if (out) { out.lastIndex = 0; return out; }
  let s = '', inCls = false;
  const src = re.source;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') {
      const n = src[i + 1];
      if (n === 'w') s += inCls ? UW : `[${UW}]`;
      else if (n === 'W') s += inCls ? '\\W' : `[^${UW}]`;
      else if (n === 'd') s += inCls ? '\\p{Nd}' : '\\p{Nd}';
      else if (n === 'b' && !inCls) s += `(?:(?<=[${UW}])(?![${UW}])|(?<![${UW}])(?=[${UW}]))`;
      else if (n === 'B' && !inCls) s += `(?:(?<=[${UW}])(?=[${UW}])|(?<![${UW}])(?![${UW}]))`;
      else s += c + n;
      i++;
      continue;
    }
    if (c === '[' && !inCls) inCls = true;
    else if (c === ']' && inCls) inCls = false;
    s += c;
  }
  out = new RegExp(s, re.flags.includes('u') ? re.flags : re.flags + 'u');
  _ucp.set(key, out);
  return out;
}

/* ---------------------------------------------------------------- texturize / the_title / the_content */
const SP = '(?:[\\r\\n\\t ]|\\u00a0|&nbsp;)';
const OPEN_Q = '&#8222;', CLOSE_Q = '&#8220;', OPEN_SQ = '&#8218;', CLOSE_SQ = '&#8216;', APOS = '&#8217;';
const TEXTURIZE_RULES: [RegExp, string][] = [
  // apostrophes / single quotes (wptexturize $dynamic, cs_CZ quote characters)
  [new RegExp(`'(\\d\\d)'(?=$|[.,:;!?)}\\-\\]]|&gt;|${SP})`, 'g'), `${APOS}$1${CLOSE_SQ}`],
  [new RegExp(`'(\\d\\d)"(?=$|[.,:;!?)}\\-\\]]|&gt;|${SP})`, 'g'), `${APOS}$1${CLOSE_Q}`],
  [/'(?=\d\d(?:$|(?![%\d]|[.,]\d)))/g, APOS],
  [new RegExp(`(?<=^|${SP})'(\\d[.,\\d]*)'`, 'g'), `${OPEN_SQ}$1${CLOSE_SQ}`],
  [new RegExp(`(?<=^|[(\\[{"\\-]|&lt;|${SP})'`, 'g'), OPEN_SQ],
  [new RegExp(`(?<!${SP})'(?!$|[.,:;!?"'(){}\\[\\]\\-]|&[lg]t;|${SP})`, 'g'), APOS],
  // double quotes
  [new RegExp(`(?<=^|${SP})"(\\d[.,\\d]*)"`, 'g'), `${OPEN_Q}$1${CLOSE_Q}`],
  [new RegExp(`(?<=^|[(\\[{\\-]|&lt;|${SP})"(?!${SP})`, 'g'), OPEN_Q],
  // dashes
  [/---/g, '&#8212;'],
  [new RegExp(`(?<=^|${SP})--(?=$|${SP})`, 'g'), '&#8212;'],
  [/(?<!xn)--/g, '&#8211;'],
  [new RegExp(`(?<=^|${SP})-(?=$|${SP})`, 'g'), '&#8211;'],
];
function texturizeText(t: string): string {
  if (!t) return t;
  t = t.split('...').join('&#8230;').split('``').join(OPEN_Q).split("''").join(CLOSE_Q).split(' (tm)').join(' &#8482;');
  for (const [re, rep] of TEXTURIZE_RULES) t = t.replace(re, rep);
  // wptexturize_primes: leftover quotes → prime after a digit, else closing quote
  t = t.replace(/(\d)"/g, '$1&#8243;').replace(/"/g, CLOSE_Q).replace(/(\d)'/g, '$1&#8242;').replace(/'/g, CLOSE_SQ);
  // 9x9 → 9×9
  t = t.replace(/\b(\d[\d.,]*)x(\d[\d.,]*)\b/g, (m, a: string, b: string) => (a.startsWith('0') && !/^0[\d.,]+$/.test(a) ? m : `${a}&#215;${b}`));
  return t;
}
const NO_TEXTURIZE = ['pre', 'code', 'kbd', 'style', 'script', 'tt'];
/** wptexturize (WP 6.x) for cs_CZ: texturizes text nodes, skips tags and <pre>/<code>/<script>… */
export function wptexturize_full(text: string): string {
  if (!text) return text;
  const parts = String(text).split(/(<!--[\s\S]*?-->|<[^>]*>|\[[^\]]*\])/);
  const stack: string[] = [];
  return parts.map((p, i) => {
    if (i % 2 === 1) {
      const m = p.match(/^<(\/?)([a-z0-9]+)/i);
      if (m && NO_TEXTURIZE.includes(m[2].toLowerCase())) { if (m[1]) stack.pop(); else if (!p.endsWith('/>')) stack.push(m[2]); }
      return p;
    }
    return stack.length ? p : texturizeText(p);
  }).join('');
}
/** convert_chars: lone & → &#038; */
export function convert_chars(s: string): string {
  return s.includes('&') ? s.replace(/&([^#])(?![a-z1-4]{1,8};)/gi, '&#038;$1') : s;
}
/** get_the_title() with the default `the_title` filters (wptexturize, convert_chars, trim). */
export function km_get_the_title(p: Post | number | null): string {
  const post = typeof p === 'number' ? get_post(p) : p;
  if (!post) return '';
  return convert_chars(wptexturize_full(post.title)).trim();
}
/** Raw post_title (what $post->post_title / admin-ajax prints). */
export const raw_title = (p: Post | number) => (typeof p === 'number' ? get_post(p)?.title ?? '' : p.title);

/** do_blocks for the core blocks used in coupons / term texts (paragraph, heading, list, html, group). */
function do_blocks(content: string): string {
  return content.replace(/<!-- wp:([a-z0-9/-]+)(\s+\{[\s\S]*?\})?\s*(\/)?-->([\s\S]*?)(?:<!-- \/wp:\1 -->|$)/g, (_m, name: string, _attrs, _self, inner: string) => {
    if (name === 'paragraph') return inner.replace(/<p(\s|>)/, (mm, c: string) => (/class="/.test(inner.split('>')[0]) ? mm : `<p class="wp-block-paragraph"${c === '>' ? '>' : c}`));
    return inner;
  });
}
/** apply_filters('the_content', $raw) — blocks, wptexturize, wpautop (only without blocks), convert_chars-free. */
export function the_content(raw: string): string {
  let c = String(raw ?? '');
  const hasBlocks = c.includes('<!-- wp:');
  if (hasBlocks) c = do_blocks(c);
  c = wptexturize_full(c);
  if (!hasBlocks) c = wpautop(c);
  return c;
}

/* ---------------------------------------------------------------- dates / Czech words */
const MONTHS_GEN = ['', 'ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];
const MONTHS_NOM = ['', 'Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'];
const MONTHS_LOC = ['', 'lednu', 'únoru', 'březnu', 'dubnu', 'květnu', 'červnu', 'červenci', 'srpnu', 'září', 'říjnu', 'listopadu', 'prosinci'];
/** date($fmt, current_time('timestamp')) = local wall clock. */
export const localDate = (fmt: string, ts = time()) => phpDate(fmt, ts);
export function kuponmat_cs_date(ts = time()): string {
  return `${localDate('j', ts)}. ${MONTHS_GEN[Number(localDate('n', ts))]} ${localDate('Y', ts)}`;
}
export const kuponmat_cs_month_nom = (ts = time()) => MONTHS_NOM[Number(localDate('n', ts))];
export const kuponmat_cs_month_low = (ts = time()) => kuponmat_cs_month_nom(ts).toLocaleLowerCase('cs');
export const kuponmat_cs_month_loc = (ts = time()) => MONTHS_LOC[Number(localDate('n', ts))];
export function kuponmat_cs_list(items: string[]): string {
  const a = items.map((s) => String(s).trim()).filter(Boolean);
  if (!a.length) return '';
  if (a.length === 1) return a[0];
  return a.slice(0, -1).join(', ') + ' a ' + a[a.length - 1];
}
/** kuponmat_v2_dm: `15. 10.` in Prague time (expire ts are true Unix ts). */
export const kuponmat_v2_dm = (ts: number) => phpDate('j. n.', ts, { tz: 'Europe/Prague' });
export function kuponmat_v2_days_left(ts: number): number {
  const today = phpDate('Y-m-d', time(), { tz: 'Europe/Prague' }), end = phpDate('Y-m-d', ts, { tz: 'Europe/Prague' });
  return Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
}
/** Day of the last feed check (km_expiry_last_sync, UTC) as „11. 10.“; '' if never. */
export function kuponmat_v2_verified_dm(): string {
  const last = String(get_option('km_expiry_last_sync', '') || '');
  if (!last) return '';
  const ts = Date.parse(last.replace(' ', 'T') + 'Z') / 1000;
  return Number.isFinite(ts) ? kuponmat_v2_dm(ts) : '';
}
/** strtotime('Y-m-d H:i:s UTC') → ts */
export const utcTs = (s: string) => Date.parse(String(s).replace(' ', 'T') + 'Z') / 1000;

/* ---------------------------------------------------------------- coupon data (couponis_coupon_data) */
export const cdExpireRaw = (p: Post) => (p.cdata?.expire == null ? '' : String(p.cdata.expire));
/** kuponmat_v2_expire_ts: end of validity as Unix ts; 0 = unknown / no expiry. */
export function kuponmat_v2_expire_ts(p: Post | number): number {
  const post = typeof p === 'number' ? get_post(p) : p;
  if (!post) return 0;
  const e = parseInt(cdExpireRaw(post), 10) || 0;
  return e > 0 && e < NO_EXPIRY ? e : 0;
}
/** kuponmat_v2_coupon_type: 1 code, 2 print, 3 deal. */
export function kuponmat_v2_coupon_type(p: Post | number): number {
  const post = typeof p === 'number' ? get_post(p) : p;
  if (!post) return 1;
  const c = parseInt(String(post.cdata?.ctype ?? ''), 10);
  return c ? c : 1;
}
export const couponis_is_exclusive = (p: Post) => String(p.cdata?.exclusive ?? '') === '1';
/** kuponmat_coupon_is_expired: expire+0 in (0, 99999999999) and < current_time('timestamp'). */
export function kuponmat_coupon_is_expired(p: Post | number): boolean {
  const post = typeof p === 'number' ? get_post(p) : p;
  if (!post) return false;
  const e = parseFloat(cdExpireRaw(post)) || 0;
  return e > 0 && e < NO_EXPIRY && e < Number(current_time('timestamp'));
}
let _feedSet: Set<number> | null | undefined;
/** kuponmat_v2_feed_live_set — all values of all imports (faithful: some imports hold a term→count map, see report). */
export function kuponmat_v2_feed_live_set(): Set<number> | null {
  if (_feedSet !== undefined) return _feedSet;
  const map = get_option<any>('km_feed_live_ids', null);
  if (!map || typeof map !== 'object' || !Object.keys(map).length) return (_feedSet = null);
  const s = new Set<number>();
  for (const ids of Object.values(map)) {
    const vals = Array.isArray(ids) ? ids : ids && typeof ids === 'object' ? Object.values(ids) : [ids];
    for (const v of vals) s.add(parseInt(String(v), 10) || 0);
  }
  return (_feedSet = s);
}
export function kuponmat_v2_in_feed(id: number): boolean {
  const s = kuponmat_v2_feed_live_set();
  return s ? s.has(Number(id)) : false;
}

/* ---------------------------------------------------------------- store names / kinds */
const DISPLAY_MAP: Record<string, string> = {
  'shop-reckonasbavi-cz': 'Řecko nás baví', 'shop-culinabotanica-cz': 'Culina Botanica', 'remoska-eu-cs': 'Remoska', 'lovemosh-eu-cz': 'LoveMosh',
  'ochranneskla-eu-cz': 'Ochranneskla.eu', 'ekster-eu': 'Ekster', 'oneplus-uk-emea': 'OnePlus', 'asko-nabytek-cz': 'ASKO Nábytek', 'brasty-cz': 'Brasty.cz',
  'decodoma-cz': 'Decodoma.cz', 'drmax-cz': 'Dr.Max', 'g2a-com': 'G2A.com', 'workout-eu': 'Workout.eu', 'nanoshop-cz': 'Nanoshop.cz', 'e-on-cz-eon-cz': 'E.ON',
  'isexshopsk-lolipopcz-hu': 'Isexshop', 'lunaring-hu-pl-ro': 'Lunaring', 'condor-de': 'Condor', 'delonghi-cz': 'DeLonghi.cz', 'kenwood-cz': 'Kenwood.cz',
  'lacoste-cz': 'Lacoste.cz', 'pandora-cz': 'Pandora.cz', 'penta-cz': 'Penta.cz', 'puccini-cz': 'Puccini.cz', 'xiaomi-cz': 'Xiaomi.cz',
  'wearmedicine-cz': 'WearMedicine.cz', 'lounge-by-zalando-cz': 'Zalando Lounge', 'sky-showtime-cz': 'SkyShowtime', 'radisson-hotels-cz': 'Radisson Hotels',
};
export function kuponmat_store_display_name(term: Term | null | undefined): string {
  if (!term || !term.name) return '';
  if (DISPLAY_MAP[term.slug]) return DISPLAY_MAP[term.slug];
  const name = html_entity_decode(term.name);
  let clean = name.replace(/\s*\([^()]{1,40}\)\s*$/u, '').trim();
  clean = clean.replace(/\s+(CEE|EU|UK|USA|EMEA|CZ\/SK)$/u, '').trim();
  if (/^[A-Z0-9][A-Z0-9-]*\.(CZ|COM|EU)$/.test(clean)) { const l = clean.toLowerCase(); clean = l[0].toUpperCase() + l.slice(1); }
  if (clean !== '' && mb_strlen(clean) >= 3) return clean;
  return html_entity_decode(term.name);
}
const _disp = new Map<number, Term>();
/** The term as page templates see it (name = display name, via the get_term filter). */
export function displayTerm(t: Term | number | null): Term | null {
  const term = typeof t === 'number' ? get_term(t) : t;
  if (!term) return null;
  if (term.tax !== 'coupon-store') return term;
  return memo(_disp, term.id, () => { const n = kuponmat_store_display_name(term); return { ...term, name: n !== '' ? n : term.name }; });
}
/* ---------------------------------------------------------------- SEO experiment 23. 12. 2026 */
/** data/seo-test.json (scripts/kuponmat/km-partneri-seo.py): partner stores that get the on-page package; the rest is the control group. */
let _seoTest: Set<string> | null = null;
export function km_seo_test(term: Term | null | undefined): boolean {
  // 'test' = experiment group (23. 12.), 'rollout' = P3 partners beyond position 20 (24. 12., pre/post), 'rollout2' = all other partners outside the experiment (29. 12.); 'control' never
  _seoTest ??= ((c) => new Set([...(c.test ?? []), ...(c.rollout ?? []), ...(c.rollout2 ?? [])]))(dataJson<{ test?: string[]; rollout?: string[]; rollout2?: string[] }>('seo-test.json', {}));
  return !!term && _seoTest.has(term.slug);
}
/** Brand in the form people search it (data/seo-brand.json, from GSC queries): "About You", not "AboutYou.cz". Test stores only. */
let _seoBrand: Record<string, string> | null = null;
export function kuponmat_store_query_name(term: Term): string {
  const alias = kuponmat_store_brand_alias(term);
  if (!km_seo_test(term)) return alias !== '' ? alias : kuponmat_store_display_name(term);
  _seoBrand ??= dataJson<Record<string, string>>('seo-brand.json', {});
  return alias !== '' ? alias : (_seoBrand[term.slug] || kuponmat_store_display_name(term));
}
export function kuponmat_store_brand_alias(term: Term | null): string {
  if (!term || !term.id) return '';
  const a = html_entity_decode(String(get_term_meta(term.id, '_km_brand_alias') || '')).trim();
  if (a === '' || a.toLocaleLowerCase('cs') === kuponmat_store_display_name(term).toLocaleLowerCase('cs')) return '';
  return a;
}
export function kuponmat_store_kind(store: Term): string {
  const manual = String(get_term_meta(store.id, 'km_store_kind') || '');
  if (['finance', 'travel', 'software', 'eshop', 'casino'].includes(manual)) return manual;
  const primary = String(get_term_meta(store.id, '_km_cj_primary_category') || '').toLocaleLowerCase('cs');
  const hay = `${store.name} ${store.slug} ${primary}`.toLocaleLowerCase('cs');
  if (U(/\btoys\b/u).test(primary)) return 'eshop';
  if (U(/bank|finance|financial|insurance|pojist|pojiste|credit|kredit|loan|pujck|půjč|hypote|mortgage|assistance|kalkulator|generali|\baxa\b|\bdirect\b|klik\.cz/u).test(hay)) return 'finance';
  if (U(/travel|hotel|flight|tour|dovolen|booking|lastminute|worldee|nev-dama|cestov|\bcestu\b|\bspa\b|\besky\b|\bsky\b|\btui\b/u).test(hay)) return 'travel';
  if (U(/software|\bvpn\b|security|hosting|saas|privacy|gamivo|nordvpn|surfshark|cyberghost|veepn|proton|elementor|hostpapa|paragon|witopia|incogni/u).test(hay)) return 'software';
  return 'eshop';
}
export const kuponmat_store_is_service = (s: Term) => ['finance', 'travel', 'software', 'casino'].includes(kuponmat_store_kind(s));
export const km_kasina_is_store = (t: Term | null) => !!t && !!t.id && get_term_meta(t.id, 'km_store_kind') === 'casino';
export const km_fin_is_store = (t: Term | null) => !!t && !!t.id && get_term_meta(t.id, 'km_store_kind') === 'finance';
export const km_kasina_is_coupon = (id: number) => !!id && String(get_post_meta(id, '_km_sd_id') ?? '') !== '';
export function km_kasina_warn_html(): string {
  return '<p class="km-kasina-warn"><strong>18+</strong> Hazardní hra může způsobit závislost. Hrajte zodpovědně a jen za peníze, které si můžete dovolit prohrát. Pomoc nabízí <a href="https://www.hazardni-hrani.cz/" rel="nofollow noopener" target="_blank">hazardni-hrani.cz</a>. Bonusy vždy ověřte u provozovatele; odkazy jsou partnerské.</p>';
}
export function km_fin_warn_html(): string {
  return '<p class="km-kasina-warn km-fin-warn"><strong>Upozornění:</strong> Informace na této stránce nejsou nabídkou ani finančním poradenstvím. '
    + 'Půjčka a další finanční produkty mohou být drahé a investování nese riziko ztráty. Před sjednáním si vždy ověřte podmínky '
    + 'a reprezentativní příklad přímo u poskytovatele a zvažte, zda budete schopni splácet.</p>';
}
/** kuponmat_store_mod: main query form 'kupon' | 'sleva' | '' (term meta _km_seo_mod). */
export function kuponmat_store_mod(termId: number): string {
  const m = String(get_term_meta(termId, '_km_seo_mod') || '');
  return m === 'kupon' || m === 'sleva' ? m : '';
}
const strtr = (s: string, map: Record<string, string>) => {
  const keys = Object.keys(map).sort((a, b) => b.length - a.length);
  const re = new RegExp(keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  return s.replace(re, (m) => map[m]);
};
export function kuponmat_store_mod_phrase(text: string, termId: number): string {
  const m = kuponmat_store_mod(termId);
  if (m === 'kupon') {
    text = strtr(text, { 'slevový kód a kupóny': 'slevový kupón a kód', 'slevový kód': 'slevový kupón' });
    return text.replace(/slevový kupón a (\d+) kupón(ů|y)?/gu, (_x, n: string) => `slevový kupón a ${Number(n)} ${kuponmat_cs_plural(Number(n), 'nabídka', 'nabídky', 'nabídek')}`);
  }
  if (m === 'sleva') return strtr(text, { 'slevový kód a kupóny': 'sleva a slevový kód', 'slevový kód až': 'sleva až', 'slevový kód': 'sleva, slevový kód' });
  return text;
}

/* ---------------------------------------------------------------- money.php */
export function kuponmat_money_data(): any { const d = get_option<any>('km_money_stores', {}); return d && typeof d === 'object' ? d : {}; }
let _joined: Set<string> | null = null;
export function kuponmat_money_is_joined(slug: string): boolean {
  _joined ??= new Set(((kuponmat_money_data().joined ?? []) as any[]).map(String));
  return _joined.has(String(slug));
}

/* ---------------------------------------------------------------- coupon ↔ store */
/** Collation-ish compare (MySQL utf8mb4_unicode_ci): case/accent-insensitive, no Czech "ch" rule. */
export const ciCompare = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);
/** get_the_terms($post, $tax) — terms ordered by name (wp_get_object_terms default). */
export function post_terms(postId: number, tax: string): Term[] {
  const p = db().postById.get(Number(postId));
  if (!p) return [];
  const out: Term[] = [];
  for (const tt of p.tt) { const t = db().termByTT.get(tt); if (t && t.tax === tax) out.push(t); }
  return out.sort((a, b) => ciCompare(a.name, b.name));
}
/** kuponmat_get_coupon_store(): first coupon-store term (display name, as templates see it). */
export function kuponmat_get_coupon_store(postId: number): Term | null {
  const t = post_terms(postId, 'coupon-store')[0];
  return t ? displayTerm(t) : null;
}
/** Raw store term of a coupon (admin-ajax context, no display-name filter). */
export const coupon_store_raw = (postId: number): Term | null => post_terms(postId, 'coupon-store')[0] ?? null;

/** WP_Query(post_type=coupon, publish, tax_query term) → ids, ORDER BY post_date DESC (ties: ID ASC, MySQL filesort). */
const _storePosts = new Map<number, Post[]>();
export function termCouponPosts(termId: number): Post[] {
  return memo(_storePosts, termId, () => {
    const d = db();
    const ids = new Set<number>(d.objectsByTerm.get(termId) || []);
    const t = d.termById.get(termId);
    if (t) for (const c of d.terms) if (c.parent === termId && c.tax === t.tax) (d.objectsByTerm.get(c.id) || []).forEach((i) => ids.add(i));
    const out: Post[] = [];
    for (const id of ids) { const p = d.postById.get(id); if (p && p.type === 'coupon' && p.status === 'publish') out.push(p); }
    // MySQL filesort on post_date keeps ties in join (object_id ASC) order — checked on live offer tables
    return out.sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? 1 : -1));
  });
}
export const termCouponIds = (termId: number, limit: number) => termCouponPosts(termId).slice(0, limit).map((p) => p.id);

/* ---------------------------------------------------------------- logos */
export function kuponmat_logo_k(w: number, h: number): string {
  w = Math.max(1, Math.trunc(w)); h = Math.max(1, Math.trunc(h));
  return String(Math.round(Math.sqrt(w / h) * 1000) / 1000);
}
export function kuponmat_get_store_image(termId: number, size = 'kuponmat-store-thumb'): string {
  const id = Number(get_term_meta(termId, 'store_image') || 0);
  if (!id) return '';
  if (size === 'kuponmat-store-logo') {
    const src = wp_get_attachment_image_src(id, 'medium');
    if (src?.[0]) return wp_get_attachment_image(id, 'medium', false, { class: 'km-logo', style: '--k:' + kuponmat_logo_k(src[1], src[2]), sizes: '(max-width: 640px) 110px, 130px' });
  }
  return wp_get_attachment_image(id, size);
}
/** `lazy`: for long logo grids (/obchody/) — only the first cards should compete for bandwidth with fetchpriority=high. */
export function kuponmat_get_store_logo_fast(store: Term, size = 'couponis-logo', lazy = false): string {
  if (!store?.id) return '';
  const id = Number(get_term_meta(store.id, 'store_image') || 0);
  if (!id) return '';
  let src: ReturnType<typeof wp_get_attachment_image_src> = null;
  for (const s of [size, 'medium', 'thumbnail', 'full']) { src = wp_get_attachment_image_src(id, s); if (src?.[0]) break; }
  if (!src?.[0]) return '';
  const w = src[1] || 80, h = src[2] || 80;
  if (lazy) return `<img src="${esc_url(src[0])}" width="${w}" height="${h}" alt="${esc_attr(store.name)} logo" loading="lazy" decoding="async" style="--k:${kuponmat_logo_k(w, h)}" class="km-logo km-store-logo-fast">`;
  return `<img src="${esc_url(src[0])}" width="${w}" height="${h}" alt="${esc_attr(store.name)} logo" fetchpriority="high" decoding="async" data-no-lazy="1" style="--k:${kuponmat_logo_k(w, h)}" class="km-logo km-store-logo-fast skip-lazy">`;
}
export function kuponmat_get_store_logo_simple(imageId: number | string, alt: string, size = 'kuponmat-store-logo', cls = 'km-store-logo-simple'): string {
  const id = Math.trunc(Number(imageId) || 0);
  if (!id) return '';
  let src = wp_get_attachment_image_src(id, size);
  if (!src?.[0]) src = wp_get_attachment_image_src(id, 'thumbnail');
  if (!src?.[0]) return '';
  const w = src[1] || 80, h = src[2] || 80;
  const loading = cls.includes('km-store-logo-main') ? 'fetchpriority="high"' : 'loading="lazy"';
  return `<img src="${esc_url(src[0])}" width="${w}" height="${h}" alt="${esc_attr(alt)}" ${loading} decoding="async" data-no-lazy="1" style="--k:${kuponmat_logo_k(w, h)}" class="km-logo ${esc_attr(cls)} skip-lazy">`;
}
export const kuponmat_store_has_logo = (termId: number) => { const id = Number(get_term_meta(termId, 'store_image') || 0); return id > 0 && db().attachments.has(id); };

/* ---------------------------------------------------------------- stats / facts */
export function kuponmat_clean_coupon_title(title: string): string {
  let t = html_entity_decode(String(title));
  t = t.replace(/\s*[\u2013\u2014-]\s*coupons?\s*$/iu, '');
  return t.replace(/\s+/gu, ' ').trim();
}
export function kuponmat_discount_is_conditional(hay: string): boolean {
  if (!/(?:druh[ýáéiu]|t[řr]et[íií]|[čc]tvrt[ýáéiu]|p[áa]t[ýáéiu])/iu.test(hay)) return false;
  return /(produkt|kus|polo[žz]k|nejlevn|zlevn)/iu.test(hay);
}
const PCT_RE = /(?<!cashbackem )(?<!cashback )(\d{1,3})\s*%(?!\s*(?:zásil|objedn|zákazn|spokojen|případ|bavln|kakao|alkohol|vln|recykl|přírod|podíl|úspěšn|vlhk|DPH))/gu;
const hayOf = (p: Post) => km_get_the_title(p) + ' ' + wp_strip_all_tags(p.content || '');

export interface StoreStats { count: number; expired: number; codes: number; deals: number; max: number; max_czk: number; free_ship: boolean; free_from: number; top_cats: string[] }
const _stats = new Map<number, StoreStats>();
export function kuponmat_store_stats(termId: number): StoreStats {
  return memo(_stats, Number(termId), () => {
    const posts = termCouponPosts(Number(termId)).slice(0, 200);
    const live = posts.filter((p) => !kuponmat_coupon_is_expired(p));
    let codes = 0, deals = 0, max = 0, max_czk = 0, free_ship = false, free_from = 0;
    const cats = new Map<string, number>();
    for (const p of live) {
      if (String(get_post_meta(p.id, 'coupon_code') || '') !== '' && String(get_post_meta(p.id, 'coupon_code')) !== '0') codes++; else deals++;
      const title = km_get_the_title(p);
      const hay = hayOf(p);
      if (!kuponmat_discount_is_conditional(hay)) for (const m of hay.matchAll(PCT_RE)) { const v = Number(m[1]); if (v > max && v <= 99) max = v; }
      for (const m of hay.matchAll(U(/slev\w*\s+(?:a[žz]\s+)?(\d{2,5})\s*k[čc]|(\d{2,5})\s*k[čc]\s+slev/giu))) {
        for (const g of [m[1], m[2]]) { const v = Number(g || 0); if (v > max_czk && v <= 50000) max_czk = v; }
      }
      for (const m of title.matchAll(U(/(?:k[óo]d\w*|kup[óo]n\w*)\s+(?:(?:v\s+hodnot[ěe]|na|ve\s+v[ýy][šs]i|a[žz])\s+)?(\d{2,5})\s*k[čc]|[-–−]\s?(\d{2,5})\s*k[čc]/giu))) {
        for (const g of [m[1], m[2]]) { const v = Number(g || 0); if (v > max_czk && v <= 5000) max_czk = v; }
      }
      if (!free_ship && U(/(doprav\w*|po[šs]tovn\w*)\s+zdarma/iu).test(hay)) free_ship = true;
      for (const m of hay.matchAll(U(/doprav\w*\s+zdarma[^.\d]{0,30}(?:od|nad)\s+(\d[\d\s\u00a0]{1,7}\d)\s*k[čc]/giu))) {
        const v = Number(m[1].replace(/\D/g, ''));
        if (v >= 99 && v <= 20000 && (free_from === 0 || v < free_from)) free_from = v;
      }
      for (const c of post_terms(p.id, 'coupon-category')) cats.set(c.name, (cats.get(c.name) || 0) + 1);
    }
    const top = [...cats.entries()].map((e, i) => [e, i] as const).sort((a, b) => b[0][1] - a[0][1] || a[1] - b[1]).map((x) => x[0][0]);
    return { count: live.length, expired: posts.length - live.length, codes, deals, max, max_czk, free_ship, free_from, top_cats: top.slice(0, 3) };
  });
}
/** arsort (PHP 8: stable) on a Map → keys */
export function arsortKeys<K>(m: Map<K, number>): K[] {
  return [...m.entries()].map((e, i) => [e, i] as const).sort((a, b) => b[0][1] - a[0][1] || a[1] - b[1]).map((x) => x[0][0]);
}

export interface StoreFacts { thresholds: number[]; pcts: number[]; czk: number[]; brands: string[]; free_ship: boolean; gift: boolean; loyalty: boolean; newsletter: boolean; student: boolean; installments: boolean; pickup: string[]; bundle: boolean; outlet: boolean; titles: string[] }
const FACT_STOP = new Set(['Sleva', 'Slevy', 'Slevou', 'Akce', 'Akci', 'Kód', 'Kódy', 'Kupón', 'Kupóny', 'Kupon', 'Doprava', 'Zdarma',
  'Nákup', 'Nákupu', 'Výprodej', 'Dárek', 'Dárkové', 'Dárkový', 'Poukazy', 'Poukaz', 'Nová', 'Nové', 'Nový',
  'Aktuální', 'Extra', 'Black', 'Friday', 'Cyber', 'Monday', 'Sezónní', 'Letní', 'Zimní', 'Jarní', 'Podzimní',
  'Sale', 'Offer', 'Offers', 'Deal', 'Deals', 'Discount', 'Off', 'Free', 'New', 'Best', 'Top', 'Gold', 'Silver',
  'Premium', 'Plus', 'Club', 'Bonus', 'Klub', 'Výběr', 'Kolekce', 'Novinky', 'Set', 'Sety', 'Balíček', 'Cena',
  'Ceny', 'Kč', 'Vše', 'Všechno', 'Celý', 'Vybrané', 'Vybraných', 'Produkty', 'Zboží', 'Objednávka', 'Objednávky',
  'Den', 'Dny', 'Týden', 'Měsíc', 'Rok', 'Jen', 'Pouze', 'Nyní', 'Teď', 'Ještě', 'Navíc', 'Také', 'Tip', 'Tipy',
  'Days', 'Week', 'Weeks', 'Season', 'Style', 'Edition', 'Collection', 'Sales', 'Shop', 'Store', 'Online']);
const uniq = <T>(a: T[]) => [...new Set(a)];
const _facts = new Map<number, StoreFacts>();
export function kuponmat_store_facts(termId: number): StoreFacts {
  return memo(_facts, Number(termId), () => {
    const f: StoreFacts = { thresholds: [], pcts: [], czk: [], brands: [], free_ship: false, gift: false, loyalty: false, newsletter: false, student: false, installments: false, pickup: [], bundle: false, outlet: false, titles: [] };
    for (const p of termCouponPosts(Number(termId)).slice(0, 60)) {
      if (kuponmat_coupon_is_expired(p)) continue;
      const t = km_get_the_title(p);
      const hay = hayOf(p);
      f.titles.push(t);
      for (const m of hay.matchAll(/nad\s+(\d[\d\s]{1,7})\s*k[čc]/giu)) { const v = Number(m[1].replace(/\s+/g, '')); if (v >= 100 && v <= 100000) f.thresholds.push(v); }
      if (!kuponmat_discount_is_conditional(hay)) for (const m of hay.matchAll(PCT_RE)) { const v = Number(m[1]); if (v > 0 && v <= 99) f.pcts.push(v); }
      for (const m of hay.matchAll(U(/slev\w*\s+(?:a[žz]\s+)?(\d{2,5})\s*k[čc]/giu))) { const v = Number(m[1]); if (v >= 10 && v <= 50000) f.czk.push(v); }
      if (U(/(doprav\w*|po[šs]tovn\w*)\s+zdarma/iu).test(hay)) f.free_ship = true;
      if (U(/d[áa]r\w*\s+(zdarma|k\s)|zdarma\s+d[áa]r/iu).test(hay) || U(/\bd[áa]rek\b/iu).test(hay)) f.gift = true;
      if (/v[ěe]rnostn|bonusov[ýy]\s+klub|kredit|cashback|body\s+za/iu.test(hay)) f.loyalty = true;
      if (/newslett|odb[ěe]r\s+novin|registrac/iu.test(hay)) f.newsletter = true;
      if (/studentsk|ISIC/iu.test(hay)) f.student = true;
      if (/spl[áa]tk/iu.test(hay)) f.installments = true;
      if (U(/\b(\d\s*\+\s*\d)\b|akční\s+set|balí[čc]ek/iu).test(hay)) f.bundle = true;
      if (/v[ýy]prodej|outlet/iu.test(hay)) f.outlet = true;
      for (const m of hay.matchAll(U(/\b(Z[áa]silkovn\w*|Balíkovn\w*|PPL|GLS|DPD|Packet\w*)\b/giu))) { const l = m[1].toLocaleLowerCase('cs'); f.pickup.push(l[0].toUpperCase() + l.slice(1)); }
      for (const m of t.matchAll(U(/(?<!^)(?<![.!?]\s)\b([A-ZŽŠČŘĎŤŇÁÉÍÓÚÝ][\wáéíóúýžščřďťňě-]{2,})\b/gu))) f.brands.push(m[1]);
    }
    const store = displayTerm(Number(termId));
    const sname = store ? store.name : '';
    const snorm = sname.replace(/[^a-z0-9]/giu, '').toLocaleLowerCase('cs');
    const counts = new Map<string, number>();
    for (const b of f.brands) counts.set(b, (counts.get(b) || 0) + 1);
    const brands = new Map<string, number>();
    for (const [b, n] of counts) {
      if (FACT_STOP.has(b)) continue;
      const bn = b.replace(/[^a-z0-9]/giu, '').toLocaleLowerCase('cs');
      if (bn === '' || bn === snorm || snorm.includes(bn)) continue;
      brands.set(b, n);
    }
    f.thresholds = uniq(f.thresholds).sort((a, b) => a - b);
    f.pcts = uniq(f.pcts).sort((a, b) => b - a);
    f.czk = uniq(f.czk).sort((a, b) => b - a);
    f.pickup = uniq(f.pickup);
    const keep: string[] = [];
    for (const b of arsortKeys(brands)) {
      if (mb_strlen(b) < 3 || /^\d+$/u.test(b)) continue;
      keep.push(b);
      if (keep.length >= 3) break;
    }
    f.brands = keep.length >= 2 ? keep : [];
    return f;
  });
}
const _maxd = new Map<number, number>();
export function kuponmat_max_discount(termId: number): number {
  return memo(_maxd, termId, () => {
    let max = 0;
    for (const p of termCouponPosts(termId).slice(0, 200)) for (const m of km_get_the_title(p).matchAll(/(\d{1,3})\s*%/g)) { const v = Number(m[1]); if (v > max && v <= 99) max = v; }
    return max;
  });
}
export { kuponmat_cs_plural, number_format_i18n, crc32, get_term_by };
