/**
 * Flyer templates: single-km_letak.php (/letak/<slug>/), taxonomy-km_letak_obchod.php (/letaky/<chain>/ + /page/N/)
 * and page-tpl_letaky.php (/letaky/ hub, routed through the pages dispatcher).
 */
import type { Post, Term } from '../wp/db';
import type { PageCtx } from '../wp/chrome';
import { SITE, esc_attr, esc_html, esc_url, get_permalink, get_term, get_term_link, get_term_meta, get_the_title, phpDate } from '../wp/wp';
import { kuponmat_cs_plural, kuponmat_v2_breadcrumbs } from '../wp/theme';
import { graph, isoGmt, orgNode, websiteNode } from '../wp/seo';
import { kuponmat_cs_date, kuponmat_store_display_name } from './store-helpers';
import { readingTime, rendered } from './rankmath';
import {
  KM_LETAK_TAX, LETAK_TAX_PER_PAGE, akceHasPage, km_letak_akce_html, km_letak_akce_polozky, km_letak_description_hub, km_letak_description_single,
  km_letak_description_tax, km_letak_dir_url, km_letak_dlazdice, km_letak_dm, km_letak_do, km_letak_faq, km_letak_faq_html, km_letak_obchody,
  km_letak_od, km_letak_pristi_html, km_letak_pro_obchod, km_letak_schema, km_letak_sirka, km_letak_stav, km_letak_stranky, km_letak_title_hub,
  km_letak_title_single, km_letak_title_tax, km_letak_vyska, letakObchod, letakyPublished, km_letak_obchod_vypnuty,
} from './letak-helpers';
import { authorPerson, collectionPageGraph, ROBOTS_NOINDEX } from './blog-helpers';
import { kuponmat_hreflang } from './hub-common';

type Rendered = { ctx: PageCtx; main: string };
const THEME_CLASSES = 'wp-theme-couponis wp-child-theme-couponis-child';

/** Season link to the Christmas opening hours (1. 12.–2. 1.), wp_date('nd'). */
function xmasLink(): string {
  const md = Number(phpDate('nd'));
  if (!(md >= 1201 || md <= 102)) return '';
  return `                <p class="km-letak-krizodkaz">
                    Kdy má otevřeno o svátcích?
                    <a href="${esc_url(`${SITE}/oteviraci-doba-obchodu-vanoce-silvestr/`)}">Otevírací doba o Vánocích a na Silvestra &rsaquo;</a>
                </p>
            `;
}

/** Shop page of the chain (term meta km_lo_shop_term → coupon-store) as [url, display name]. */
function shopLink(obchod: Term): [string, string] | null {
  const id = Math.trunc(Number(get_term_meta(obchod.id, 'km_lo_shop_term')) || 0);
  if (!id) return null;
  const t = get_term(id);
  if (!t || t.tax !== 'coupon-store') return null;
  return [get_term_link(t), kuponmat_store_display_name(t) || t.name];
}

/* ------------------------------------------------------------------ /letak/<slug>/ */
/** Published flyers that render (flyers of a switched-off chain are 404 on WP). */
export function routableLetaky(): Post[] {
  return letakyPublished().filter((p) => !(letakObchod(p.id) && km_letak_obchod_vypnuty(letakObchod(p.id)!.id)));
}

export function renderLetak(p: Post): Rendered {
  const id = p.id;
  const od = km_letak_od(id), d = km_letak_do(id);
  const stranky = km_letak_stranky(id);
  const dir = km_letak_dir_url(id);
  const sirka = km_letak_sirka(id), vyska = km_letak_vyska(id);
  const stav = km_letak_stav(id);
  const aktualni = stav !== 'prosly';
  const obchod = letakObchod(id);
  const title = get_the_title(p);
  const url = get_permalink(p);

  const crumbs: [string, string][] = [['Domů', `${SITE}/`], ['Letáky', `${SITE}/letaky/`]];
  if (obchod) crumbs.push([obchod.name, get_term_link(obchod)]);
  crumbs.push([title, '']);

  let meta = '';
  if (stav === 'budouci') meta = `                    <span class="km-letak-budouci">Platí od ${esc_html(km_letak_dm(od))} do ${esc_html(km_letak_dm(d))}</span>\n`;
  else if (aktualni) meta = `                    <span class="km-letak-plati">Platí do ${esc_html(km_letak_dm(d))}</span>\n`;
  else meta = `                    <span class="km-letak-vyprsel">Platnost skončila ${esc_html(km_letak_dm(d))}</span>\n`;
  const n = stranky.length;

  let fakta = '';
  if (obchod && od && d) {
    const dnu = Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(od + 'T00:00:00Z')) / 86400000) + 1;
    const shop = shopLink(obchod);
    const prev = km_letak_pro_obchod(obchod.id, 'starsi', 1);
    fakta = `        <p class="km-letak-fakta">
            Leták ${esc_html(obchod.name)} platí od ${esc_html(km_letak_dm(od))} do ${esc_html(km_letak_dm(d))}            (${dnu} ${esc_html(kuponmat_cs_plural(dnu, 'den', 'dny', 'dní'))})${n ? `
            a má ${n} ${esc_html(kuponmat_cs_plural(n, 'stranu', 'strany', 'stran'))}` : ''}.
            ${shop ? `                Slevové kódy najdete na stránce <a href="${esc_url(shop[0])}">kupónů ${esc_html(shop[1])}</a>.
            ` : ''}${prev.length && prev[0].id !== id ? `                Předchozí leták: <a href="${esc_url(get_permalink(prev[0]))}">${esc_html(get_the_title(prev[0]))}</a>.
            ` : ''}        </p>
        `;
  }

  let pages = '';
  if (dir && stranky.length) {
    pages = `        <div class="km-letak-stranky" data-km-lb>
            ${stranky.map((soubor, i) => {
              const plna = `${dir}/${soubor}`, nahled = `${dir}/nahled/${soubor}`, cislo = i + 1;
              return `                <a class="km-letak-strana" href="${esc_url(plna)}"
                   id="strana-${cislo}" target="_blank" rel="noopener" data-km-lb-src="${esc_url(plna)}">
                    <img src="${esc_url(nahled)}"
                         width="${sirka}" height="${vyska}"
                         alt="${esc_attr(title + ' — strana ' + cislo)}"
                         ${i === 0 ? 'fetchpriority="high" decoding="async"' : 'loading="lazy" decoding="async"'}>
                    <span class="km-letak-cislo">${cislo}</span>
                </a>
            `;
            }).join('')}        </div>
        `;
  } else {
    pages = '            <p class="km-letak-prazdny">Stránky tohoto letáku nejsou momentálně k dispozici.</p>\n        ';
  }

  const ak = km_letak_akce_polozky([url], '', 80);
  const akce = km_letak_akce_html(ak, `Co je v letáku: ${ak.length} akčních produktů`,
    'Přehled akcí z tohoto letáku seřazený podle výše slevy. Klikem na produkt porovnáte cenu s ostatními obchody.');

  let dalsiHtml = '';
  if (obchod) {
    const dalsi = km_letak_pro_obchod(obchod.id, 'aktualni', 6).filter((x) => x.id !== id);
    if (dalsi.length) {
      dalsiHtml = `            <section class="km-section">
                <div class="km-section-header"><h2>Další aktuální letáky ${esc_html(obchod.name)}</h2></div>
                <div class="km-letak-mrizka">
                    ${dalsi.map((x) => `                        ${km_letak_dlazdice(x)}`).join('')}                </div>
            </section>
            `;
    }
  }

  const main = `<main>
    <div class="km-container">

        ${kuponmat_v2_breadcrumbs(crumbs)}
        <div class="km-letak-header">
            <h1>${esc_html(title)}${od && d ? ', ' + esc_html(km_letak_dm(od) + ' – ' + km_letak_dm(d)) : ''}</h1>

            <div class="km-letak-meta">
${meta}                <span class="km-letak-stran">${esc_html(n + ' ' + kuponmat_cs_plural(n, 'strana', 'strany', 'stran'))}</span>
                ${obchod ? `                    <a class="km-letak-obchod" href="${esc_url(get_term_link(obchod))}">
                        Všechny letáky ${esc_html(obchod.name)} &rsaquo;
                    </a>
                ` : ''}            </div>

            ${!aktualni ? `                <p class="km-letak-upozorneni">
                    Tenhle leták už neplatí — ceny v něm jsou jen pro představu.
                    ${obchod ? `                        <a href="${esc_url(get_term_link(obchod))}">Zobrazit aktuální leták ${esc_html(obchod.name)}</a>.
                    ` : ''}                </p>
            ` : ''}        </div>

        ${fakta}
${pages}
        ${akce}

        ${dalsiHtml}
    </div>
</main>
`;

  // Rank Math: title/description from km_letak_title / km_letak_description, expired = noindex (km_letak_robots),
  // the graph holds only the SaleEvent node (km_letak_schema).
  const noindex = stav === 'prosly';
  const schema = km_letak_schema(p);
  const seoTitle = km_letak_title_single(p);
  const ctx: PageCtx = {
    seo: {
      title: esc_html(seoTitle), description: km_letak_description_single(p), robots: noindex ? ROBOTS_NOINDEX : undefined,
      canonical: noindex ? null : url, ogUrl: url, ogType: 'article', jsonld: schema ? graph([schema]) : undefined,
    },
    bodyClass: `wp-singular km_letak-template-default single single-km_letak postid-${id} ${THEME_CLASSES}`,
    pageMeta: { type: 'flyer', slug: '' }, url,
  };
  return { ctx, main };
}

/* ------------------------------------------------------------------ /letaky/<chain>/ */
/** Chains with their archive pagination (WP main query, posts_per_page = 9; the template ignores the page number). */
export function routableLetakyObchody(): { term: Term; paged: number }[] {
  const out: { term: Term; paged: number }[] = [];
  for (const t of km_letak_obchody()) {
    const pages = Math.max(1, Math.ceil(t.count / LETAK_TAX_PER_PAGE));
    for (let n = 1; n <= pages; n++) out.push({ term: t, paged: n });
  }
  return out;
}

export function renderLetakyObchod(obchod: Term, paged = 1): Rendered {
  const aktualni = km_letak_pro_obchod(obchod.id, 'aktualni', 20);
  const starsi = km_letak_pro_obchod(obchod.id, 'starsi', 24);
  const web = String(get_term_meta(obchod.id, 'km_lo_web') ?? '');
  const shop = shopLink(obchod);
  const n = aktualni.length;
  const base = get_term_link(obchod);
  const url = paged > 1 ? `${base}page/${paged}/` : base;
  const desc = obchod.description;

  const ostatni = km_letak_obchody().filter((t) => t.id !== obchod.id);
  const ak = km_letak_akce_polozky(aktualni.map((p) => get_permalink(p)), obchod.slug, 30);

  const main = `<main>
    <div class="km-container">

        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Letáky', `${SITE}/letaky/`], [obchod.name, '']])}
        <div class="km-letak-obchod-header">
            <h1>${esc_html(obchod.name + (aktualni.length ? ' leták na tento týden' : ' leták'))}</h1>
            <div class="km-store-meta">
                                <span class="store-count">${esc_html(n + ' ' + kuponmat_cs_plural(n, 'aktuální leták', 'aktuální letáky', 'aktuálních letáků'))}</span>
                <span class="km-store-updated">Aktualizováno ${esc_html(kuponmat_cs_date())}</span>
            </div>
            ${desc ? `                <p class="km-store-intro">${esc_html(desc)}</p>
            ` : ''}${shop ? `                <p class="km-letak-krizodkaz">
                    Hledáte i slevové kódy?
                    <a href="${esc_url(shop[0])}">Kupóny ${esc_html(shop[1])} &rsaquo;</a>
                </p>
            ` : ''}${xmasLink()}${akceHasPage(`obchod/${obchod.slug}`) ? `                <p class="km-letak-krizodkaz">
                    Chcete to bez listování?
                    <a href="${esc_url(`${SITE}/akce/obchod/${obchod.slug}/`)}">Všechny akce ${esc_html(obchod.name)} po produktech &rsaquo;</a>
                </p>
            ` : ''}        </div>

        <section class="km-section">
            <div class="km-section-header"><h2>Aktuální letáky ${esc_html(obchod.name)}</h2></div>
            ${aktualni.length ? `                <div class="km-letak-mrizka">
                    ${aktualni.map((p, i) => km_letak_dlazdice(p, i < 2)).join('')}                </div>
            ` : `                <p class="km-letak-prazdny">
                    Právě teď nemáme od ${esc_html(obchod.name)} žádný platný leták.
                    Jakmile vyjde nový, objeví se tady.
                </p>
            `}        </section>

        ${km_letak_pristi_html(obchod, aktualni, starsi)}

        ${starsi.length ? `        <section class="km-section">
            <div class="km-section-header"><h2>Starší letáky ${esc_html(obchod.name)}</h2></div>
            <p class="km-letak-archiv-popis">
                Archiv už neplatných letáků — ceny v nich jsou jen pro představu.
            </p>
            <div class="km-letak-mrizka km-letak-mrizka--archiv">
                ${starsi.map((p) => km_letak_dlazdice(p)).join('')}            </div>
        </section>
        ` : ''}
        ${km_letak_akce_html(ak, `Nejvýhodnější akce v letáku ${obchod.name} tento týden`,
    `Výběr z aktuálního letáku ${obchod.name} seřazený podle výše slevy — co se tento týden vyplatí nejvíc.`)}
        ${km_letak_faq_html(km_letak_faq(obchod, aktualni, starsi, web))}

        ${ostatni.length ? `        <section class="km-section">
            <div class="km-section-header">
                <h2>Letáky dalších obchodů</h2>
                <a href="${esc_url(`${SITE}/letaky/`)}">Všechny letáky &rsaquo;</a>
            </div>
            <div class="km-store-chips">
                ${ostatni.map((t) => `                    <a href="${esc_url(get_term_link(t))}" class="km-cat-store-chip">${esc_html(t.name)}</a>
                `).join('')}            </div>
        </section>
        ` : ''}
    </div>
</main>
`;
  const pages = Math.max(1, Math.ceil(obchod.count / LETAK_TAX_PER_PAGE));
  // page ≥ 2 of the chain archive: own title/description (they were copies of page 1, 24. 12. 2026 audit)
  const strana = paged > 1 ? ` – strana ${paged}` : '';
  const title = paged > 1 ? km_letak_title_tax(obchod).replace(/ \| KupónMat$/, '') + strana : km_letak_title_tax(obchod);
  const ctx: PageCtx = {
    seo: {
      title: esc_html(title), description: paged > 1 ? `Archiv letáků ${obchod.name}${strana}: starší akční letáky online, bez stahování.` : km_letak_description_tax(obchod), canonical: url, ogType: 'article',
      prev: paged > 1 ? (paged === 2 ? base : `${base}page/${paged - 1}/`) : undefined,
      next: paged < pages ? `${base}page/${paged + 1}/` : undefined,
      jsonld: collectionPageGraph(url, title), hreflang: kuponmat_hreflang(new URL(url).pathname),
    },
    bodyClass: `archive${paged > 1 ? ' paged' : ''} tax-${KM_LETAK_TAX} term-${obchod.slug} term-${obchod.id}${paged > 1 ? ` paged-${paged}` : ''} ${THEME_CLASSES}`,
    pageMeta: { type: 'other', slug: '' }, url,
  };
  return { ctx, main };
}

/* ------------------------------------------------------------------ /letaky/ (page-tpl_letaky.php) */
export function renderLetakyHub(page: Post): Rendered {
  const obchody = km_letak_obchody();
  const dnes = String(phpDate('Y-m-d'));
  const posledni = letakyPublished().filter((p) => km_letak_od(p.id) !== '' && km_letak_do(p.id) !== '' && km_letak_do(p.id) >= dnes)
    .sort((a, b) => (km_letak_od(a.id) !== km_letak_od(b.id) ? (km_letak_od(a.id) < km_letak_od(b.id) ? 1 : -1) : a.id - b.id))
    .slice(0, 12);
  // Akce chips: children of the WP page "akce" — a draft since /akce/ went static (18. 11. 2026), children drafts
  // too, so get_pages() (published only) returns nothing and the section is not printed.
  const main = `<main>
    <div class="km-container">

        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Letáky', '']])}
        <div class="km-letak-hub-header">
            <h1>Akční letáky obchodů</h1>
            <p class="km-store-intro">
                Aktuální letáky českých řetězců na jednom místě — prohlédněte si je online,
                bez stahování. U každého obchodu najdete i archiv starších letáků.
            </p>
            ${xmasLink()}        </div>

        ${posledni.length ? `        <section class="km-section">
            <div class="km-section-header"><h2>Nejnovější letáky</h2></div>
            <div class="km-letak-mrizka">
                ${posledni.map((p, i) => km_letak_dlazdice(p, i < 2)).join('')}            </div>
        </section>
        ` : ''}
        <section class="km-section">
            <div class="km-section-header"><h2>Obchody s letáky</h2></div>
            ${obchody.length ? `                <div class="km-letak-obchody">
                    ${obchody.map((t) => {
                      const a = km_letak_pro_obchod(t.id, 'aktualni', 1);
                      return `                        <a class="km-letak-obchod-dlazdice" href="${esc_url(get_term_link(t))}">
                            <span class="km-letak-obchod-nazev">${esc_html(t.name)}</span>
                            <span class="km-letak-obchod-pocet">${a.length ? 'aktuální leták do ' + esc_html(km_letak_dm(km_letak_do(a[0].id))) : 'archiv letáků'}</span>
                        </a>
                    `;
                    }).join('')}                </div>
            ` : `                <p class="km-letak-prazdny">Letáky se právě připravují.</p>
            `}        </section>


    </div>
</main>
`;
  const url = get_permalink(page);
  const title = km_letak_title_hub();
  const desc = km_letak_description_hub();
  const pub = isoGmt(page.date_gmt), mod = isoGmt(page.modified_gmt);
  const author = authorPerson(page.author ?? 0);
  const ld = graph([
    orgNode(), websiteNode(),
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: title, datePublished: pub, dateModified: mod, isPartOf: { '@id': `${SITE}/#website` }, inLanguage: 'cs' },
    author.node,
    { '@type': 'Article', headline: title, datePublished: pub, dateModified: mod, author: { '@id': author.node['@id'], name: author.name }, publisher: { '@id': `${SITE}/#organization` },
      description: desc, name: title, '@id': `${url}#richSnippet`, isPartOf: { '@id': `${url}#webpage` }, inLanguage: 'cs', mainEntityOfPage: { '@id': `${url}#webpage` } },
  ]);
  const ctx: PageCtx = {
    seo: {
      title: esc_html(title), description: desc, canonical: url, ogType: 'article', jsonld: ld,
      ogUpdated: mod !== pub ? mod : undefined,
      ogAfter: mod !== pub ? [['article:published_time', pub], ['article:modified_time', mod]] : [['article:published_time', pub]],
      twitter: readingTime(rendered(page.id)?.html ?? ''),
    },
    bodyClass: `wp-singular page-template page-template-page-tpl_letaky page-template-page-tpl_letaky-php page page-id-${page.id} ${THEME_CLASSES}`,
    pageMeta: { type: 'flyer', slug: '' }, url,
  };
  return { ctx, main };
}
