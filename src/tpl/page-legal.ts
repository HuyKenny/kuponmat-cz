/** page-tpl_legal.php */
import type { Post } from '../wp/db';
import type { PageCtx } from '../wp/chrome';
import { esc_attr, esc_html, get_permalink, phpDate, sanitize_title, wp_strip_all_tags, strtotime, SITE } from '../wp/wp';
import { kuponmat_v2_breadcrumbs } from '../wp/theme';
import { adminPerson, graph, isoGmt, orgNode, websiteNode } from '../wp/seo';
import { readingTime, rendered, rmPostDescription, rmPostRobots, rmPostTitle } from './rankmath';

export function renderLegal(p: Post): { ctx: PageCtx; main: string } {
  const title = p.title;
  let content = rendered(p.id)?.html ?? '';
  const toc: [string, string][] = [];
  content = content.replace(/<h2>(.*?)<\/h2>/gu, (_m, inner: string) => {
    const id = sanitize_title(wp_strip_all_tags(inner));
    toc.push([id, wp_strip_all_tags(inner)]);
    return `<h2 id="${esc_attr(id)}">${inner}</h2>`;
  });
  let updated = phpDate('j. n. Y', strtotime(p.modified) as number);
  const m = content.match(/\[\[platne-od:([^\]]+)\]\]/u);
  if (m) {
    updated = m[1].trim();
    content = content.replace(/<p>\s*\[\[platne-od:[^\]]+\]\]\s*<\/p>|\[\[platne-od:[^\]]+\]\]/gu, '');
  }
  const isContact = p.slug === 'kontakty';
  const main = `<main>
    <div class="km-container">
        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], [title, '']])}        <article class="km-legal">
            <div class="km-legal-head">
                <h1>${esc_html(title)}</h1>
                ${!isContact ? `<p class="km-legal-date">Platné a účinné od ${esc_html(updated)}</p>` : ''}            </div>
            ${!isContact && toc.length >= 4 ? `            <nav class="km-legal-toc" aria-label="Obsah stránky">
                <strong>Na této stránce</strong>
                <ol>
                    ${toc.map(([id, t]) => `<li><a href="#${esc_attr(id)}">${esc_html(t)}</a></li>`).join('')}                </ol>
            </nav>
            ` : ''}            <div class="km-legal-body">${content}</div>
        </article>
    </div>
</main>
`;
  const url = get_permalink(p);
  const t = rmPostTitle(p);
  const d = rmPostDescription(p);
  const pub = isoGmt(p.date_gmt), mod = isoGmt(p.modified_gmt);
  const ld = graph([
    orgNode(), websiteNode(),
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: t, datePublished: pub, dateModified: mod, isPartOf: { '@id': `${SITE}/#website` }, inLanguage: 'cs' },
    adminPerson(),
    { '@type': 'Article', headline: t, datePublished: pub, dateModified: mod, author: { '@id': `${SITE}/author/admin/`, name: 'admin' }, publisher: { '@id': `${SITE}/#organization` },
      ...(d ? { description: d } : {}), name: t, '@id': `${url}#richSnippet`, isPartOf: { '@id': `${url}#webpage` }, inLanguage: 'cs', mainEntityOfPage: { '@id': `${url}#webpage` } },
  ]);
  const ctx: PageCtx = {
    seo: { title: t, description: d, robots: rmPostRobots(p), canonical: rmPostRobots(p).includes('noindex') ? null : url, ogUrl: url, ogType: 'article', ogUpdated: mod,
      og: [], twitter: readingTime(content), jsonld: ld },
    bodyClass: `wp-singular page-template page-template-page-tpl_legal page-template-page-tpl_legal-php page page-id-${p.id} wp-theme-couponis wp-child-theme-couponis-child`,
    pageMeta: { type: 'page', slug: '' }, url,
  };
  ctx.seo.ogAfter = [['article:published_time', pub], ['article:modified_time', mod]];
  return { ctx, main };
}
