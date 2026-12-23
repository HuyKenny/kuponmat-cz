/** /rozcestnik-letaku.xml — own flyer sitemap (includes/letaky.php section 6). WP serves it with X-Robots-Tag: noindex, follow. */
import type { APIRoute } from 'astro';
import { km_letak_sitemap_xml } from '../tpl/letak-helpers';

export const GET: APIRoute = () =>
  new Response(km_letak_sitemap_xml() ?? '', { headers: { 'Content-Type': 'application/xml; charset=UTF-8' } });
