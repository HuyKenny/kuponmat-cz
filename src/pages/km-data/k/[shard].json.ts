/** /km-data/k/<kmHash(slug) % 32>.json — coupon slug → store slug for the 404 resolver in js/km-out.js. Family `seo`. */
import type { APIRoute } from 'astro';
import { only } from '../../../wp/only';
import { K_SHARDS, kuponShards } from '../../../seo/kmdata';

export function getStaticPaths() {
  if (!only('seo')) return [];
  return Array.from({ length: K_SHARDS }, (_, i) => ({ params: { shard: String(i) } }));
}
export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(kuponShards()[Number(params.shard)]), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
