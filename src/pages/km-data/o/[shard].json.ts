/** /km-data/o/<id % 128>.json — resolved ?sout/?cout/?dout/?csout targets (read by js/km-out.js). Family `seo`. */
import type { APIRoute } from 'astro';
import { only } from '../../../wp/only';
import { OUT_SHARDS, outShards } from '../../../seo/affiliate';

export function getStaticPaths() {
  if (!only('seo')) return [];
  return Array.from({ length: OUT_SHARDS }, (_, i) => ({ params: { shard: String(i) } }));
}
export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(outShards()[Number(params.shard)]), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
