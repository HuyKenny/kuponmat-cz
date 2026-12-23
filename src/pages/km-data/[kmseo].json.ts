/** /km-data/stores.json (header search, ?store=) and /km-data/r.json (404 resolver tables) — family `seo`. */
import type { APIRoute } from 'astro';
import { only } from '../../wp/only';
import { storesJson, resolverJson } from '../../seo/kmdata';

export function getStaticPaths() {
  if (!only('seo')) return [];
  return [{ params: { kmseo: 'stores' } }, { params: { kmseo: 'r' } }];
}
export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(params.kmseo === 'stores' ? storesJson() : resolverJson()), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
