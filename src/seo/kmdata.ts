/**
 * Static JSON for client-side replacements of server endpoints (family `seo`):
 *  /km-data/stores.json   header store search (km_store_search) + ?store=<id> + 404 resolver store lookup
 *  /km-data/r.json        404 resolver tables (redirect404.php maps, categories, letáky chains)
 *  /km-data/k/<h>.json    /kupon/<slug>/ → store slug (live + _wp_old_slug of coupons), h = kmHash(slug) % K_SHARDS
 *  /km-data/o/<n>.json    ?sout/?cout/?dout/?csout targets (src/seo/affiliate.ts)
 */
import { db, type Post, type Term } from '../wp/db';
import { MEDIA } from '../wp/wp';
import { kuponmat_get_store_directory_index, thumbUrl } from './storeindex';
import { LEGACY_STORES, GONE_STORES_MAP, REMOVED_ON_REQUEST } from './resolve';

export const K_SHARDS = 32;
/** djb2 (xor variant), unsigned 32-bit — identical implementation in km-out.js. */
export function kmHash(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h >>> 0;
}

const UPLOADS = `${MEDIA}/wp-content/uploads/`;
/** [term_id, display name, slug, count, logo path under /wp-content/uploads/ or ''] in directory (name) order. */
export function storesJson(): any {
  const rows = kuponmat_get_store_directory_index().map((r) => {
    const logo = r.image_id ? thumbUrl(r.image_id) : '';
    return [r.term_id, r.name, r.slug, r.count, logo.startsWith(UPLOADS) ? logo.slice(UPLOADS.length) : logo];
  });
  return { u: UPLOADS, s: rows };
}

export function resolverJson(): any {
  const cats = db().terms.filter((t) => t.tax === 'coupon-category').map((t) => [t.slug, t.name, t.count]);
  const lchains = db().terms.filter((t) => t.tax === 'km_letak_obchod' && String(t.meta?.km_lo_vypnuto ?? '') !== '1').map((t) => t.slug);
  return {
    cats, lchains, legacy: LEGACY_STORES, gone: GONE_STORES_MAP, removed: REMOVED_ON_REQUEST,
    findcat: { 'voucher-website': 'nakupni-galerie', finance: 'pujcky-a-finance', hracky: 'detske-zbozi-a-hracky', nabytek: 'nabytek-a-bydleni', cestovani: 'cestovani-a-ubytovani', 'elektronika-vsechno-pro-domacnost': 'elektronika-a-spotrebice' },
  };
}

const COLL = new Intl.Collator('und', { sensitivity: 'base' });
function firstStore(p: Post): Term | null {
  const ts: Term[] = [];
  for (const tt of p.tt) { const t = db().termByTT.get(tt); if (t && t.tax === 'coupon-store') ts.push(t); }
  ts.sort((a, b) => COLL.compare(a.name, b.name) || a.id - b.id);
  return ts[0] ?? null;
}
let _k: Record<string, string>[] | null = null;
/** Shard: { couponSlug: storeSlug } — live coupons first, then old slugs (core wp_old_slug_redirect). */
export function kuponShards(): Record<string, string>[] {
  if (_k) return _k;
  const out = Array.from({ length: K_SHARDS }, () => ({} as Record<string, string>));
  const pub = (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish').sort((a, b) => a.id - b.id);
  for (const p of pub) { const t = firstStore(p); if (t) out[kmHash(p.slug) % K_SHARDS][p.slug] = t.slug; }
  for (const p of pub) {
    const t = firstStore(p);
    if (!t) continue;
    const v = p.meta?._wp_old_slug;
    const olds: string[] = v == null ? [] : typeof v === 'object' && '__multi__' in v ? (v as any).__multi__ : [String(v)];
    for (const o of olds) { const sh = out[kmHash(o) % K_SHARDS]; if (!(o in sh)) sh[o] = t.slug; }
  }
  _k = out;
  return out;
}
