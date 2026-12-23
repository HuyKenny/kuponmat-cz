/**
 * Coupon code modal (parent couponis-demo couponis_show_code(), admin-ajax action `show_code`) made static.
 *
 * Live: custom.js POSTs {action: show_code, coupon_id} and inserts the returned HTML into #showCode.
 * Static: the build writes compact per-coupon records into /km-data/c/<id % 256>.json and
 * js/km-static.js (jQuery ajax transport) rebuilds the exact same HTML in the browser.
 * The HTML template itself lives in km-static.js (kmModalHtml); this module prepares the data with
 * PHP semantics (escaping, the_content, get_the_title) so the client only concatenates strings.
 *
 * Notes (port details):
 *  - admin-ajax requests do not run the theme's display-name filter → store name is the RAW term name.
 *  - h4 = esc_html(post_title) (no the_title filters); share links use rawurlencode(get_the_title()) = texturized.
 *  - "Použito N": couponis_register_coupon_used() increments before printing → used + 1 (count is frozen at build).
 *  - The affiliate URL is never part of the data (live modal links go through /?sout= /?csout= /?dout=).
 */
import { db, type Post } from '../wp/db';
import { km_calculate_image_srcset, SITE, esc_attr, esc_html, esc_url, get_attachment, get_term_link, get_term_meta, uploadUrl, wp_get_attachment_image, wp_get_attachment_image_src, wp_get_post_terms, wptexturize, wpautop } from '../wp/wp';

export const MODAL_SHARDS = 256;

/* ---------- srcset exactly like WP core (wp_calculate_image_srcset) ----------
 * src/wp/wp.ts srcset() differs from core (no aspect-ratio filter for smaller sources, src not first, alphabetical
 * size order because data/ stores metadata with sorted keys). Kept local (shared file = additive edits only).
 * Size order: data/posts-attachment.jsonl lost the PHP array order; every attachment in the export follows this
 * registration order (verified on all 2 608 attachments of the 23. 12. 2026 export). */
/** wp_get_attachment_image() (no extra attrs) with the core srcset above. */
export function km_wp_get_attachment_image(id: number, size: string): string {
  const html = wp_get_attachment_image(id, size, false, { srcset: '' });
  const s = wp_get_attachment_image_src(id, size);
  if (!html || !s) return html;
  const base = html.replace(/ srcset="[^"]*"/, '');
  const ss = km_calculate_image_srcset(id, s[0], s[1], s[2]);
  return ss ? base.replace(/ \/>$/, ` srcset="${esc_attr(ss)}" sizes="${esc_attr(`(max-width: ${s[1]}px) 100vw, ${s[1]}px`)}" />`) : base;
}

/** wptexturize() subset for plain text (no tags): dashes, ellipsis, quotes (cs_CZ), dimensions, lone ampersands. */
export function km_texturize_text(s: string): string {
  if (!s) return s;
  let t = s.replace(/---/g, '&#8212;').replace(/(^|\s)--(?=\s|$)/g, '$1&#8212;').replace(/(?<!xn)--/g, '&#8211;');
  t = wptexturize(t);
  t = t.replace(/(^|\s)-(?=\s|$)/g, '$1&#8211;');
  t = t.replace(/\b(\d[\d.,]*)x(\d[\d.,]*)\b/g, '$1&#215;$2');
  t = t.replace(/&(?!#(?:\d+|x[a-f0-9]+);|[a-z1-4]{1,8};)/gi, '&#038;');
  return t;
}
/** wptexturize() over HTML: only text between tags is touched. */
export function km_texturize_html(html: string): string {
  return html.split(/(<[^>]*>)/).map((part) => (part.startsWith('<') ? part : km_texturize_text(part))).join('');
}
/** get_the_title() for a coupon (the_title filters: wptexturize, convert_chars, trim). */
export function km_the_title(raw: string): string {
  return km_texturize_text(String(raw ?? '')).trim();
}
/** apply_filters('the_content', post_content) for coupon bodies (paragraph blocks, freeform, classic text). */
export function km_coupon_the_content(raw: string): string {
  const c = String(raw ?? '');
  if (c.includes('<!-- wp:')) {
    // do_blocks(): paragraph → inner HTML with the block class on <p>; other blocks → inner HTML. wpautop is skipped.
    let out = c.replace(/<!-- wp:paragraph(?: \{.*?\})? -->([\s\S]*?)<!-- \/wp:paragraph -->/g, (_m, inner: string) =>
      inner.replace(/<p(\s+class="([^"]*)")?>/, (_p, _a, cls) => (cls ? `<p class="wp-block-paragraph ${cls}">` : '<p class="wp-block-paragraph">')));
    out = out.replace(/<!-- \/?wp:[^>]*? -->/g, '');
    return km_texturize_html(out);
  }
  return wpautop(km_texturize_html(c));
}

export interface ModalCoupon {
  t: string; // esc_html(post_title)
  y: string; // ctype ('1' code, '2' printable, '3' deal, '' = none)
  k?: string; // type 1: esc_attr(coupon_code); type 2: esc_url(printable image src)
  s?: number; // store term id (first coupon-store term by name)
  l?: 'c' | 's'; // modal link: c = /?csout=<id> (coupon_spec_link), s = /?sout=<store> (store_url)
  u: number; // used + 1
  h: string; // the_content
  p: string; // post_name (permalink = SITE/kupon/<p>/)
  g?: string; // get_the_title() when it differs from t (share links use rawurlencode(get_the_title()))
}
export interface ModalStore { n: string; u: string; i: string } // raw name, term link, couponis-logo <img>

function modalCoupon(p: Post): ModalCoupon {
  const ctype = p.cdata?.ctype == null ? '' : String(p.cdata.ctype);
  const store = wp_get_post_terms(p.id, 'coupon-store')[0] ?? null;
  const spec = String(p.meta.coupon_spec_link ?? '');
  const storeUrl = store ? String(get_term_meta(store.id, 'store_url') ?? '') : '';
  const used = Number(p.cdata?.used || 0) + 1;
  const rec: ModalCoupon = { t: esc_html(p.title), y: ctype, u: used, h: km_coupon_the_content(p.content), p: p.slug };
  if (ctype === '1') rec.k = esc_attr(String(p.meta.coupon_code ?? ''));
  if (ctype === '2') {
    const pr = Number(p.meta.coupon_printable || 0);
    const src = pr ? wp_get_attachment_image_src(pr, 'full') : null;
    if (pr) rec.k = esc_url(src?.[0] ?? '');
  }
  if (store) rec.s = store.id;
  if (spec) rec.l = 'c'; else if (storeUrl) rec.l = 's';
  const g = km_the_title(p.title);
  if (g !== rec.t) rec.g = g; // client falls back to t (esc_html title) when they match
  return rec;
}
function modalStore(id: number): ModalStore {
  const t = db().termById.get(id)!;
  const img = Number(get_term_meta(id, 'store_image') || 0);
  return { n: t.name, u: get_term_link(t), i: img ? km_wp_get_attachment_image(img, 'couponis-logo') : '' };
}

/** Shard payload: every published coupon with id % 256 === shard, plus the stores they reference. */
export function modalShard(shard: number): { c: Record<string, ModalCoupon>; s: Record<string, ModalStore> } {
  const c: Record<string, ModalCoupon> = {};
  const s: Record<string, ModalStore> = {};
  for (const p of db().postsByType.get('coupon') || []) {
    if (p.status !== 'publish' || p.id % MODAL_SHARDS !== shard) continue;
    const rec = modalCoupon(p);
    c[String(p.id)] = rec;
    if (rec.s && !s[String(rec.s)]) s[String(rec.s)] = modalStore(rec.s);
  }
  return { c, s };
}
export const MODAL_SITE = SITE;
