/**
 * Rank Math head + JSON-LD for WP pages rendered by hub templates (/obchody/, /kategorie/, /slevove-kupony/, …).
 * Same graph as the live pages: Organization+WebSite+WebPage+author Person+Article.
 */
import type { Post } from '../wp/db';
import type { PageCtx, Seo } from '../wp/chrome';
import { ROBOTS_INDEX } from '../wp/chrome';
import { SITE, get_permalink } from '../wp/wp';
import { adminPerson, graph, isoGmt, orgNode, websiteNode } from '../wp/seo';
import { readingTime, rendered } from './rankmath';

const LENKA_AVATAR = 'https://secure.gravatar.com/avatar/6bc278cbdc660559d64fe7cd34b7910a2955345beef30f72ecaf15bf9dda051e?s=96&amp;d=mm&amp;r=g';
/** Rank Math author node + Article author ref by post_author (1 admin, 2 Lenka, 0 none). */
function authorNodes(author: number): [Record<string, any>, Record<string, any>] {
  if (author === 1) return [adminPerson(), { '@id': `${SITE}/author/admin/`, name: 'admin' }];
  if (author === 2) {
    return [{ '@type': 'Person', '@id': `${SITE}/author/lenka/`, name: 'Lenka', url: `${SITE}/author/lenka/`,
      image: { '@type': 'ImageObject', '@id': LENKA_AVATAR, url: LENKA_AVATAR, caption: 'Lenka', inLanguage: 'cs' }, worksFor: { '@id': `${SITE}/#organization` } },
    { '@id': `${SITE}/author/lenka/`, name: 'Lenka' }];
  }
  const av = 'https://secure.gravatar.com/avatar/?s=96&amp;d=mm&amp;r=g';
  return [{ '@type': 'Person', '@id': `${SITE}/author/`, url: `${SITE}/author/`, image: { '@type': 'ImageObject', '@id': av, url: av, inLanguage: 'cs' }, worksFor: { '@id': `${SITE}/#organization` } },
    { '@id': `${SITE}/author/` }];
}

export interface PageSeoOpts {
  title: string; description: string; noindex?: boolean; url?: string; canonical?: string | null;
  hreflang?: [string, string][]; bodyClassExtra?: { paged?: number }; pageMetaType?: string;
}
/** Build PageCtx for a WP page using template `tpl` (e.g. 'page-tpl_coupons'). */
export function pageCtx(p: Post, tpl: string, o: PageSeoOpts): PageCtx {
  const url = o.url ?? get_permalink(p);
  const pub = isoGmt(p.date_gmt), mod = isoGmt(p.modified_gmt);
  const [person, authorRef] = authorNodes(Number(p.author ?? 0));
  const article: Record<string, any> = { '@type': 'Article', headline: o.title, datePublished: pub, dateModified: mod, author: authorRef, publisher: { '@id': `${SITE}/#organization` } };
  if (o.description) article.description = o.description;
  Object.assign(article, { name: o.title, '@id': `${url}#richSnippet`, isPartOf: { '@id': `${url}#webpage` }, inLanguage: 'cs', mainEntityOfPage: { '@id': `${url}#webpage` } });
  const ld = graph([
    orgNode(), websiteNode(),
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: o.title, datePublished: pub, dateModified: mod, isPartOf: { '@id': `${SITE}/#website` }, inLanguage: 'cs' },
    person, article,
  ]);
  const html = rendered(p.id)?.html ?? p.content ?? '';
  const seo: Seo = {
    title: o.title, description: o.description, robots: o.noindex ? 'follow, noindex' : ROBOTS_INDEX,
    canonical: o.noindex ? null : (o.canonical ?? url), ogUrl: o.canonical ?? url, ogType: 'article',
    og: [], twitter: readingTime(html), jsonld: ld, hreflang: o.hreflang,
  };
  if (mod !== pub) { seo.ogUpdated = mod; seo.ogAfter = [['article:published_time', pub], ['article:modified_time', mod]]; } else seo.ogAfter = [['article:published_time', pub]];
  const paged = o.bodyClassExtra?.paged ?? 0;
  const bodyClass = `${paged > 1 ? 'paged ' : ''}wp-singular page-template page-template-${tpl} page-template-${tpl}-php page page-id-${p.id}${paged > 1 ? ` paged-${paged} page-paged-${paged}` : ''} wp-theme-couponis wp-child-theme-couponis-child`;
  return { seo, bodyClass, pageMeta: { type: o.pageMetaType ?? 'page', slug: '' }, url };
}
