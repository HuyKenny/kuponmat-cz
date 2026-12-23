/** Shared bits for blog posts / category archives (and the Rank Math nodes other templates in this family reuse). */
import { db, type Post, type Term } from '../wp/db';
import { SITE, get_attachment, get_post_meta, get_option, get_permalink, html_entity_decode, wp_get_post_terms, wp_strip_all_tags, wp_get_attachment_image } from '../wp/wp';
import { graph, websiteNode, adminPerson } from '../wp/seo';
import { kuponmat_cs_plural } from '../wp/theme';

export const ROBOTS_NOINDEX = 'follow, noindex';
export const THEME_CLASSES = 'wp-theme-couponis wp-child-theme-couponis-child';
export const BLOG_PER_PAGE = () => Number(get_option('posts_per_page', 9)) || 9;

const LENKA_AVATAR = 'https://secure.gravatar.com/avatar/6bc278cbdc660559d64fe7cd34b7910a2955345beef30f72ecaf15bf9dda051e?s=96&amp;d=mm&amp;r=g';
/** Rank Math author Person node + display name, by post_author (1 admin, 2 Lenka). */
export function authorPerson(author: number): { node: Record<string, any>; name: string } {
  if (author === 1) return { node: adminPerson(), name: 'admin' };
  return {
    node: { '@type': 'Person', '@id': `${SITE}/author/lenka/`, name: 'Lenka', url: `${SITE}/author/lenka/`,
      image: { '@type': 'ImageObject', '@id': LENKA_AVATAR, url: LENKA_AVATAR, caption: 'Lenka', inLanguage: 'cs' }, worksFor: { '@id': `${SITE}/#organization` } },
    name: 'Lenka',
  };
}

/** Archive graph (category / taxonomy pages): bare WholesaleStore org node (no founder/sameAs), WebSite, CollectionPage. */
export function collectionPageGraph(url: string, name: string): string {
  return graph([
    { '@type': 'WholesaleStore', '@id': `${SITE}/#organization`, name: 'KupónMat', url: SITE, openingHours: ['Mo,Tu,We,Th,Fr,Sa,Su 09:00-17:00'] },
    websiteNode(),
    { '@type': 'CollectionPage', '@id': `${url}#webpage`, url, name, isPartOf: { '@id': `${SITE}/#website` }, inLanguage: 'cs' },
  ]);
}

/** Category link: Rank Math strips the category base → /<slug>/ (parents prefixed). */
export function categoryLink(t: Term): string {
  const parts = [t.slug];
  let p = t.parent;
  while (p) { const pt = db().termById.get(p); if (!pt) break; parts.unshift(pt.slug); p = pt.parent; }
  return `${SITE}/${parts.join('/')}/`;
}

let _posts: Post[] | null = null;
/** Published posts, newest first (WP orderby post_date DESC). MySQL leaves equal dates unordered; live mostly shows them by ID ASC. */
export function publishedPosts(): Post[] {
  return (_posts ??= (db().postsByType.get('post') || []).filter((p) => p.status === 'publish')
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.id - b.id)));
}
export function postsInCategory(catId: number): Post[] {
  const ids = new Set(db().objectsByTerm.get(catId) || []);
  return publishedPosts().filter((p) => ids.has(p.id));
}
/** Categories with posts (get_categories hide_empty, orderby count DESC). */
export function blogCategories(limit = 12): Term[] {
  return db().terms.filter((t) => t.tax === 'category' && t.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
}
/** get_the_category()[0] — terms sorted by name. */
export const postCategory = (p: Post): Term | null => wp_get_post_terms(p.id, 'category')[0] ?? null;

export const thumbId = (p: Post) => Number(p.meta._thumbnail_id || 0) || 0;
/** the_post_thumbnail($size, $attr) — adds `wp-post-image` to the class. */
export function the_post_thumbnail(p: Post, size: string, attrs: Record<string, string> = {}): string {
  const id = thumbId(p);
  if (!id || !get_attachment(id)) return '';
  const cls = (attrs.class ?? `attachment-${size} size-${size}`) + ' wp-post-image';
  return wp_get_attachment_image(id, size, false, { ...attrs, class: cls });
}

/** Rank Math reading time: whitespace words of the stripped post content / 200, floored. */
export function rmReadingMinutes(p: Post): string {
  const words = wp_strip_all_tags(String(p.content ?? '')).split(/\s+/).filter(Boolean).length;
  const min = Math.floor(words / 200);
  return min < 1 ? 'Méně než minuta' : `${min} ${kuponmat_cs_plural(min, 'minuta', 'minuty', 'minut')}`;
}
/** Theme: max(1, round(str_word_count(wp_strip_all_tags(content)) / 200)) — str_word_count counts ASCII letter runs. */
export function themeReadingMinutes(p: Post): number {
  const words = (wp_strip_all_tags(String(p.content ?? '')).match(/[A-Za-z'-]+/g) || []).length;
  return Math.max(1, Math.floor(words / 200 + 0.5));
}

/** Old-slug redirects (_wp_old_slug → wp_old_slug_redirect), skipped when the old path is taken by a live page/post. */
export function blogRedirects(): [string, string, number][] {
  const taken = new Set<string>();
  for (const t of ['post', 'page']) for (const p of db().postsByType.get(t) || []) if (p.status === 'publish') taken.add(p.slug);
  const out: [string, string, number][] = [];
  for (const p of publishedPosts()) {
    const olds = ((get_post_meta(p.id, '_wp_old_slug', false) as unknown[]) || []).filter((v) => v != null && v !== '').map(String);
    for (const o of olds) if (o && o !== p.slug && !taken.has(o)) out.push([`/${o}/`, new URL(get_permalink(p)).pathname, 301]);
  }
  return out;
}

export const decodedTitle = (p: Post) => html_entity_decode(p.title);

/**
 * Rank Math Link_Attributes on the_content (option new_window_external_links = on): external <a> without a
 * target get target="_blank" (appended) and "noopener" in rel. rendered.jsonl was exported without this filter.
 */
export function rmLinkAttributes(html: string): string {
  return html.replace(/<a\s[^>]+>/g, (tag) => {
    const attrs: [string, string][] = [];
    for (const m of tag.slice(2, -1).matchAll(/([^\s=]+)\s*=\s*(["'])(.*?)\2/gs)) attrs.push([m[1], m[3]]);
    const get = (k: string) => attrs.find(([n]) => n.toLowerCase() === k);
    const href = get('href')?.[1] ?? '';
    const host = href.match(/^(?:https?:)?\/\/([^/:?#]+)/i)?.[1]?.toLowerCase();
    if (!host || host === 'kuponmat.cz' || host === 'www.kuponmat.cz' || get('target')) return tag;
    attrs.push(['target', '_blank']);
    const rel = get('rel');
    if (rel) { if (!/\bnoopener\b/.test(rel[1])) rel[1] = `${rel[1]} noopener`.trim(); } else attrs.push(['rel', 'noopener']);
    return '<a' + attrs.map(([k, v]) => ` ${k}="${v}"`).join('') + '>';
  });
}
