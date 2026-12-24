/** single.php (blog posts at /<slug>/) and archive.php (category archives /blog/, /tipy-a-triky/ + /page/N/). */
import { db, type Post, type Term } from '../wp/db';
import type { PageCtx } from '../wp/chrome';
import { SITE, esc_html, esc_url, get_attachment, get_option, get_permalink, html_entity_decode, phpDate, strtotime, wp_get_attachment_image_src, wp_trim_words } from '../wp/wp';
import { kuponmat_v2_breadcrumbs } from '../wp/theme';
import { graph, isoGmt, orgNode, websiteNode } from '../wp/seo';
import { km_get_the_title } from './store-helpers';
import { paginate_links_array, pagedUrl } from './hub-common';
import { rendered, rmPostDescription, rmPostRobots, rmPostTitle } from './rankmath';
import {
  BLOG_PER_PAGE, THEME_CLASSES, authorPerson, blogCategories, categoryLink, collectionPageGraph, postCategory, postsInCategory, publishedPosts,
  rmLinkAttributes, rmReadingMinutes, the_post_thumbnail, themeReadingMinutes, thumbId,
} from './blog-helpers';

type Rendered = { ctx: PageCtx; main: string };
const dateJnY = (p: Post) => phpDate('j. n. Y', strtotime(p.date) as number);
const blogIndexUrl = () => get_permalink(Number(get_option('page_for_posts', 16)));

/* ------------------------------------------------------------------ single.php */
/** Published posts routed at /<slug>/ (through the [slug] dispatcher). */
export function routablePosts(): Post[] {
  return publishedPosts();
}

export function renderPost(p: Post): Rendered {
  const url = get_permalink(p);
  const title = km_get_the_title(p);
  const cat = postCategory(p);
  const content = rmLinkAttributes(rendered(p.id)?.html ?? '');
  const feature = the_post_thumbnail(p, 'large', { fetchpriority: 'high' });
  const related = publishedPosts().filter((x) => x.id !== p.id).slice(0, 3);

  const main = `<main>
    <div class="km-container">

        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Magazín', `${SITE}/blog/`], [title, '']])}
                <article class="km-article">
            <header class="km-article-header">
                ${cat ? `                <a class="km-article-cat" href="${esc_url(categoryLink(cat))}">${esc_html(cat.name)}</a>
                ` : ''}                <h1>${title}</h1>
                <div class="km-article-meta">
                    <span>${dateJnY(p)}</span>
                                        <span>&middot; ${themeReadingMinutes(p)} min čtení</span>
                </div>
            </header>

            ${feature ? `            <div class="km-article-feature">
                ${feature}            </div>
            ` : ''}
            <div class="km-article-body">
                ${content}
            </div>

                    </article>

        ${related.length ? `        <section class="km-section">
            <div class="km-section-header">
                <h2>Další články</h2>
                <a href="${esc_url(blogIndexUrl())}">Všechny články &rsaquo;</a>
            </div>
            <div class="km-magazine-grid">
                ${related.map((r) => `                <a href="${esc_url(get_permalink(r))}" class="km-magazine-card">
                    ${thumbId(r) ? `                        ${the_post_thumbnail(r, 'medium', { class: 'km-magazine-card-img', loading: 'lazy' })}
                    ` : `                        <div class="km-magazine-card-img"></div>
                    `}                    <div class="km-magazine-card-body">
                        <div class="meta">${dateJnY(r)}</div>
                        <h3>${km_get_the_title(r)}</h3>
                    </div>
                </a>
                `).join('')}            </div>
        </section>
        ` : ''}
    </div>
</main>
`;

  // Rank Math head: BlogPosting graph with the featured image as primaryImageOfPage
  const seoTitle = rmPostTitle(p);
  const desc = rmPostDescription(p);
  const robots = rmPostRobots(p);
  const pub = isoGmt(p.date_gmt), mod = isoGmt(p.modified_gmt);
  const author = authorPerson(Number(p.author ?? 0));
  const section = cat ? html_entity_decode(cat.name) : '';
  const tid = thumbId(p);
  const att = tid ? get_attachment(tid) : null;
  const full = att ? wp_get_attachment_image_src(tid, 'full') : null;
  const alt = att ? String(att.meta._wp_attachment_image_alt ?? '').trim() : '';
  const nodes: Record<string, any>[] = [orgNode(), websiteNode()];
  let imgId = '';
  if (full) {
    imgId = full[0];
    nodes.push({ '@type': 'ImageObject', '@id': imgId, url: imgId, width: String(full[1]), height: String(full[2]), ...(alt ? { caption: alt } : {}), inLanguage: 'cs' });
  }
  nodes.push({ '@type': 'WebPage', '@id': `${url}#webpage`, url, name: seoTitle, datePublished: pub, dateModified: mod, isPartOf: { '@id': `${SITE}/#website` },
    ...(imgId ? { primaryImageOfPage: { '@id': imgId } } : {}), inLanguage: 'cs' });
  nodes.push(author.node);
  const fk = String(p.meta.rank_math_focus_keyword ?? '').split(',')[0].trim();
  nodes.push({
    '@type': 'BlogPosting', headline: seoTitle, ...(fk ? { keywords: fk } : {}), datePublished: pub, dateModified: mod, ...(section ? { articleSection: section } : {}),
    author: { '@id': author.node['@id'], name: author.name }, publisher: { '@id': `${SITE}/#organization` }, ...(desc ? { description: desc } : {}), name: seoTitle,
    '@id': `${url}#richSnippet`, isPartOf: { '@id': `${url}#webpage` }, ...(imgId ? { image: { '@id': imgId } } : {}), inLanguage: 'cs', mainEntityOfPage: { '@id': `${url}#webpage` },
  });

  const ogAfter: [string, string][] = [];
  if (full) {
    const mime = att?.mime || '';
    ogAfter.push(['og:image', full[0]], ['og:image:secure_url', full[0]], ['og:image:width', String(full[1])], ['og:image:height', String(full[2])],
      ['og:image:alt', alt || html_entity_decode(p.title)]);
    if (mime) ogAfter.push(['og:image:type', mime]);
  }
  ogAfter.push(['article:published_time', pub]);
  if (mod !== pub) ogAfter.push(['article:modified_time', mod]);
  const twitter: [string, string][] = [];
  if (full) twitter.push(['twitter:image', full[0]]);
  twitter.push(['twitter:label1', 'Napsal/a'], ['twitter:data1', author.name], ['twitter:label2', 'Doba čtení'], ['twitter:data2', rmReadingMinutes(p)]);

  const noindex = robots.includes('noindex');
  const ctx: PageCtx = {
    seo: {
      title: esc_html(seoTitle), description: desc, robots, canonical: noindex ? null : url, ogUrl: url, ogType: 'article',
      og: section ? [['article:section', section]] : [], ogUpdated: mod !== pub ? mod : undefined, ogAfter, twitter, jsonld: graph(nodes),
    },
    bodyClass: `wp-singular post-template-default single single-post postid-${p.id} single-format-standard ${THEME_CLASSES}`,
    pageMeta: { type: 'blog', slug: '' }, url,
  };
  return { ctx, main };
}

/* ------------------------------------------------------------------ archive.php (category) */
/** Category archives with pagination: [term, paged]. */
export function routableCategoryPages(): { term: Term; paged: number }[] {
  const out: { term: Term; paged: number }[] = [];
  for (const t of db().terms) {
    if (t.tax !== 'category') continue;
    const n = postsInCategory(t.id).length;
    if (!n) continue;
    const pages = Math.ceil(n / BLOG_PER_PAGE());
    for (let i = 1; i <= pages; i++) out.push({ term: t, paged: i });
  }
  return out;
}

/** Rank Math / theme description for category archives (kuponmat_seo_filter_description: blog category 607). */
function categoryDescription(t: Term): string {
  const own = String(t.meta?.rank_math_description ?? '').trim() || t.description.trim();
  if (own) return own;
  if (t.slug === 'blog' || t.id === 607) return 'Blog KuponMat.cz přináší tipy k online nákupům, slevovým kódům, výběru obchodů a chytrému využívání aktuálních nabídek.';
  const name = html_entity_decode(t.name);
  return `${name} od KupónMatu: praktické rady, jak nakupovat online levněji, správně použít slevový kód a nenaletět na falešné slevy.`;
}

export function renderCategory(t: Term, paged = 1): Rendered {
  const all = postsInCategory(t.id);
  const per = BLOG_PER_PAGE();
  const total = Math.ceil(all.length / per);
  const posts = all.slice((paged - 1) * per, paged * per);
  const base = categoryLink(t);
  const url = paged > 1 ? `${base}page/${paged}/` : base;
  const name = html_entity_decode(t.name);
  const cats = blogCategories(12);
  const recent = publishedPosts().slice(0, 5);
  const pagination = paginate_links_array({ base: pagedUrl(base), total, current: paged, prevText: '&laquo;', nextText: '&raquo;' });

  const main = `<main>
    <div class="km-container">

        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], [name, '']])}
        <h1 class="km-page-title">${esc_html(name)}</h1>
        ${t.description ? `            <p class="km-intro-text">${t.description}</p>
        ` : `            <p class="km-intro-text">Tipy na nákupy, návody jak ušetřit a novinky ze světa slevových kódů a e-shopů.</p>
        `}
        <div class="km-coupons-layout">
            <div class="km-coupons-main">
                ${posts.length ? `                <div class="km-magazine-grid">
                    ${posts.map((p, i) => `                    <a href="${esc_url(get_permalink(p))}" class="km-magazine-card">
                        ${thumbId(p) ? `                            ${the_post_thumbnail(p, 'medium_large', i === 0 ? { class: 'km-magazine-card-img', fetchpriority: 'high' } : { class: 'km-magazine-card-img', loading: 'lazy' })}
                        ` : `                            <div class="km-magazine-card-img"></div>
                        `}                        <div class="km-magazine-card-body">
                            <div class="meta">${dateJnY(p)}</div>
                            <h3>${km_get_the_title(p)}</h3>
                            <p>${esc_html(wp_trim_words(rendered(p.id)?.excerpt ?? '', 18))}</p>
                        </div>
                    </a>
                    `).join('')}                </div>

                ${pagination.length ? `                <div class="km-pagination">
                    ${pagination.join('')}                </div>
                ` : ''}
                ` : `                <div class="km-coupon-list-item km-coupon-empty">
                    <div class="km-coupon-list-content">
                        <h3>Zatím tu nejsou žádné články.</h3>
                        <p>Pracujeme na nich – vraťte se brzy.</p>
                    </div>
                </div>
                `}            </div>

            <aside class="km-sidebar">
                ${cats.length ? `                <div class="km-sidebar-box">
                    <h3>Kategorie</h3>
                    <ul class="km-sidebar-list">
                        ${cats.map((c) => `                        <li>
                            <a href="${esc_url(categoryLink(c))}">
                                ${esc_html(c.name)}                                <span class="count">${c.count}</span>
                            </a>
                        </li>
                        `).join('')}                    </ul>
                </div>
                ` : ''}
                ${recent.length ? `                <div class="km-sidebar-box">
                    <h3>Nejnovější články</h3>
                    <ul class="km-sidebar-list">
                        ${recent.map((r) => `                        <li>
                            <a href="${esc_url(get_permalink(r))}">${km_get_the_title(r)}</a>
                        </li>
                        `).join('')}                    </ul>
                </div>
                ` : ''}            </aside>
        </div>

    </div>
</main>
`;
  const title = `${name} | KupónMat`; // tax_category_title '%term% %sep% %sitename%' (no %page%)
  const desc = categoryDescription(t);
  const ctx: PageCtx = {
    seo: {
      title: esc_html(title), description: desc || undefined, canonical: url, ogType: 'article',
      prev: paged > 1 ? pagedUrl(base)(paged - 1) : undefined, next: paged < total ? pagedUrl(base)(paged + 1) : undefined,
      twitter: [['twitter:label1', 'Příspěvky'], ['twitter:data1', String(t.count)]],
      jsonld: collectionPageGraph(url, title),
    },
    bodyClass: `archive${paged > 1 ? ' paged' : ''} category category-${t.slug} category-${t.id}${paged > 1 ? ` paged-${paged} category-paged-${paged}` : ''} ${THEME_CLASSES}`,
    pageMeta: { type: 'blog', slug: '' }, url,
  };
  return { ctx, main };
}
