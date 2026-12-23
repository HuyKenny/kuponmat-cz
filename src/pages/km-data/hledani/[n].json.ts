/**
 * /km-data/hledani/index.json — client-side search index for /hledani/?keyword= (see src/tpl/search.ts);
 * /km-data/hledani/<id % SEARCH_SHARDS>.json — pre-rendered coupon-list-item.php HTML for the results.
 */
import type { APIRoute } from 'astro';
import { only } from '../../../wp/only';
import { SEARCH_SHARDS, searchIndex, searchShard } from '../../../tpl/search';

export function getStaticPaths() {
  if (!only('search')) return [];
  return ['index', ...Array.from({ length: SEARCH_SHARDS }, (_, i) => String(i))].map((n) => ({ params: { n } }));
}
export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(params.n === 'index' ? searchIndex() : searchShard(Number(params.n))), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
