/**
 * Root-level SEO/infra files (family `seo`): robots.txt, sitemap_index.xml, Rank Math child sitemaps,
 * rozcestnik-obchodu.xml, and the Cloudflare Pages control files _redirects / _headers.
 * One param route so `KM_ONLY=<other family>` builds skip all of them.
 */
import type { APIRoute } from 'astro';
import { only } from '../wp/only';
import { sitemapFiles, sitemapIndex, sitemapXml, hubSitemap, robotsTxt } from '../seo/sitemaps';
import { redirectsFile, headersFile } from '../seo/redirects';

export function getStaticPaths() {
  if (!only('seo')) return [];
  const names = ['robots.txt', 'sitemap_index.xml', 'rozcestnik-obchodu.xml', '_redirects', '_headers', ...sitemapFiles().map((f) => f.name)];
  return names.map((seofile) => ({ params: { seofile } }));
}

const TYPES: Record<string, string> = { txt: 'text/plain; charset=UTF-8', xml: 'application/xml; charset=UTF-8' };

export const GET: APIRoute = ({ params }) => {
  const f = String(params.seofile);
  let body: string | null;
  if (f === 'robots.txt') body = robotsTxt();
  else if (f === 'sitemap_index.xml') body = sitemapIndex();
  else if (f === 'rozcestnik-obchodu.xml') body = hubSitemap();
  else if (f === '_redirects') body = redirectsFile();
  else if (f === '_headers') body = headersFile();
  else body = sitemapXml(f);
  if (body === null) return new Response('Not found', { status: 404 });
  const ext = f.includes('.') ? f.split('.').pop()! : '';
  return new Response(body, { headers: { 'Content-Type': TYPES[ext] ?? 'text/plain; charset=UTF-8' } });
};
