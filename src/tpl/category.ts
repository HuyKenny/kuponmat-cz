/**
 * taxonomy-coupon-category.php — /kupony/<slug>/ and /kupony/<slug>/page/N/.
 * Helpers ported from functions.php: kuponmat_category_top_stores (~3656), kuponmat_seo_category_title (~3469),
 * kuponmat_seo_filter_description (~3123), kuponmat_category_stats/rich_content/faq (~4808–5026),
 * includes/kasina.php (km_kasina_cat_content/faq), redesign.php (recently expired section, newest stores).
 */
import { db, type Post, type Term } from '../wp/db';
import type { PageCtx, Seo } from '../wp/chrome';
import { ROBOTS_INDEX } from '../wp/chrome';
import {
  SITE, esc_html, esc_url, get_option, get_permalink, get_post, get_term, get_term_by, get_term_link, get_term_meta, mb_strlen, wp_strip_all_tags, current_time,
} from '../wp/wp';
import { kuponmat_cs_plural, kuponmat_v2_breadcrumbs } from '../wp/theme';
import { COUPONS_PER_PAGE, mainTaxQuery, paginate } from '../wp/coupons';
import { graph, websiteNode } from '../wp/seo';
import { renderCouponListItem, setLoopContext } from './coupon-item';
import {
  km_fin_warn_html, km_kasina_warn_html, kuponmat_clean_coupon_title, kuponmat_coupon_is_expired, kuponmat_cs_month_low, kuponmat_cs_month_nom,
  kuponmat_discount_is_conditional, kuponmat_store_brand_alias, kuponmat_store_display_name, kuponmat_store_mod_phrase, km_get_the_title, post_terms,
  km_seo_test, kuponmat_store_query_name,
} from './store-helpers';
import {
  categoryCouponsByDate, couponsByDate, jsonUnescaped, kuponmat_hreflang, kuponmat_priority_store_ids, kuponmat_seo_trim_desc, kuponmat_v2_newest_stores,
  localYear, pagedUrl, paginate_links_array, recentlyExpiredSection, storeCard, storeName,
} from './hub-common';

const memo = new Map<string, any>();
const cached = <T>(k: string, f: () => T): T => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };

/** kuponmat_category_top_stores() → store terms (display names via get_term). */
export function kuponmat_category_top_stores(catId: number, limit = 24): Term[] {
  return cached(`top:${catId}:${limit}`, () => {
    const counts = new Map<number, number>();
    for (const p of categoryCouponsByDate(catId).slice(0, 600)) {
      for (const t of post_terms(p.id, 'coupon-store')) counts.set(t.id, (counts.get(t.id) || 0) + 1);
    }
    // arsort (stable): count DESC, insertion order on ties
    const keys = [...counts.keys()];
    const order = keys.map((k, i) => [k, counts.get(k)!, i] as const).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map((x) => x[0]);
    let ids = order.slice(0, limit);
    const prio = new Set(kuponmat_priority_store_ids());
    const extra = order.filter((sid) => prio.has(sid) && !ids.includes(sid));
    if (extra.length) ids = ids.concat(extra.slice(0, 12));
    return ids.map((id) => get_term(id)).filter((t): t is Term => !!t);
  });
}

const PCT_RE = /(?<!cashbackem )(?<!cashback )(\d{1,3})\s*%(?!\s*(?:zásil|objedn|zákazn|spokojen|případ|bavln|kakao|alkohol|vln|recykl|přírod|podíl|úspěšn|vlhk|DPH))/gu;
export interface CatStats { count: number; expired: number; codes: number; deals: number; max: number; free_ship: boolean; stores: number }
/** kuponmat_category_stats() */
export function kuponmat_category_stats(catId: number): CatStats {
  return cached(`stats:${catId}`, () => {
    const all = categoryCouponsByDate(catId).slice(0, 400);
    const live = all.filter((p) => !kuponmat_coupon_is_expired(p));
    let codes = 0, deals = 0, max = 0, free = false;
    const stores = new Set<number>();
    for (const p of live) {
      const code = p.meta.coupon_code;
      if (code != null && code !== '' && code !== '0') codes++; else deals++;
      const hay = km_get_the_title(p) + ' ' + wp_strip_all_tags(String(p.content ?? ''));
      if (!kuponmat_discount_is_conditional(hay)) {
        for (const m of hay.matchAll(PCT_RE)) { const v = Number(m[1]); if (v > max && v <= 99) max = v; }
      }
      if (!free && /(doprav\w*|po[šs]tovn\w*)\s+zdarma/iu.test(hay)) free = true;
      for (const t of post_terms(p.id, 'coupon-store')) stores.add(t.id);
    }
    return { count: live.length, expired: all.length - live.length, codes, deals, max, free_ship: free, stores: stores.size };
  });
}

/** km_kasina_kasina_stats(): all published casino bonuses (meta _km_sd_id), raw store names. */
function km_kasina_kasina_stats(): [number, string[]] {
  const ids = couponsByDate().filter((p) => p.meta && '_km_sd_id' in p.meta);
  const names: string[] = [];
  for (const p of ids) for (const t of post_terms(p.id, 'coupon-store')) if (!names.includes(t.name)) names.push(t.name);
  return [ids.length, names];
}

/** kuponmat_category_rich_content() */
export function kuponmat_category_rich_content(cat: Term): string {
  if (cat.slug === 'kasina') {
    const [n, stores] = km_kasina_kasina_stats();
    return '<h2>Bonusy z online kasin na jednom místě</h2>'
      + `<p>V kategorii Kasina sledujeme aktuální bonusy, free spiny a promo akce ${stores.length} online kasin s licencí pro Českou republiku`
      + (stores.length ? ` (${esc_html(stores.join(', '))})` : '') + `. Dnes tu je ${n} ${kuponmat_cs_plural(n, 'platný bonus', 'platné bonusy', 'platných bonusů')}`
      + '; seznam se obnovuje každý den a nabídky, kterým skončila platnost, automaticky mizí.</p>'
      + '<h2>Na co si dát u bonusů pozor</h2>'
      + '<p>Každý bonus má podmínky provozovatele: sázkový obrat (kolikrát je třeba bonus protočit), maximální výhru nebo výběr, platnost a okruh hráčů, pro které je určen (často jen noví hráči po ověření účtu). Před aktivací si je vždy přečtěte na webu kasina.</p>'
      + '<p>Hrát smíte jen od 18 let. Hazardní hra může způsobit závislost — nastavte si limity vkladů a hrajte jen za peníze, které si můžete dovolit prohrát. Pomoc nabízí <a href="https://www.hazardni-hrani.cz/" rel="nofollow noopener" target="_blank">hazardni-hrani.cz</a>.</p>';
  }
  const name = esc_html(cat.name);
  const lname = esc_html(cat.name.toLocaleLowerCase('cs'));
  const st = kuponmat_category_stats(cat.id);
  const { count, codes, deals, max } = st;
  const shops = st.stores;
  const month = kuponmat_cs_month_low();
  const year = localYear();
  const v = cat.id % 4;
  const topNames = kuponmat_category_top_stores(cat.id, 6).map((t) => esc_html(storeName(t)));
  let h = '';
  const lead = [
    `Kategorie ${name} shrnuje slevové kódy a akce, které pro tenhle typ nákupu právě evidujeme.`,
    `Chystáte nákup v kategorii ${lname}? Aktuální kupóny a akce držíme přehledně na jednom místě.`,
    `Přehled slevových kódů a akcí v kategorii ${lname} — nabídky průběžně ověřujeme a neplatné odebíráme.`,
    `Hledáte slevu v kategorii ${name}? Tady najdete kupóny a akce z e-shopů, které tenhle sortiment nabízejí.`,
  ];
  h += '<p>' + lead[v];
  if (count > 0 && shops > 0) h += ` Aktuálně je tu ${count} ${kuponmat_cs_plural(count, 'nabídka', 'nabídky', 'nabídek')} od ${shops} ${kuponmat_cs_plural(shops, 'obchodu', 'obchodů', 'obchodů')}.`;
  h += ` Naposledy aktualizováno ${month} ${year}.</p>`;
  h += `<h2>Jak vybrat nabídku v kategorii ${name}</h2>`;
  h += '<p>Nabídky výše jsou seřazené tak, aby byly nahoře ty nejzajímavější. ';
  if (codes > 0 && deals > 0) h += `Část z nich (${codes}) má slevový kód, který zkopírujete a vložíte v košíku, u zbylých ${deals} se sleva aktivuje samotným proklikem do e-shopu. `;
  else if (codes > 0) h += 'Nabídky v této kategorii mají slevový kód — zkopírujte ho a vložte v košíku před dokončením objednávky. ';
  else h += 'Nabídky v této kategorii jsou akce a výprodeje bez nutnosti kódu — sleva se načte po prokliku do e-shopu. ';
  h += 'U dražšího nákupu bývá výhodnější procentuální sleva, u levnějšího naopak sleva v korunách nebo doprava zdarma. ';
  h += 'Platnost i podmínky si vždy zkontrolujte přímo v košíku obchodu, než objednávku odešlete.</p>';
  if (topNames.length) {
    h += '<h2>Které obchody tu najdete</h2>';
    h += `<p>V kategorii ${lname} máme nejvíc nabídek od těchto obchodů: `;
    h += esc_html(topNames.slice(0, 6).join(', ')) + '. ';
    h += 'U každého z nich vedeme samostatnou stránku s kompletním přehledem kupónů, informacemi o dopravě a vrácení zboží a odpověďmi na časté dotazy. ';
    h += 'Kompletní seznam obchodů v kategorii najdete v odkazech nad výpisem nabídek.</p>';
  }
  h += `<h2>Kdy se v kategorii ${lname} nejvíc ušetří</h2>`;
  h += '<p>Největší slevy se objevují v sezónních vlnách — na konci sezóny při výprodejích skladu, ';
  h += 'během Black Friday a Cyber Monday na konci listopadu a pak v povánočních výprodejích v lednu. ';
  h += 'Mimo tyto termíny se vyplatí sledovat akce jednotlivých obchodů: řada e-shopů dává slevu za registraci ';
  h += 'k newsletteru nebo za první objednávku. ';
  if (max > 0) h += `Nejvyšší sleva, kterou v této kategorii právě evidujeme, je ${max} %. `;
  h += 'Tuhle stránku průběžně aktualizujeme, takže se sem vyplatí vracet.</p>';
  h += '<h2>Jak nabídky ověřujeme</h2>';
  h += '<p>Kupóny do této kategorie přebíráme z affiliate programů jednotlivých e-shopů a z jejich veřejně vyhlášených akcí. ';
  h += 'Nabídky, kterým skončila platnost, odebíráme, a u zbytku hlídáme, aby odkaz vedl na správnou stránku obchodu. ';
  h += 'Nevymýšlíme si slevy ani kódy — pokud u nabídky není uvedené procento, znamená to, že ho obchod sám neuvádí ';
  h += 'a konkrétní výše se liší podle produktu. Finální cenu vždy uvidíte až v košíku daného e-shopu.</p>';
  return h;
}

/** kuponmat_category_faq() */
export function kuponmat_category_faq(cat: Term): { q: string; a: string }[] {
  if (cat.slug === 'kasina') {
    const [n, stores] = km_kasina_kasina_stats();
    return [
      { q: 'Kolik bonusů z kasin tu je?', a: `Aktuálně evidujeme ${n} ${kuponmat_cs_plural(n, 'platný bonus', 'platné bonusy', 'platných bonusů')} od ${stores.length} kasin. Seznam se obnovuje denně.` },
      { q: 'Potřebuji k bonusu kód?', a: 'Většina bonusů se aktivuje po prokliku a registraci nebo vkladu u provozovatele; pokud je potřeba kód, uvádíme ho přímo u nabídky.' },
      { q: 'Od kolika let lze hrát?', a: 'Hrát smíte jen od 18 let. Hazardní hra může způsobit závislost, hrajte zodpovědně; pomoc nabízí hazardni-hrani.cz.' },
    ];
  }
  const name = cat.name, lname = name.toLocaleLowerCase('cs');
  const st = kuponmat_category_stats(cat.id);
  const month = kuponmat_cs_month_low(), year = localYear();
  const faq: { q: string; a: string }[] = [];
  let a1 = `K ${month} ${year} evidujeme ${st.count} ${kuponmat_cs_plural(st.count, 'nabídku', 'nabídky', 'nabídek')}`;
  if (st.stores > 0) a1 += ` od ${st.stores} ${kuponmat_cs_plural(st.stores, 'obchodu', 'obchodů', 'obchodů')}`;
  a1 += '. Seznam průběžně aktualizujeme a nabídky s prošlou platností odebíráme.';
  faq.push({ q: `Kolik slevových kódů je v kategorii ${lname}?`, a: a1 });
  if (st.codes > 0) {
    faq.push({ q: 'Jak uplatním slevový kód z této kategorie?', a: 'Otevřete nabídku, zkopírujte zobrazený kód a vložte ho v košíku e-shopu do pole pro slevový kód nebo kupón — obvykle v posledním kroku před dokončením objednávky. Sleva se musí projevit v souhrnu ceny; pokud se nenačte, zkontrolujte minimální hodnotu objednávky a platnost kódu.' });
  } else {
    faq.push({ q: 'Potřebuju k těmto nabídkám slevový kód?', a: 'Ne. Nabídky v této kategorii jsou akce a výprodeje, u kterých se zvýhodnění aktivuje samotným proklikem do e-shopu — žádný kód zadávat nemusíte. Konkrétní ceny uvidíte přímo u produktů v obchodě.' });
  }
  faq.push({ q: `Jak často se nabídky v kategorii ${lname} aktualizují?`, a: 'Nabídky načítáme z affiliate programů e-shopů průběžně, několikrát týdně. Kupóny s prošlou platností ze stránky mizí. I tak doporučujeme platnost ověřit v košíku obchodu — podmínky se občas mění dřív, než se změna promítne do feedu.' });
  let a4 = 'Největší slevy bývají v sezónních výprodejích, o Black Friday a Cyber Monday na konci listopadu a v povánočních výprodejích v lednu.';
  if (st.max > 0) a4 += ` Nejvyšší sleva, kterou v této kategorii aktuálně evidujeme, je ${st.max} %.`;
  faq.push({ q: `Kdy jsou v kategorii ${name} slevy nejvyšší?`, a: a4 });
  return faq;
}

/** kuponmat_seo_category_title() */
export function kuponmat_seo_category_title(cat: Term): string {
  const fresh = ` (${kuponmat_cs_month_nom()} ${localYear()})`, tail = ' | KupónMat';
  const name = cat.name;
  const core = String(get_term_meta(cat.id, '_km_seo_title') || '').trim();
  if (core !== '') {
    for (const cv of [core + fresh + tail, core + fresh, core]) if (mb_strlen(cv) <= 60) return cv;
    return core;
  }
  const n = kuponmat_category_top_stores(cat.id, 300).length;
  const variants: string[] = [];
  if (n >= 5) variants.push(`${name}: slevové kódy z ${n} obchodů${fresh}${tail}`, `${name}: slevové kódy z ${n} obchodů${fresh}`);
  variants.push(`${name}: slevové kódy a kupóny${fresh}${tail}`, `${name}: slevové kódy${fresh}${tail}`, `${name}: slevy a kupóny${fresh}${tail}`,
    `${name}: slevy${fresh}${tail}`, `${name}: slevové kódy${fresh}`, `${name}: slevy${fresh}`, `${name}: slevy`);
  for (const v of variants) if (mb_strlen(v) <= 60) return v;
  return variants[variants.length - 1];
}
/** Rank Math %term_description% + kuponmat_seo_filter_description() for categories. */
export function kuponmat_category_description(cat: Term): string {
  const d = wp_strip_all_tags(cat.description ?? '').replace(/\s+/gu, ' ').trim();
  if (mb_strlen(d) > 160 || d === '') {
    const c = cat.count;
    let out = `${cat.name}: slevové kódy a kupóny ${kuponmat_cs_month_low()} ${localYear()}.`.trim();
    out += c > 0 ? ` ${c} ${kuponmat_cs_plural(c, 'ověřená nabídka', 'ověřené nabídky', 'ověřených nabídek')} na KuponMat.cz.` : ' Aktuální ověřené nabídky na KuponMat.cz.';
    out += ' Porovnejte akce a vyberte obchod pro svůj nákup.';
    return kuponmat_seo_trim_desc(out);
  }
  return d;
}

export const categoryTerms = () => db().terms.filter((t) => t.tax === 'coupon-category');
/** Number of pages of the main query (WP max_num_pages, at least 1). */
export function categoryPageCount(cat: Term): number {
  return cached(`pages:${cat.id}`, () => Math.max(1, cached(`main:${cat.id}`, () => paginate(mainTaxQuery(cat), COUPONS_PER_PAGE)).filter((x) => x.length).length));
}

export function renderCategory(cat: Term, page = 1): { ctx: PageCtx; main: string; after: string } {
  const base = get_term_link(cat);
  const pages = cached(`main:${cat.id}`, () => paginate(mainTaxQuery(cat), COUPONS_PER_PAGE));
  const total = pages.length && pages[0].length ? pages.length : 0;
  const posts = pages[page - 1] ?? [];
  const reqUri = page > 1 ? `/kupony/${cat.slug}/page/${page}/` : `/kupony/${cat.slug}/`;
  setLoopContext({ isStoreTax: false, requestUri: reqUri });
  const hub = get_permalink(get_post(12)!);
  const pagination = paginate_links_array({ base: pagedUrl(base), total, current: page, prevNext: false, endSize: 2, midSize: 2 }).join('\n');

  let h = `<main>
    <div class="km-container">

        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Kupóny', hub], [cat.name, '']])}
        <div class="km-store-header">
            <div class="km-store-header-info">
                <h1>${esc_html(cat.name)}</h1>
                <div class="km-store-meta"><span class="store-count">${esc_html(cat.count)} kupónů v kategorii</span></div>
`;
  if (cat.description) h += `                                    <p class="km-store-header-desc">${esc_html(cat.description)}</p>\n`;
  h += '                ' + (cat.slug === 'kasina' ? km_kasina_warn_html() : cat.slug === 'pujcky-a-finance' ? km_fin_warn_html() : '') + '            </div>\n        </div>\n\n';
  const children = categoryTerms().filter((t) => t.parent === cat.id && t.count > 0);
  if (children.length) {
    h += '        <div class="km-category-grid km-subcats">\n';
    for (const c of children) h += `            <a href="${esc_url(get_term_link(c))}" class="km-category-card">\n                <span class="cat-name">${esc_html(c.name)}</span>\n                <span class="cat-count">${esc_html(c.count)}</span>\n            </a>\n`;
    h += '        </div>\n';
  }
  const top = kuponmat_category_top_stores(cat.id, 24);
  if (top.length) {
    h += `        <div class="km-cat-stores">
            <h2>${cat.slug === 'kasina' ? 'Kasina s aktuálními bonusy' : 'Populární obchody v kategorii ' + esc_html(cat.name)}</h2>
            <div class="km-cat-stores-list">
`;
    for (const s of top) h += `                <a href="${esc_url(get_term_link(s))}" class="km-cat-store-chip">\n                    ${esc_html(storeName(s))}                </a>\n`;
    h += '            </div>\n        </div>\n';
  }
  const boost = get_option<any>('km_cat_boost', null);
  const slugs: string[] = boost && typeof boost === 'object' && boost[cat.id] ? Object.values(boost[cat.id]) as string[] : [];
  const topIds = top.map((t) => t.id);
  const cb: Term[] = [];
  for (const s of slugs) { const t = get_term_by('slug', s, 'coupon-store'); if (t && !topIds.includes(t.id)) cb.push(t); }
  if (cb.length) {
    h += `        <div class="km-cat-stores">
            <h2>Hledané slevové kódy: ${esc_html(cat.name)}</h2>
            <div class="km-cat-stores-list">
`;
    for (const t of cb) {
      const alias = kuponmat_store_brand_alias(t);
      const n = km_seo_test(t) ? kuponmat_store_query_name(t) : alias !== '' ? alias : kuponmat_store_display_name(t);
      h += `                <a href="${esc_url(get_term_link(t))}" class="km-cat-store-chip">${esc_html(kuponmat_store_mod_phrase(n + ' slevový kód', t.id))}</a>\n`;
    }
    h += '            </div>\n        </div>\n';
  }
  const p0raw = get_option<any>('km_p0_links', null);
  const p0all: string[] = p0raw && typeof p0raw === 'object' && p0raw[cat.id] ? (Object.values(p0raw[cat.id]) as string[]) : [];
  if (p0all.length) {
    const shown = new Set([...topIds, ...cb.map((t) => t.id)]);
    const day = Math.floor(Number(current_time('timestamp')) / 86400);
    const n = Math.min(24, p0all.length);
    const start = (day * n) % p0all.length;
    const pick: Term[] = [];
    for (const sl of [...p0all, ...p0all].slice(start, start + n)) {
      const t = get_term_by('slug', sl, 'coupon-store');
      if (t && t.count > 0 && !shown.has(t.id) && !pick.some((x) => x.id === t.id)) pick.push(t);
    }
    if (pick.length) {
      h += `        <div class="km-cat-stores">
            <h2>Další ověřené obchody: ${esc_html(cat.name)}</h2>
            <div class="km-cat-stores-list">
`;
      for (const t of pick) h += `                <a href="${esc_url(get_term_link(t))}" class="km-cat-store-chip">${esc_html(kuponmat_store_mod_phrase((km_seo_test(t) ? kuponmat_store_query_name(t) : kuponmat_store_display_name(t)) + ' slevový kód', t.id))}</a>\n`;
      h += '            </div>\n        </div>\n';
    }
  }
  h += '\n        <div class="km-coupon-list">\n            ';
  if (posts.length) for (const p of posts) h += renderCouponListItem(p);
  else h += '<div class="km-coupon-list-item km-coupon-empty"><div class="km-coupon-list-content"><h3>Žádné kupóny v této kategorii</h3></div></div>';
  h += '        </div>\n\n';
  if (pagination) h += `                    <div class="km-pagination">${pagination}</div>\n        \n`;
  h += recentlyExpiredSection(cat, 'coupon-category', cat.name);
  const rich = kuponmat_category_rich_content(cat);
  if (rich !== '') h += `\n                <div class="km-store-content km-cat-content">\n            ${rich}        </div>\n        `;
  const faq = kuponmat_category_faq(cat);
  if (faq.length) {
    h += '\n                <div class="km-store-faq km-cat-faq">\n            <h2>Časté otázky</h2>\n            <div class="km-faq">\n';
    for (const q of faq) h += `                            <div class="km-faq-item">\n                    <h3>${esc_html(q.q)}</h3>\n                    <p>${esc_html(q.a)}</p>\n                </div>\n`;
    h += '                        </div>\n        </div>\n        \n';
  }
  h += '    </div>\n';
  const newest = page < 2 ? kuponmat_v2_newest_stores(12, cat.id).slice(0, 12) : [];
  if (newest.length) {
    h += `        <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Nově přidané obchody: ${esc_html(cat.name)}</h2>
                <a href="${SITE}/nove-obchody/">Všechny nové obchody &rsaquo;</a>
            </div>
            <div class="km-store-grid">
`;
    for (const s of newest) h += storeCard(s, ['nabídka', 'nabídky', 'nabídek']);
    h += '                            </div>\n        </div>\n    </section>\n';
  }
  h += '</main>\n';

  // JSON-LD after </main>
  const crumbs = [
    { '@type': 'ListItem', position: 1, name: 'Domů', item: `${SITE}/` },
    { '@type': 'ListItem', position: 2, name: 'Kupóny', item: hub },
    { '@type': 'ListItem', position: 3, name: cat.name, item: base },
  ];
  h += `\n<script type="application/ld+json">${jsonUnescaped({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs })}</script>\n`;
  if (faq.length) {
    h += `\n<script type="application/ld+json">${jsonUnescaped({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) })}</script>\n`;
  }
  const items = posts.map((p) => wp_strip_all_tags(kuponmat_clean_coupon_title(km_get_the_title(p)))).filter((t) => t !== '')
    .map((name, i) => ({ '@type': 'ListItem', position: i + 1, name, url: base }));
  if (items.length) {
    h += `\n<script type="application/ld+json">${jsonUnescaped({ '@context': 'https://schema.org', '@type': 'ItemList', name: `Slevové kódy a kupóny: ${cat.name}`, numberOfItems: items.length, itemListElement: items })}</script>\n`;
  }

  // head
  const title = kuponmat_seo_category_title(cat);
  const description = kuponmat_category_description(cat);
  const paged = page > 1;
  const pageUrl = paged ? `${base}page/${page}/` : base;
  const seo: Seo = {
    title, description, robots: paged ? 'follow, noindex' : ROBOTS_INDEX, canonical: paged ? null : base, ogUrl: base, ogType: 'article',
    next: !paged && total > 1 ? `${base}page/2/` : undefined,
    twitter: [['twitter:label1', 'Coupons'], ['twitter:data1', String(cat.count)]],
    jsonld: graph([
      { '@type': 'WholesaleStore', '@id': `${SITE}/#organization`, name: 'KupónMat', url: SITE, openingHours: ['Mo,Tu,We,Th,Fr,Sa,Su 09:00-17:00'] },
      websiteNode(),
      { '@type': 'CollectionPage', '@id': `${base}#webpage`, url: base, name: title, isPartOf: { '@id': `${SITE}/#website` }, inLanguage: 'cs' },
    ]),
    rss: { title: `KupónMat &raquo; ${cat.name} Category RSS`, href: `${base}feed/` },
    hreflang: paged ? undefined : kuponmat_hreflang(`/kupony/${cat.slug}/`),
  };
  const bodyClass = paged
    ? `archive paged tax-coupon-category term-${cat.slug} term-${cat.id} paged-${page} wp-theme-couponis wp-child-theme-couponis-child`
    : `archive tax-coupon-category term-${cat.slug} term-${cat.id} wp-theme-couponis wp-child-theme-couponis-child`;
  return { ctx: { seo, bodyClass, pageMeta: { type: 'category', slug: cat.slug }, url: pageUrl }, main: h, after: '' };
}
void kuponmat_store_mod_phrase; void post_terms; void (null as unknown as Post);
