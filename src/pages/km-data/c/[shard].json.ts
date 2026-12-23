/** /km-data/c/<id % 256>.json — static replacement of admin-ajax `show_code` (read by js/km-static.js). */
import type { APIRoute } from 'astro';
import { only } from '../../../wp/only';
import { MODAL_SHARDS, modalShard } from '../../../tpl/coupon-modal';

export function getStaticPaths() {
  if (!only('modal')) return [];
  return Array.from({ length: MODAL_SHARDS }, (_, i) => ({ params: { shard: String(i) } }));
}
export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(modalShard(Number(params.shard))), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
