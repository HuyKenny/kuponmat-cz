/**
 * Minimal WordPress function shim (PHP → TS port helpers). Semantics follow WP 6.x core for the
 * subset the kuponmat theme uses. Keep names identical to PHP so template ports read 1:1.
 */
import { db, type Term, type Post, type Attachment } from './db';

export const SITE = 'https://kuponmat.cz';
export const MEDIA = process.env.KM_MEDIA_BASE || 'https://media.kuponmat.cz';
/** WP site timezone: timezone_string '' + gmt_offset 0 = UTC (PHP default tz is UTC too). Code that wants Prague time passes it explicitly, as the PHP does. */
export const TZ = 'UTC';

/* ---------- escaping / formatting ---------- */
const ENTITY_RE = /&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]{1,31});/gi;
/** _wp_specialchars with double_encode=false (esc_html / esc_attr). */
export function esc_html(s: unknown): string {
  const str = s == null ? '' : String(s);
  if (str === '') return '';
  // keep valid entities, encode bare &
  const parts = str.split(ENTITY_RE);
  const ents = str.match(ENTITY_RE) || [];
  let out = '';
  parts.forEach((p, i) => {
    out += p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    if (i < ents.length) out += ents[i];
  });
  return out;
}
export const esc_attr = esc_html;
export function esc_url(u: unknown): string {
  let s = u == null ? '' : String(u).trim();
  if (!s) return '';
  s = s.replace(/ /g, '%20').replace(/[^a-z0-9-~+_.?#=!&;,/:%@$|*'()\[\]\\x80-\\xff]/gi, (c) => (c.charCodeAt(0) > 127 ? c : ''));
  s = s.replace(/&(?!#038;)(?!amp;)/g, '&#038;').replace(/'/g, '&#039;');
  return s;
}
export function esc_url_raw(u: unknown): string {
  return u == null ? '' : String(u).trim().replace(/ /g, '%20');
}

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', ndash: '–', mdash: '—', hellip: '…', raquo: '»', laquo: '«',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bdquo: '„', sbquo: '‚', euro: '€', copy: '©', reg: '®', trade: '™', times: '×',
  rarr: '→', larr: '←', middot: '·', bull: '•', deg: '°', shy: '\u00ad', zwj: '\u200d', zwnj: '\u200c', thinsp: '\u2009', ensp: '\u2002', emsp: '\u2003',
};
export function html_entity_decode(s: unknown): string {
  return String(s ?? '').replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    const v = NAMED[e.toLowerCase()];
    return v ?? m;
  });
}
export function wp_strip_all_tags(s: unknown, removeBreaks = false): string {
  let t = String(s ?? '').replace(/<(script|style)[^>]*?>.*?<\/\1>/gis, '');
  t = t.replace(/<[^>]*>/g, '');
  if (removeBreaks) t = t.replace(/[\r\n\t ]+/g, ' ');
  return t.trim();
}
export const strip_tags = (s: unknown) => String(s ?? '').replace(/<[^>]*>/g, '');

/** remove_accents (subset relevant for Czech/Slovak/Polish/German) + sanitize_title_with_dashes. */
export function remove_accents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/Æ/g, 'AE')
    .replace(/ø/g, 'o').replace(/Ø/g, 'O').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/ł/g, 'l').replace(/Ł/g, 'L');
}
export function sanitize_title(title: string): string {
  let t = wp_strip_all_tags(remove_accents(String(title)));
  t = t.replace(/%([a-fA-F0-9][a-fA-F0-9])/g, '---$1---').replace(/%/g, '').replace(/---([a-fA-F0-9][a-fA-F0-9])---/g, '%$1');
  t = t.toLowerCase();
  t = t.replace(/&.+?;/g, '').replace(/\./g, '-');
  t = t.replace(/[\u00a0\u2013\u2014]/g, '-');
  t = t.replace(/[^%a-z0-9 _-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  return t;
}

export function number_format(n: number, dec = 0, dp = '.', ts = ','): string {
  const fixed = Math.abs(n).toFixed(dec);
  const [i, f] = fixed.split('.');
  const ii = i.replace(/\B(?=(\d{3})+(?!\d))/g, ts);
  return (n < 0 ? '-' : '') + ii + (dec ? dp + f : '');
}
/** cs_CZ: thousands = &nbsp; (WP stores the entity), decimal = ','. */
export function number_format_i18n(n: number, dec = 0): string {
  return number_format(n, dec, ',', '&nbsp;');
}

/* ---------- time (WP site timezone Europe/Prague) ---------- */
let NOW_TS = Number(process.env.KM_NOW_TS || 0) || Math.floor(Date.now() / 1000);
export function time(): number { return NOW_TS; }
export function setNow(ts: number) { NOW_TS = ts; }

const CS_MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
const CS_MONTHS_GEN = ['ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];
const CS_DAYS = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];
const CS_DAYS_SHORT = ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'];

interface Parts { Y: number; m: number; d: number; H: number; i: number; s: number; w: number; offset: number }
function parts(ts: number, tz = TZ): Parts {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hourCycle: 'h23' });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(ts * 1000))) o[p.type] = p.value;
  const Y = +o.year, m = +o.month, d = +o.day, H = +o.hour, i = +o.minute, s = +o.second;
  const w = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(o.weekday);
  const offset = Math.round((Date.UTC(Y, m - 1, d, H, i, s) / 1000 - ts) / 60) * 60;
  return { Y, m, d, H, i, s, w, offset };
}
const pad = (n: number, l = 2) => String(n).padStart(l, '0');

/** PHP date()/date_i18n() formatter. `i18n` = Czech month/day names (date_i18n), else English (date). */
export function phpDate(fmt: string, ts = time(), opts: { tz?: string; i18n?: boolean } = {}): string {
  const tz = opts.tz ?? TZ;
  const p = parts(ts, tz);
  const i18n = opts.i18n ?? false;
  const EN_M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const EN_D = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  let out = '';
  for (let k = 0; k < fmt.length; k++) {
    const c = fmt[k];
    if (c === '\\') { out += fmt[++k] ?? ''; continue; }
    switch (c) {
      case 'd': out += pad(p.d); break;
      case 'j': out += p.d; break;
      case 'D': out += i18n ? CS_DAYS_SHORT[p.w] : EN_D[p.w].slice(0, 3); break;
      case 'l': out += i18n ? CS_DAYS[p.w] : EN_D[p.w]; break;
      case 'N': out += p.w === 0 ? 7 : p.w; break;
      case 'w': out += p.w; break;
      case 'm': out += pad(p.m); break;
      case 'n': out += p.m; break;
      case 'F': out += i18n ? CS_MONTHS[p.m - 1] : EN_M[p.m - 1]; break;
      case 'M': out += i18n ? CS_MONTHS[p.m - 1].slice(0, 3) : EN_M[p.m - 1].slice(0, 3); break;
      case 'Y': out += p.Y; break;
      case 'y': out += pad(p.Y % 100); break;
      case 'H': out += pad(p.H); break;
      case 'G': out += p.H; break;
      case 'i': out += pad(p.i); break;
      case 's': out += pad(p.s); break;
      case 'U': out += ts; break;
      case 't': out += new Date(Date.UTC(p.Y, p.m, 0)).getUTCDate(); break;
      case 'c': { const o = p.offset; const sg = o >= 0 ? '+' : '-'; const a = Math.abs(o);
        out += `${p.Y}-${pad(p.m)}-${pad(p.d)}T${pad(p.H)}:${pad(p.i)}:${pad(p.s)}${sg}${pad(Math.floor(a / 3600))}:${pad(Math.floor(a % 3600 / 60))}`; break; }
      case 'P': { const o = p.offset; const sg = o >= 0 ? '+' : '-'; const a = Math.abs(o); out += `${sg}${pad(Math.floor(a / 3600))}:${pad(Math.floor(a % 3600 / 60))}`; break; }
      default: out += c;
    }
  }
  return out;
}
/** date_i18n: Czech genitive month when 'F' follows a day number ("23. prosince"), as WP cs_CZ does. */
export function date_i18n(fmt: string, ts = time()): string {
  // WP's wp_maybe_decline_date(): for cs_CZ declines month names after "j." → genitive.
  const s = phpDate(fmt, ts, { i18n: true });
  return s.replace(/(\d{1,2}\.\s+)(leden|únor|březen|duben|květen|červen|červenec|srpen|září|říjen|listopad|prosinec)\b/g,
    (_m, a: string, mon: string) => a + CS_MONTHS_GEN[CS_MONTHS.indexOf(mon)]);
}
/** Local wall-clock (site TZ) → unix ts. */
export function localToTs(Y: number, m: number, d: number, H = 0, i = 0, s = 0, tz = TZ): number {
  let guess = Date.UTC(Y, m - 1, d, H, i, s) / 1000;
  for (let k = 0; k < 2; k++) guess = Date.UTC(Y, m - 1, d, H, i, s) / 1000 - parts(guess, tz).offset;
  return guess;
}
/** current_time('timestamp') = UTC ts shifted by site offset (legacy WP behaviour). */
export function current_time(kind: 'timestamp' | 'mysql' | 'Y-m-d' | string, gmt = false): any {
  const ts = time();
  if (kind === 'timestamp' || kind === 'U') return gmt ? ts : ts + parts(ts).offset;
  if (kind === 'mysql') return gmt ? phpDate('Y-m-d H:i:s', ts, { tz: 'UTC' }) : phpDate('Y-m-d H:i:s', ts);
  return gmt ? phpDate(kind, ts, { tz: 'UTC' }) : phpDate(kind, ts);
}
/** strtotime for 'Y-m-d', 'Y-m-d H:i:s' (site TZ unless gmt) */
export function strtotime(s: string, tz = TZ): number | false {
  const m = String(s).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return false;
  return localToTs(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0), tz);
}

/* ---------- options / meta ---------- */
export function get_option<T = any>(key: string, dflt: T | false = false): T | false {
  const o = db().options;
  return key in o ? o[key] : dflt;
}
function metaVal(meta: Record<string, any> | undefined, key: string, single: boolean): any {
  if (!meta || !(key in meta)) return single ? '' : [];
  const v = meta[key];
  const multi = v && typeof v === 'object' && !Array.isArray(v) && '__multi__' in v ? (v.__multi__ as any[]) : null;
  if (single) return multi ? multi[0] : v;
  return multi ?? [v];
}
export function get_term_meta(id: number, key: string, single = true): any {
  const t = db().termById.get(Number(id));
  return metaVal(t?.meta, key, single);
}
export function get_post_meta(id: number, key: string, single = true): any {
  const p = db().postById.get(Number(id));
  return metaVal(p?.meta, key, single);
}

/* ---------- terms ---------- */
export function get_term(id: number | Term): Term | null {
  if (typeof id === 'object') return id;
  return db().termById.get(Number(id)) ?? null;
}
export function get_term_by(field: 'slug' | 'name' | 'id' | 'term_id', value: string | number, tax: string): Term | null {
  const d = db();
  if (field === 'slug') return d.termBySlug.get(`${tax}:${value}`) ?? null;
  if (field === 'id' || field === 'term_id') { const t = d.termById.get(Number(value)); return t && t.tax === tax ? t : null; }
  return d.terms.find((t) => t.tax === tax && t.name === value) ?? null;
}
export function terms_of(tax: string): Term[] { return db().terms.filter((t) => t.tax === tax); }

const TAX_BASE: Record<string, string> = {
  'coupon-store': 'shop', 'coupon-category': 'kupony', 'coupon-tag': 'coupon-tag', km_letak_obchod: 'letaky', category: 'blog', post_tag: 'tag', blog_category: 'blog-category',
};
export function get_term_link(t: Term | number | null): string {
  const term = typeof t === 'number' ? get_term(t) : t;
  if (!term) return '';
  if (term.tax === 'category') return `${SITE}/${categoryPath(term)}/`;
  return `${SITE}/${TAX_BASE[term.tax] ?? term.tax}/${term.slug}/`;
}
function categoryPath(t: Term): string {
  // WP category permalinks: /<category_base or 'category'>/<parent>/<slug>/ ; kuponmat uses '/blog/' for category 607 via page_for_posts
  const base = (get_option<string>('category_base', '') as string) || 'category';
  const chain: string[] = [];
  let cur: Term | null = t;
  while (cur) { chain.unshift(cur.slug); cur = cur.parent ? get_term(cur.parent) : null; }
  void base; // Rank Math strip_category_base is on: /<parent>/<slug>/ (old /category/… URLs 301 via _redirects)
  return chain.join('/');
}

/** Terms attached to a post (by taxonomy). */
export function wp_get_post_terms(postId: number, tax: string): Term[] {
  const p = db().postById.get(Number(postId));
  if (!p) return [];
  const out: Term[] = [];
  for (const tt of p.tt) { const t = db().termByTT.get(tt); if (t && t.tax === tax) out.push(t); }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'cs'));
}
export const get_the_terms = wp_get_post_terms;

/* ---------- posts ---------- */
export function get_post(id: number): Post | null { return db().postById.get(Number(id)) ?? null; }
export function get_page_by_path(path: string, type = 'page'): Post | null {
  const slug = path.replace(/^\/|\/$/g, '').split('/').pop() || '';
  const p = db().postBySlug.get(`${type}:${slug}`);
  return p && p.status === 'publish' ? p : null;
}
export function get_permalink(p: Post | number | null): string {
  const post = typeof p === 'number' ? get_post(p) : p;
  if (!post) return '';
  if (post.type === 'page') {
    if (String(post.id) === String(get_option('page_on_front'))) return `${SITE}/`;
    const chain: string[] = [];
    let cur: Post | null = post;
    while (cur) { chain.unshift(cur.slug); cur = cur.parent ? get_post(cur.parent) : null; }
    return `${SITE}/${chain.join('/')}/`;
  }
  if (post.type === 'post') return `${SITE}/${post.slug}/`; // permalink_structure /%postname%/
  if (post.type === 'coupon') return `${SITE}/kupon/${post.slug}/`;
  if (post.type === 'km_letak') return `${SITE}/letak/${post.slug}/`;
  return `${SITE}/?p=${post.id}`;
}
export function get_the_title(p: Post | number): string {
  const post = typeof p === 'number' ? get_post(p) : p;
  return post ? wptexturize(post.title) : '';
}
/** wptexturize subset: WP converts straight quotes/dashes in titles. cs_CZ quotes „“ */
export function wptexturize(s: string): string {
  if (!s) return '';
  return s
    .replace(/(\s)--(\s)/g, '$1&#8211;$2')
    .replace(/ - /g, ' &#8211; ')
    .replace(/\.\.\./g, '&#8230;')
    .replace(/(^|[\s(\[{>])"(?=\S)/g, '$1&#8220;') // live cs_CZ keeps WP's default “ ” for texturized quotes
    .replace(/"/g, '&#8221;')
    .replace(/(\w)'(\w)/g, '$1&#8217;$2');
}

/* ---------- attachments ---------- */
const REG_SIZES: Record<string, [number, number, boolean]> = {
  thumbnail: [150, 150, true], medium: [300, 300, false], medium_large: [768, 0, false], large: [1024, 1024, false],
  'couponis-logo': [150, 0, false], 'couponis-list': [140, 140, false], 'couponis-widget': [60, 60, true], 'couponis-grid': [360, 180, true],
  'couponis-featured-slider': [848, 360, true], 'post-thumbnail': [750, 0, false], 'kuponmat-store-logo': [80, 80, false], 'kuponmat-store-thumb': [40, 40, false],
};
export function uploadUrl(file: string): string { return `${MEDIA}/wp-content/uploads/${file}`; }
export function get_attachment(id: number): Attachment | null { return db().attachments.get(Number(id)) ?? null; }
function constrain(w: number, h: number, mw: number, mh: number): [number, number] {
  if (!mw && !mh) return [w, h];
  let wr = 1, hr = 1, did_w = false, did_h = false;
  if (mw > 0 && w > 0 && w > mw) { wr = mw / w; did_w = true; }
  if (mh > 0 && h > 0 && h > mh) { hr = mh / h; did_h = true; }
  const small = Math.min(wr, hr), large = Math.max(wr, hr);
  let ratio = (Math.trunc(w * large) > mw && mw) || (Math.trunc(h * large) > mh && mh) ? small : large;
  if (!did_w && !did_h) ratio = 1;
  let nw = Math.max(1, Math.round(w * ratio)), nh = Math.max(1, Math.round(h * ratio));
  if (did_w && nw === mw - 1) nw = mw; if (did_h && nh === mh - 1) nh = mh;
  return [nw, nh];
}
/** wp_get_attachment_image_src → [url, w, h, is_intermediate] */
export function wp_get_attachment_image_src(id: number, size: string | [number, number] = 'thumbnail'): [string, number, number, boolean] | null {
  const a = get_attachment(id);
  if (!a) return null;
  const file = a.meta._wp_attached_file as string;
  const meta = a.meta._wp_attachment_metadata as any;
  if (!file) return null;
  const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : '';
  if (typeof size === 'string' && size !== 'full' && meta?.sizes?.[size]) {
    const s = meta.sizes[size];
    return [uploadUrl(dir + s.file), s.width, s.height, true];
  }
  const fw = meta?.width || 0, fh = meta?.height || 0;
  if (size === 'full' || !fw) return [uploadUrl(file), fw, fh, false];
  const reg = typeof size === 'string' ? REG_SIZES[size] : [size[0], size[1], false];
  const [w, h] = reg ? constrain(fw, fh, reg[0], reg[1]) : [fw, fh];
  return [uploadUrl(file), w, h, false];
}
/* srcset exactly like WP core (wp_calculate_image_srcset); size order = registration order (export lost PHP key order). */
const SIZE_ORDER = ['medium', 'large', 'thumbnail', 'medium_large', '1536x1536', '2048x2048', 'kuponmat-store-logo', 'kuponmat-store-thumb',
  'post-thumbnail', 'couponis-featured-slider', 'couponis-list', 'couponis-grid', 'couponis-widget', 'couponis-logo'];
/** wp_constrain_dimensions() */
function wp_constrain_dimensions(w: number, h: number, mw = 0, mh = 0): [number, number] {
  if (!mw && !mh) return [w, h];
  let wr = 1, hr = 1, dw = false, dh = false;
  if (mw > 0 && w > 0 && w > mw) { wr = mw / w; dw = true; }
  if (mh > 0 && h > 0 && h > mh) { hr = mh / h; dh = true; }
  const small = Math.min(wr, hr), large = Math.max(wr, hr);
  let ratio = (Math.trunc(w * large) > mw && mw) || (Math.trunc(h * large) > mh && mh) ? small : large;
  if (!dw && !dh) ratio = 1;
  let nw = Math.max(1, Math.round(w * ratio)), nh = Math.max(1, Math.round(h * ratio));
  if (dw && nw === mw - 1) nw = mw;
  if (dh && nh === mh - 1) nh = mh;
  return [nw, nh];
}
/** wp_image_matches_ratio() */
function wp_image_matches_ratio(w1: number, h1: number, w2: number, h2: number): boolean {
  const [c, e] = w1 > w2 ? [wp_constrain_dimensions(w1, h1, w2), [w2, h2]] : [wp_constrain_dimensions(w2, h2, w1), [w1, h1]];
  return Math.abs(c[0] - e[0]) <= 1 && Math.abs(c[1] - e[1]) <= 1;
}
/** wp_calculate_image_srcset() for attachment id rendered at src/w/h; '' when WP would print no srcset. */
export function km_calculate_image_srcset(id: number, src: string, w: number, h: number): string {
  const a = get_attachment(id);
  const meta = a?.meta._wp_attachment_metadata as any;
  if (!a || !meta?.sizes || !meta.width || !w) return '';
  const file = String(meta.file || a.meta._wp_attached_file || '');
  const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : '';
  const names = Object.keys(meta.sizes).sort((x, y) => {
    const ix = SIZE_ORDER.indexOf(x), iy = SIZE_ORDER.indexOf(y);
    return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy);
  });
  const imgs: { file: string; width: number; height: number }[] = names.map((n) => meta.sizes[n]);
  if (meta.sizes.thumbnail?.['mime-type'] !== 'image/gif') imgs.push({ file: file.slice(file.lastIndexOf('/') + 1), width: meta.width, height: meta.height });
  const srcPath = src.replace(/^https?:\/\/[^/]+\/wp-content\/uploads\//, '');
  let matched = false;
  const order: number[] = [];
  const byW = new Map<number, string>();
  for (const im of imgs) {
    if (!im || !im.file) continue;
    let isSrc = false;
    if (!matched && srcPath.includes(dir + im.file)) { matched = true; isSrc = true; }
    if (im.width > 2048 && !isSrc) continue;
    if (!wp_image_matches_ratio(w, h, im.width, im.height)) continue;
    const url = `${uploadUrl(dir + im.file)} ${im.width}w`;
    if (!byW.has(im.width)) { if (isSrc) order.unshift(im.width); else order.push(im.width); }
    else if (isSrc) { order.splice(order.indexOf(im.width), 1); order.unshift(im.width); }
    byW.set(im.width, url);
  }
  if (!matched || order.length < 2) return '';
  return order.map((k) => byW.get(k)).join(', ');
}
/** wp_get_attachment_image (no lazy attr: WP adds loading=lazy by context; pass explicitly via attrs). */
export function wp_get_attachment_image(id: number, size: string = 'thumbnail', _icon = false, attrs: Record<string, string> = {}): string {
  const a = get_attachment(id);
  const src = wp_get_attachment_image_src(id, size);
  if (!a || !src) return '';
  const [url, w, h] = src;
  const sizeClass = typeof size === 'string' ? size : `${w}x${h}`;
  const at: Record<string, string> = {
    src: url, class: `attachment-${sizeClass} size-${sizeClass}`, alt: String(a.meta._wp_attachment_image_alt ?? '').trim(), decoding: 'async', ...attrs,
  };
  if (!('srcset' in attrs)) {
    const ss = km_calculate_image_srcset(id, url, w, h);
    if (ss) { at.srcset = ss; if (!('sizes' in attrs)) at.sizes = `(max-width: ${w}px) 100vw, ${w}px`; }
  }
  let html = `<img width="${w}" height="${h}"`;
  for (const [k, v] of Object.entries(at)) { if (v === undefined || v === null || (v as any) === false) continue; html += ` ${k}="${k === 'src' ? esc_url(v) : esc_attr(v)}"`; }
  return html + ' />';
}

/* ---------- misc ---------- */
export function home_url(path = '/'): string { return SITE + (path.startsWith('/') ? path : '/' + path); }
export function add_query_arg(args: Record<string, string | number>, url: string): string {
  const [base, hash] = url.split('#');
  const q = Object.entries(args).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
  return base + (base.includes('?') ? '&' : '?') + q + (hash ? '#' + hash : '');
}
export function wp_json_encode(v: unknown): string {
  // PHP json_encode default: escapes '/' and non-ASCII as \uXXXX
  return JSON.stringify(v).replace(/\//g, '\\/').replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
export function wp_trim_words(text: string, num = 55, more = '&hellip;'): string {
  const words = wp_strip_all_tags(text).split(/[\n\r\t ]+/).filter(Boolean);
  if (words.length > num) return words.slice(0, num).join(' ') + more;
  return words.join(' ');
}
export function mb_substr(s: string, start: number, len?: number): string { return [...s].slice(start, len === undefined ? undefined : start + len).join(''); }
export function mb_strlen(s: string): number { return [...s].length; }
export function ucfirst(s: string): string { return s ? s[0].toUpperCase() + s.slice(1) : s; }
export function mb_ucfirst(s: string): string { const a = [...s]; return a.length ? a[0].toLocaleUpperCase('cs') + a.slice(1).join('') : s; }
export function crc32(str: string): number {
  let c: number, crc = 0 ^ -1;
  const bytes = new TextEncoder().encode(str);
  for (const b of bytes) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ -1) >>> 0;
}
/** wpautop (simplified, matches WP for plain paragraphs/br) */
export function wpautop(text: string, br = true): string {
  if (!text.trim()) return '';
  let pee = text.replace(/\r\n|\r/g, '\n') + '\n';
  const allblocks = '(?:table|thead|tfoot|caption|col|colgroup|tbody|tr|td|th|div|dl|dd|dt|ul|ol|li|pre|form|map|area|blockquote|address|style|p|h[1-6]|hr|fieldset|legend|section|article|aside|hgroup|header|footer|nav|figure|figcaption|details|menu|summary)';
  pee = pee.replace(/<br\s*\/?>\s*<br\s*\/?>/g, '\n\n');
  pee = pee.replace(new RegExp(`(<${allblocks}[\\s/>])`, 'g'), '\n\n$1');
  pee = pee.replace(new RegExp(`(</${allblocks}>)`, 'g'), '$1\n\n');
  pee = pee.replace(/\n\n+/g, '\n\n');
  const pees = pee.split(/\n\s*\n/).filter((x) => x.trim() !== '');
  pee = pees.map((p) => '<p>' + p.replace(/^\n*|\n*$/g, '') + '</p>\n').join('');
  pee = pee.replace(/<p>\s*<\/p>/g, '');
  pee = pee.replace(new RegExp(`<p>\\s*(</?${allblocks}[^>]*>)\\s*</p>`, 'g'), '$1');
  pee = pee.replace(new RegExp(`<p>\\s*(</?${allblocks}[^>]*>)`, 'g'), '$1');
  pee = pee.replace(new RegExp(`(</?${allblocks}[^>]*>)\\s*</p>`, 'g'), '$1');
  if (br) pee = pee.replace(/(?<!<br \/>)\s*\n/g, (m, off, all) => (/<\/?\w/.test(all.slice(off + m.length, off + m.length + 2)) ? m : '<br />\n'));
  pee = pee.replace(new RegExp(`(</?${allblocks}[^>]*>)\\s*<br />`, 'g'), '$1');
  return pee;
}
