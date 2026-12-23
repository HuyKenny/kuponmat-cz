/**
 * page-tpl_stores_alt.php — /obchody/ (page 1 of the directory) and /obchody/pismeno/<x>/ (letter pages).
 * Directory index = kuponmat_get_store_directory_index() (functions.php ~342), letter helpers ~406–445,
 * titles/descriptions kuponmat_store_letter_meta() + filters ~3227/3286.
 * Query-string facets (?kategorie=, ?strana=, ?pismeno=) are not built statically (robots.txt disallows them).
 */
import { db, type Post } from '../wp/db';
import { get_term } from '../wp/wp';
import type { PageCtx } from '../wp/chrome';
import { SITE, esc_html, esc_url, get_permalink, get_term_meta, mb_substr, phpDate, time, get_page_by_path } from '../wp/wp';
import { kuponmat_v2_breadcrumbs, kuponmat_cs_plural } from '../wp/theme';
import { jsonUnescaped, collate, hub_store_display_name, kuponmat_crawl_push_html, kuponmat_get_store_logo_fast, kuponmat_seo_trim_desc } from './hub-common';
import { pageCtx } from './hub-page';

export interface DirRow { term_id: number; name: string; slug: string; count: number; letter: string; image_id: number; bucket: string }
let _index: DirRow[] | null = null;
/** kuponmat_get_store_directory_index(): all stores (hide_empty false) ordered by raw name (MySQL collation). */
export function kuponmat_get_store_directory_index(): DirRow[] {
  if (_index) return _index;
  const stores = db().terms.filter((t) => t.tax === 'coupon-store').sort((a, b) => collate(a.name, b.name) || a.id - b.id);
  _index = stores.map((s) => {
    const disp = hub_store_display_name(s);
    let letter = mb_substr(disp !== '' ? disp : s.name, 0, 1).toLocaleUpperCase('cs');
    if (/^[0-9]$/.test(letter)) letter = '#';
    const bucket = String(get_term_meta(s.id, 'km_store_bucket') || '');
    return { term_id: s.id, name: disp !== '' ? disp : s.name, slug: s.slug, count: s.count, letter, image_id: Number(get_term_meta(s.id, 'store_image') || 0) || 0, bucket: bucket !== '' ? bucket : 'eshop' };
  });
  return _index;
}
export function kuponmat_store_bucket_labels(): Record<string, string> {
  return { moda: 'Móda', kosmetika: 'Kosmetika a zdraví', elektronika: 'Elektronika', sport: 'Sport', dum: 'Dům a zahrada', deti: 'Děti', potraviny: 'Potraviny',
    knihy: 'Knihy a hobby', zvire: 'Zvířata', finance: 'Finance', travel: 'Cestování', software: 'Software', eshop: 'Ostatní' };
}
export const kuponmat_store_letter_slug = (l: string) => (l === '#' ? '0-9' : l.toLocaleLowerCase('cs'));
export function kuponmat_store_available_letters(): string[] {
  const out: string[] = [];
  for (const r of kuponmat_get_store_directory_index()) { const l = r.letter || '#'; if (!out.includes(l)) out.push(l); }
  return out;
}
export const kuponmat_store_letter_url = (l: string) => `${SITE}/obchody/pismeno/${encodeURIComponent(kuponmat_store_letter_slug(l))}/`;
const letterLabel = (l: string) => (l === '#' ? '0–9' : l);

/** Static paths of the letter pages (URL slug as WP links them, decoded). */
export function storeLetterSlugs(): { slug: string; letter: string }[] {
  return kuponmat_store_available_letters().map((l) => ({ slug: kuponmat_store_letter_slug(l), letter: l }));
}

export function renderStoresAlt(p: Post, activeLetter = ''): { ctx: PageCtx; main: string } {
  const perPageBase = 96;
  let all = kuponmat_get_store_directory_index();
  const labels = kuponmat_store_bucket_labels();
  const avail: Record<string, number> = {};
  for (const r of all) avail[r.bucket || 'eshop'] = (avail[r.bucket || 'eshop'] || 0) + 1;
  const base = get_permalink(p);
  const filterBase = base;
  const letters: string[] = [];
  for (const r of all) { const l = r.letter || '#'; if (!letters.includes(l)) letters.push(l); }
  if (activeLetter !== '' && !letters.includes(activeLetter)) activeLetter = '';
  if (activeLetter !== '') all = all.filter((r) => (r.letter || '#') === activeLetter);
  const perPage = activeLetter !== '' ? 500 : perPageBase;
  const total = all.length;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const current = 1;
  const offset = 0;
  const pageStores = all.slice(offset, offset + perPage);
  const first = total > 0 ? offset + 1 : 0, last = Math.min(offset + pageStores.length, total);

  const I = '                ';
  let h = `<main>
    <div class="km-container">

        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Obchody', '']])}
        <div class="km-section">
            
            <div class="km-section-header">
                <h1 class="km-page-title">
                    ${activeLetter !== '' ? esc_html(`Obchody na písmeno ${letterLabel(activeLetter)}`) : 'Všechny obchody'}                </h1>
`;
  if (activeLetter !== '') {
    h += `                <p class="km-page-sub">
                    ${esc_html(`${total} ${kuponmat_cs_plural(total, 'obchod', 'obchody', 'obchodů')}, u kterých na KupónMatu sledujeme slevové kódy a akce. Abecední přehled všech obchodů najdete na stránce Všechny obchody.`)}                </p>
`;
  }
  h += `                            </div>

                        <nav class="km-letters km-cats" aria-label="Obchody podle kategorie">
${I}<a href="${esc_url(activeLetter !== '' ? `${base}?pismeno=${activeLetter === '#' ? '0-9' : activeLetter}` : base)}" class="km-letter-active">Vše</a>
`;
  for (const [k, label] of Object.entries(labels)) {
    if (!avail[k]) continue;
    h += `${I}                        <a href="${esc_url(`${base}?kategorie=${k}`)}">${esc_html(label)} <small>(${esc_html(avail[k])})</small></a>\n`;
  }
  h += `                            </nav>
                        <nav class="km-letters" aria-label="Obchody podle abecedy">
${I}<a href="${esc_url(filterBase)}"${activeLetter === '' ? ' class="km-letter-active"' : ''}>Vše</a>
`;
  for (const l of letters) {
    h += `${I}                        <a href="${esc_url(kuponmat_store_letter_url(l))}"${activeLetter === l ? ' class="km-letter-active"' : ''}>${esc_html(letterLabel(l))}</a>\n`;
  }
  h += `                            </nav>

`;
  if (pageStores.length) {
    const grouped = new Map<string, DirRow[]>();
    for (const r of pageStores) { const l = r.letter || '#'; if (!grouped.has(l)) grouped.set(l, []); grouped.get(l)!.push(r); }
    // ksort(): byte order of the letter keys
    const keys = [...grouped.keys()].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    h += `                            <p class="km-stores-summary">
                    Zobrazeno ${first}-${last} z ${total} obchodů${activeLetter !== '' ? ' na písmeno ' + esc_html(letterLabel(activeLetter)) : ''}                </p>

`;
    const md = Number(phpDate('nd', time()));
    if (md >= 801 && md <= 1205) {
      const bf = get_page_by_path('black-friday');
      if (bf) h += `                                <p class="km-stores-bf">
                    Chystáte se na <a href="${esc_url(get_permalink(bf))}">Black Friday</a>? Termíny a přehled obchodů máme na samostatné stránce.
                </p>
`;
    }
    let nLogo = 0;
    for (const k of keys) {
      h += `                            <div class="km-stores-letter">${esc_html(k)}</div>
                <div class="km-stores-grid">
`;
      for (const s of grouped.get(k)!) {
        const img = kuponmat_get_store_logo_fast({ ...get_term(s.term_id)!, name: s.name }, 'couponis-logo', nLogo++ >= 8);
        h += `                                        <a href="${esc_url(`${SITE}/shop/${s.slug}/`)}" class="km-store-card">
                        ${img || `<span class="km-store-initial">${esc_html(mb_substr(s.name, 0, 1))}</span>`}                        <div>
                            <div class="store-name">${esc_html(s.name)}</div>
                            <div class="store-count">
                                ${s.count > 0 ? esc_html(s.count) + ' kupónů' : 'Aktuální nabídky'}                            </div>
                        </div>
                    </a>
`;
      }
      h += `                                    </div>
`;
    }
    if (totalPages > 1) {
      // paginate_links(base: add_query_arg('strana', '%#%', …), type plain)
      const pl: string[] = [];
      let dots = false;
      for (let n = 1; n <= totalPages; n++) {
        if (n === current) { pl.push(`<span aria-current="page" class="page-numbers current">${n}</span>`); dots = true; }
        else if (n <= 1 || (n >= current - 2 && n <= current + 2) || n > totalPages - 1) { pl.push(`<a class="page-numbers" href="${esc_url(`${filterBase}?strana=${n}`)}">${n}</a>`); dots = true; }
        else if (dots) { pl.push('<span class="page-numbers dots">&hellip;</span>'); dots = false; }
      }
      if (current < totalPages) pl.push(`<a class="next page-numbers" href="${esc_url(`${filterBase}?strana=${current + 1}`)}">&raquo;</a>`);
      h += `                                    <nav class="km-pagination km-store-pagination" aria-label="Stránkování obchodů">
                        ${pl.join('\n')}                    </nav>
                            `;
    }
  } else {
    h += '                <p class="km-stores-summary">Žádné obchody nenalezeny.</p>\n';
  }
  h += `        </div>

    </div>
${kuponmat_crawl_push_html(0, 'Nově ověřené obchody')}</main>
`;
  // JSON-LD (body)
  const crumbs: any[] = [
    { '@type': 'ListItem', position: 1, name: 'Domů', item: `${SITE}/` },
    { '@type': 'ListItem', position: 2, name: 'Obchody', item: base },
  ];
  if (activeLetter !== '') crumbs.push({ '@type': 'ListItem', position: 3, name: `Písmeno ${letterLabel(activeLetter)}`, item: kuponmat_store_letter_url(activeLetter) });
  const schema: any[] = [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs }];
  const items = pageStores.filter((r) => r.slug && r.name).map((r, i) => ({ '@type': 'ListItem', position: i + 1, name: r.name, url: `${SITE}/shop/${r.slug}/` }));
  if (items.length) schema.push({ '@context': 'https://schema.org', '@type': 'ItemList', name: activeLetter !== '' ? `Obchody na písmeno ${letterLabel(activeLetter)}` : 'Všechny obchody', numberOfItems: items.length, itemListElement: items });
  for (const n of schema) h += `<script type="application/ld+json">${jsonUnescaped(n)}</script>\n`;

  // SEO
  let title: string, desc: string, url = base;
  if (activeLetter !== '') {
    const L = letterLabel(activeLetter);
    title = `Obchody na písmeno ${L} — slevové kódy a kupóny | KupónMat`;
    desc = kuponmat_seo_trim_desc(`Abecední přehled obchodů na písmeno ${L} — ${total} ${kuponmat_cs_plural(total, 'obchod', 'obchody', 'obchodů')} se slevovými kódy a akcemi na KupónMatu.`);
    url = kuponmat_store_letter_url(activeLetter);
  } else {
    title = 'Obchody | KupónMat';
    desc = 'Přehled obchodů na KuponMat.cz. Najděte oblíbené e-shopy, aktuální slevové kódy, kupóny a ověřené nabídky na jednom místě.';
  }
  const ctx = pageCtx(p, 'page-tpl_stores_alt', { title, description: desc, url });
  return { ctx, main: h };
}

