/**
 * /feed/ — RSS2 of the newest posts. Emitted as feed/index.html so it is served at /feed/;
 * _headers must set `Content-Type: application/rss+xml; charset=UTF-8` for /feed/ (WP sends that).
 */
import type { APIRoute } from 'astro';
import { rssFeed } from '../../tpl/blog-feed';

export const GET: APIRoute = () => new Response(rssFeed(), { headers: { 'Content-Type': 'application/rss+xml; charset=UTF-8' } });
