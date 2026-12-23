/**
 * Coupon queries = port of the WP main-query stack on coupon taxonomies:
 *  - couponis-demo/includes/class.coupon-query.php (INNER JOIN couponis_coupon_data, is_expired, expire ASC)
 *  - functions.php kuponmat_hide_expired_coupons (NOT EXISTS expired), kuponmat_coupons_orderby_newest (post_date DESC, ID DESC)
 *  - redesign.php kuponmat_disc_rank_clauses (_km_disc_rank DESC after is_expired ASC), posts_per_page 30 on stores
 */
import { db, type Post, type Term } from './db';
import { current_time, get_post_meta } from './wp';

export const NO_EXPIRY = 99999999999;
export const COUPONS_PER_PAGE = 10; // couponis_options.coupons_per_page
export const STORE_PER_PAGE = 30;

export function expireOf(p: Post): number {
  const e = p.cdata?.expire;
  return e == null || e === '' ? 0 : Number(e);
}
/** kuponmat_coupon_is_expired: expire set, < 99999999999 and < now (local-shifted ts, as in PHP). */
export function isExpired(p: Post | number): boolean {
  const post = typeof p === 'number' ? db().postById.get(p) : p;
  if (!post) return false;
  const e = expireOf(post);
  return e > 0 && e < NO_EXPIRY && e < Number(current_time('timestamp'));
}
/** couponis_is_expired($expire) used by templates. */
export function couponis_is_expired(expire: number | string): boolean {
  if (!expire) return false;
  return Number(expire) < Number(current_time('timestamp'));
}
export const ctypeOf = (p: Post) => String(p.cdata?.ctype ?? '');
export const isExclusive = (p: Post) => String(p.cdata?.exclusive ?? '') === '1';

/** Published coupon objects attached to term (+ children for hierarchical taxonomies, WP include_children). */
export function couponsInTerm(term: Term, includeChildren = true): Post[] {
  const d = db();
  const ids = new Set<number>(d.objectsByTerm.get(term.id) || []);
  if (includeChildren) {
    const stack = [term.id];
    while (stack.length) {
      const pid = stack.pop()!;
      for (const t of d.terms) if (t.parent === pid && t.tax === term.tax) { (d.objectsByTerm.get(t.id) || []).forEach((i) => ids.add(i)); stack.push(t.id); }
    }
  }
  const out: Post[] = [];
  for (const id of ids) { const p = d.postById.get(id); if (p && p.type === 'coupon' && p.status === 'publish') out.push(p); }
  return out;
}

function cmpMain(a: Post, b: Post): number {
  const nowLocal = Number(current_time('timestamp'));
  const ea = expireOf(a), eb = expireOf(b);
  const xa = ea < nowLocal ? 1 : 0, xb = eb < nowLocal ? 1 : 0;
  if (xa !== xb) return xa - xb;
  const ra = Number(get_post_meta(a.id, '_km_disc_rank') || 0), rb = Number(get_post_meta(b.id, '_km_disc_rank') || 0);
  if (ra !== rb) return rb - ra;
  if (ea !== eb) return ea - eb;
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return b.id - a.id;
}

/** The main query of /shop/<slug>/ or /kupony/<slug>/ (all pages, sorted). */
export function mainTaxQuery(term: Term): Post[] {
  const nowGmt = Number(current_time('timestamp', true));
  const list = couponsInTerm(term, term.tax !== 'coupon-store').filter((p) => {
    if (!p.cdata || Object.values(p.cdata).every((v) => v == null)) return false; // INNER JOIN couponis_coupon_data
    const e = expireOf(p);
    return !(e > 0 && e < NO_EXPIRY && e < nowGmt);
  });
  return list.sort(cmpMain);
}

export function paginate<T>(items: T[], perPage: number): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += perPage) pages.push(items.slice(i, i + perPage));
  return pages.length ? pages : [[]];
}
