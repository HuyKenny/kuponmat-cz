/**
 * front-page.php — the homepage (page 1559 = page_on_front). Helpers from includes/redesign.php (counts, hero coupons,
 * ending soon, new/rotating/top-demand stores, homepage ids) and functions.php (top codes, latest coupons).
 * Rank Math head: rank_math_title/description of the page, WebSite with SearchAction, ImageObject, WebPage (no Article).
 */
import { db, type Post, type Term } from '../wp/db';
import type { PageCtx } from '../wp/chrome';
import { ROBOTS_INDEX, kuponmat_get_popular_categories, kuponmat_get_top_stores, searchForm } from '../wp/chrome';
import {
  SITE, current_time, esc_attr, esc_html, esc_url, get_option, get_page_by_path, get_permalink, get_term_by, get_term_link, get_term_meta, number_format,
  phpDate, time, wp_get_attachment_image_src, wp_trim_words,
} from '../wp/wp';
import { kuponmat_cs_plural, kuponmat_v2_icon_scissors } from '../wp/theme';
import { graph, isoGmt, orgNode } from '../wp/seo';
import { renderCouponCard, setLoopContext, kuponmat_v2_coupon_value_html } from './coupon-item';
import {
  kuponmat_clean_coupon_title, kuponmat_cs_date, kuponmat_get_coupon_store, kuponmat_get_store_image, kuponmat_logo_k, kuponmat_store_display_name,
  kuponmat_store_mod_phrase, kuponmat_v2_expire_ts, km_get_the_title,
} from './store-helpers';
import {
  DAY, jsonUnescaped, kuponmat_crawl_push_html, kuponmat_hreflang, kuponmat_priority_store_links, kuponmat_v2_homepage_ids, kuponmat_v2_new_stores,
  kuponmat_v2_render_coupon_rows, kuponmat_v2_rotating_stores, kuponmat_v2_top_demand_stores, storeCard,
} from './hub-common';
import { kuponmat_store_available_letters, kuponmat_store_letter_url } from './page-stores-alt';
import { KM_LETAK_TAX, akceHasPage, km_letak_dlazdice, km_letak_dnes, km_letak_do, km_letak_od, letakyPublished } from './letak-helpers';
import { publishedPosts, the_post_thumbnail, rmReadingMinutes } from './blog-helpers';
import { rendered, rmPostDescription, rmPostTitle } from './rankmath';

const liveLocal = (p: Post) => !!p.cdata && Number(p.cdata.expire || 0) >= Number(current_time('timestamp'));
const homeSet = () => new Set(kuponmat_v2_homepage_ids());

/** kuponmat_get_top_codes($count): WP_Coupons_Query type 1, orderby used DESC, post__in homepage ids. */
export function kuponmat_get_top_codes(count = 8): Post[] {
  const ids = homeSet();
  return (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish' && ids.has(p.id) && liveLocal(p) && Number(p.cdata!.ctype) === 1)
    .sort((a, b) => (Number(b.cdata!.used) || 0) - (Number(a.cdata!.used) || 0) || a.id - b.id).slice(0, count);
}
/** kuponmat_get_latest_coupons($count): post__in homepage ids, post_date DESC. */
export function kuponmat_get_latest_coupons(count = 12): Post[] {
  const ids = homeSet();
  return (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish' && ids.has(p.id) && liveLocal(p))
    .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? 1 : -1)).slice(0, count); // equal post_date: ID ASC (as live)
}
/** kuponmat_v2_counts() */
export function kuponmat_v2_counts(): { coupons: number; stores: number } {
  const coupons = (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish').length;
  const stores = db().terms.filter((t) => t.tax === 'coupon-store' && t.count > 0).length;
  return { coupons, stores };
}
interface Hero { store: string; url: string; logo: string; w: number; h: number; title: string; type: number; exp: number }
/** kuponmat_v2_hero_coupons(3) */
export function kuponmat_v2_hero_coupons(count = 3): Hero[] {
  const out: Hero[] = []; const seen = new Set<number>();
  for (const p of kuponmat_get_top_codes(24)) {
    if (out.length >= count) break;
    const store = kuponmat_get_coupon_store(p.id);
    if (!store || seen.has(store.id)) continue;
    const img = Number(get_term_meta(store.id, 'store_image') || 0);
    const logo = img ? wp_get_attachment_image_src(img, 'medium') : null;
    if (!logo || !logo[0]) continue;
    seen.add(store.id);
    out.push({ store: store.name, url: get_term_link(store), logo: logo[0], w: logo[1], h: logo[2], title: kuponmat_clean_coupon_title(km_get_the_title(p)),
      type: Number(p.cdata?.ctype || 0) || 1, exp: kuponmat_v2_expire_ts(p) });
  }
  return out;
}
/** kuponmat_v2_ending_soon_ids(8) — real time(), 1 per store (lowest coupon-store term_taxonomy_id), homepage ids only. */
export function kuponmat_v2_ending_soon_ids(limit = 8): number[] {
  const now = time();
  const ok = homeSet();
  const rows = (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish' && p.cdata && Number(p.cdata.expire) > now && Number(p.cdata.expire) <= now + 7 * DAY)
    .map((p) => ({ p, store: Math.min(...p.tt.filter((tt) => db().termByTT.get(tt)?.tax === 'coupon-store')) }))
    .filter((r) => Number.isFinite(r.store))
    // MySQL filesort on MIN(expire): tie order is not defined; newest ID first matched the snapshot best
    .sort((a, b) => Number(a.p.cdata!.expire) - Number(b.p.cdata!.expire) || b.p.id - a.p.id).slice(0, 120);
  const ids: number[] = []; const seen = new Set<number>();
  for (const r of rows) {
    if (seen.has(r.store) || (ok.size && !ok.has(r.p.id))) continue;
    seen.add(r.store); ids.push(r.p.id);
    if (ids.length >= 12) break;
  }
  return ids.filter((id) => kuponmat_v2_expire_ts(id) > now).slice(0, limit);
}

const storeGrid = (stores: Term[], words: [string, string, string], displayName = true) => stores.map((s) => {
  if (displayName) return storeCard(s, words);
  return storeCard(s, words);
}).join('');

export function renderFront(p: Post): { ctx: PageCtx; main: string } {
  setLoopContext({ isStoreTax: false, requestUri: '/' });
  const counts = kuponmat_v2_counts();
  const hero = kuponmat_v2_hero_coupons(3);
  const popular = kuponmat_get_top_stores(12);
  const nf = (n: number) => number_format(n, 0, ',', ' ');
  let h = `<section class="km-hero">
    <div class="km-container">
        <div class="km-hero-grid">
            <div>
                <p class="km-hero-kicker">${kuponmat_v2_icon_scissors()} Aktualizováno ${esc_html(kuponmat_cs_date())}</p>
                <h1>Aktuální <span class="km-mark">slevové kódy</span> a kupóny</h1>
                <p class="km-hero-lead">
                    ${counts.coupons && counts.stores ? `                        ${esc_html(nf(counts.coupons))} kupónů a akcí z ${esc_html(nf(counts.stores))} e-shopů.
                    ` : ''}                    Napište, kde nakupujete, a kód máte za pár vteřin.
                </p>
                    ${searchForm('Např. Notino, Alza, Zalando…', 'km-q-hero')}
`;
  if (popular.length) {
    h += '                                <div class="km-hero-popular">\n                    <span>Často hledané:</span>\n';
    for (const s of popular.slice(0, 6)) h += `                                            <a href="${esc_url(get_term_link(s))}">${esc_html(kuponmat_store_display_name(s).replace(/\.(cz|com|eu|sk)$/i, ''))}</a>\n`;
    h += '                                    </div>\n';
  }
  h += '                            </div>\n\n';
  if (hero.length) {
    h += '                        <div class="km-hero-stack" aria-label="Nejpoužívanější kupóny">\n';
    const now = time();
    for (const x of hero) {
      h += `                                <a class="km-hero-ticket" href="${esc_url(x.url)}">
                    <span class="km-hero-ticket-store">
                        <img src="${esc_url(x.logo)}" width="${x.w}" height="${x.h}" alt="${esc_attr(x.store)}" decoding="async" data-no-lazy="1" style="--k:${esc_attr(kuponmat_logo_k(x.w, x.h))}" class="km-logo skip-lazy">
                        <span class="km-hero-ticket-title">${esc_html(x.title)}</span>
                    </span>
                    ${x.exp && x.exp > now && x.exp - now <= 7 * DAY ? `                        <span class="km-expire soon" data-expire-ts="${x.exp}">Končí brzy</span>
                    ` : ''}                    ${kuponmat_v2_coupon_value_html(x.title, x.type)}                </a>
`;
    }
    h += '                            </div>\n                    ';
  }
  h += `    </div>
    </div>
</section>

<main>
    `;
  // TOP kupóny
  const top = kuponmat_get_top_codes(40);
  if (top.length) {
    h += `    <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>TOP kupóny</h2>
                <a href="${SITE}/slevove-kupony/">Všechny kupóny &rsaquo;</a>
            </div>
            <div class="km-coupon-grid">
                `;
    const per = new Map<number, number>(); let shown = 0;
    for (const c of top) {
      if (shown >= 8) break;
      const key = kuponmat_get_coupon_store(c.id)?.id ?? 0;
      if ((per.get(key) ?? 0) >= 1) continue;
      per.set(key, (per.get(key) ?? 0) + 1); shown++;
      h += '                                        ' + renderCouponCard(c) + '                                    ';
    }
    h += '            </div>\n        </div>\n    </section>\n    ';
  }
  const soon = kuponmat_v2_ending_soon_ids(8);
  if (soon.length >= 3) {
    h += `    <section class="km-section km-section--soon">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Končí brzy</h2>
            </div>
            <p class="km-section-sub">Tyhle kódy mají podle obchodu jasné datum konce. Kdo váhá, přijde o slevu.</p>
            <div class="km-coupon-grid">
                ${kuponmat_v2_render_coupon_rows(soon, 'card')}            </div>
        </div>
    </section>
    `;
  }
  if (popular.length) {
    h += `    <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Oblíbené obchody</h2>
                                <a href="${SITE}/obchody/">Zobrazit další &rsaquo;</a>
                            </div>
            <div class="km-store-grid">
`;
    for (const s of popular) {
      const img = kuponmat_get_store_image(s.id, 'kuponmat-store-logo');
      if (!img) continue;
      h += `                                <a href="${esc_url(get_term_link(s))}" class="km-store-card">
                                            ${img}                                        <div>
                        <div class="store-name">${esc_html(kuponmat_store_display_name(s))}</div>
                        <div class="store-count">${esc_html(s.count)} ${esc_html(kuponmat_cs_plural(s.count, 'kupón', 'kupóny', 'kupónů'))}</div>
                    </div>
                </a>
`;
    }
    h += '                            </div>\n        </div>\n    </section>\n    ';
  }
  const section = (title: string, link: string, body: string) => `    <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>${title}</h2>
                <a href="${link}">Všechny obchody &rsaquo;</a>
            </div>
            <div class="km-store-grid">
${body}                            </div>
        </div>
    </section>
    `;
  const nab: [string, string, string] = ['nabídka', 'nabídky', 'nabídek'];
  const demand = kuponmat_v2_top_demand_stores();
  if (demand.length) h += section('Nejhledanější obchody', `${SITE}/obchody/`, storeGrid(demand, nab));
  const newS = kuponmat_v2_new_stores(36);
  if (newS.length) h += section('Nově přidané obchody', `${SITE}/obchody/`, storeGrid(newS, nab));
  const rot = kuponmat_v2_rotating_stores(48);
  if (rot.length) h += section('Další obchody s nabídkami', `${SITE}/obchody/`, storeGrid(rot, nab));

  const latest = kuponmat_get_latest_coupons(36);
  if (latest.length) {
    h += `    <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Nejnovější kupóny</h2>
            </div>
            <div class="km-coupon-grid">
                `;
    const per = new Map<number, number>(); let shown = 0;
    for (const c of latest) {
      if (shown >= 12) break;
      const sid = kuponmat_get_coupon_store(c.id)?.id ?? 0;
      if (sid && (per.get(sid) ?? 0) >= 2) continue;
      per.set(sid, (per.get(sid) ?? 0) + 1); shown++;
      h += '                    ' + renderCouponCard(c) + '                ';
    }
    h += '            </div>\n        </div>\n    </section>\n    ';
  }
  // Letáky
  const dnes = km_letak_dnes();
  const letaky = letakyPublished().filter((x) => km_letak_od(x.id) !== '' && km_letak_do(x.id) !== '' && km_letak_do(x.id) >= dnes)
    .sort((a, b) => (km_letak_od(a.id) === km_letak_od(b.id) ? a.id - b.id : km_letak_od(a.id) < km_letak_od(b.id) ? 1 : -1)).slice(0, 6);
  if (letaky.length) {
    h += `    <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Akční letáky</h2>
                <a href="${SITE}/letaky/">Všechny letáky &rsaquo;</a>
            </div>
            <div class="km-letak-mrizka">
                ${letaky.map((x) => km_letak_dlazdice(x)).join('')}            </div>
            `;
    const chains = db().terms.filter((t) => t.tax === KM_LETAK_TAX && t.count > 0).sort((a, b) => b.count - a.count || a.id - b.id).slice(0, 30);
    if (chains.length) {
      h += '            <div class="km-store-chips" style="margin-top:16px">\n';
      for (const c of chains) h += `                                    <a class="km-cat-store-chip" href="${esc_url(get_term_link(c))}">Leták ${esc_html(c.name)}</a>\n`;
      h += '                            </div>\n            ';
    }
    const akce: [string, string][] = [['maslo', 'Máslo'], ['pivo', 'Pivo'], ['kava', 'Káva'], ['syr', 'Sýr'], ['cokolada', 'Čokoláda'], ['nealko', 'Nealko'],
      ['jogurt', 'Jogurty'], ['salam-a-sunka', 'Salám a šunka'], ['kureci-maso', 'Kuřecí maso'], ['vino', 'Víno'], ['chipsy-a-snacky', 'Chipsy'],
      ['susenky', 'Sušenky'], ['ovoce', 'Ovoce'], ['ryby', 'Ryby'], ['adventni-kalendare', 'Adventní kalendáře'], ['kosmetika', 'Kosmetika']];
    const ok = akce.filter(([s]) => akceHasPage(s));
    if (ok.length) {
      h += '            <div class="km-store-chips" style="margin-top:10px">\n';
      for (const [s, n] of ok) h += `                                    <a class="km-cat-store-chip" href="${SITE}/akce/${s}/">${esc_html(n)} v akci</a>\n`;
      h += '                            </div>\n            ';
    }
    h += '        </div>\n    </section>\n    ';
  }
  h += '\n    ' + kuponmat_crawl_push_html(12, 'Další ověřené obchody') + '\n\n    ';
  const cats = kuponmat_get_popular_categories(40);
  if (cats.length) {
    h += `    <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Doprava zdarma a akční ceny</h2>
            </div>
            <div class="km-store-chips">
                <a class="km-cat-store-chip" href="${SITE}/nejlepsi-slevy/">Nejlepší slevy a akce</a>
                <a class="km-cat-store-chip" href="${SITE}/doprava-zdarma/">Eshopy s dopravou zdarma</a>
                <a class="km-cat-store-chip" href="${SITE}/akce/">Akce v letácích podle produktu</a>
                <a class="km-cat-store-chip" href="${SITE}/letaky/">Akční letáky</a>
                <a class="km-cat-store-chip" href="${SITE}/black-friday/">Black Friday 2026</a>
            </div>
        </div>
    </section>

    `;
    const boost = get_option<any>('km_home_boost', null);
    const bl = boost && typeof boost === 'object' ? (Object.values(boost) as string[]) : [];
    if (bl.length) {
      h += `    <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Hledané slevové kódy</h2>
                <a href="${SITE}/obchody/">Všechny obchody &rsaquo;</a>
            </div>
            <div class="km-store-chips">
`;
      for (const s of bl) {
        const t = get_term_by('slug', String(s), 'coupon-store');
        if (!t) continue;
        h += `                                <a class="km-cat-store-chip" href="${esc_url(get_term_link(t))}">${esc_html(kuponmat_store_mod_phrase(kuponmat_store_display_name(t) + ' slevový kód', t.id))}</a>\n`;
      }
      h += '                            </div>\n        </div>\n    </section>\n    ';
    }
    h += `
    <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Populární kategorie</h2>
                <a href="${SITE}/kategorie/">Všechny kategorie &rsaquo;</a>
            </div>
            <div class="km-category-grid">
                `;
    const bf = get_page_by_path('black-friday');
    if (bf) h += `                <a href="${esc_url(get_permalink(bf))}" class="km-category-card km-category-card--bf">
                    <span class="cat-name">Black Friday ${esc_html(phpDate('Y', Number(current_time('timestamp')), { tz: 'UTC' }))}</span>
                    <span class="cat-count">termíny</span>
                </a>
                `;
    for (const c of cats) h += `                                <a href="${esc_url(get_term_link(c))}" class="km-category-card">
                    <span class="cat-name">${esc_html(c.name)}</span>
                    <span class="cat-count">${esc_html(c.count)}</span>
                </a>
`;
    h += '                            </div>\n        </div>\n    </section>\n    ';
  }
  const prio = kuponmat_priority_store_links();
  if (prio.length) {
    h += `
        <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Obchody s aktuálními kupóny</h2>
                <a href="${SITE}/obchody/">Všechny obchody &rsaquo;</a>
            </div>
            <ul class="km-store-columns">
${prio.map((x) => `                                <li><a href="${esc_url(x.url)}">${esc_html(x.label)}</a></li>\n`).join('')}                            </ul>
        </div>
    </section>
    `;
  }
  const letters = kuponmat_store_available_letters();
  if (letters.length) {
    h += `
        <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Obchody podle abecedy</h2>
                <a href="${SITE}/obchody/">Všechny obchody &rsaquo;</a>
            </div>
            <div class="km-letter-strip">
${letters.map((l) => `                                <a href="${esc_url(kuponmat_store_letter_url(l))}" class="km-letter-chip">
                    ${esc_html(l === '#' ? '0–9' : l)}                </a>
`).join('')}                            </div>
        </div>
    </section>
    `;
  }
  const posts = publishedPosts().slice(0, 3);
  if (posts.length) {
    h += `
        <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Magazín</h2>
                <a href="${esc_url(get_permalink(Number(get_option('page_for_posts'))))}">Všechny články &rsaquo;</a>
            </div>
            <div class="km-magazine-grid">
`;
    for (const x of posts) {
      const thumb = the_post_thumbnail(x, 'medium_large', { class: 'km-magazine-card-img', sizes: '(max-width: 640px) 100vw, 380px' });
      h += `                                <a href="${esc_url(get_permalink(x))}" class="km-magazine-card">
                    ${thumb ? `                        ${thumb}                    ` : `                        <div class="km-magazine-card-img"></div>
                    `}                    <div class="km-magazine-card-body">
                        <div class="meta">${phpDate('j. n. Y', Date.parse(x.date.replace(' ', 'T') + 'Z') / 1000, { tz: 'UTC' })}</div>
                        <h3>${km_get_the_title(x)}</h3>
                        <p>${esc_html(wp_trim_words(rendered(x.id)?.excerpt ?? '', 15))}</p>
                    </div>
                </a>
`;
    }
    h += '                            </div>\n        </div>\n    </section>\n    ';
  }
  h += FRONT_TAIL_HTML;

  // head
  const url = `${SITE}/`;
  const title = rmPostTitle(p);
  const desc = rmPostDescription(p);
  const pub = isoGmt(p.date_gmt), mod = isoGmt(p.modified_gmt);
  const IMG = 'https://doc.ehub.cz/b/66271d1f/45b983cd.jpg';
  const ld = graph([
    orgNode(),
    { '@type': 'WebSite', '@id': `${SITE}/#website`, url: SITE, name: 'KupónMat', publisher: { '@id': `${SITE}/#organization` }, inLanguage: 'cs',
      potentialAction: { '@type': 'SearchAction', target: `${SITE}/?s={search_term_string}`, 'query-input': 'required name=search_term_string' } },
    { '@type': 'ImageObject', '@id': IMG, url: IMG, inLanguage: 'cs' },
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: title, datePublished: pub, dateModified: mod, about: { '@id': `${SITE}/#organization` },
      isPartOf: { '@id': `${SITE}/#website` }, primaryImageOfPage: { '@id': IMG }, inLanguage: 'cs' },
  ]);
  const ctx: PageCtx = {
    seo: {
      title, description: desc, robots: ROBOTS_INDEX, canonical: url, ogUrl: url, ogType: 'website', og: [],
      ogUpdated: mod !== pub ? mod : undefined, ogAfter: mod !== pub ? [['article:published_time', pub], ['article:modified_time', mod]] : [['article:published_time', pub]],
      twitter: [['twitter:label1', 'Napsal/a'], ['twitter:data1', 'admin'], ['twitter:label2', 'Doba čtení'], ['twitter:data2', rmReadingMinutes(p)]],
      jsonld: ld, hreflang: kuponmat_hreflang('/'),
    },
    bodyClass: `home wp-singular page-template page-template-page-tpl_home page-template-page-tpl_home-php page page-id-${p.id} wp-theme-couponis wp-child-theme-couponis-child`,
    pageMeta: { type: 'home', slug: '' }, url, isFront: true,
  };
  return { ctx, main: h };
}

const HOME_FAQ: [string, string][] = [
  ['Co je slevový kód?', 'Slevový kód (také nazývaný promo kód, kupón nebo akční kód) je kombinace písmen a číslic, kterou zadáte při nákupu v e-shopu a získáte slevu na objednávku. Sleva může být procentuální (např. 20 % z ceny), pevná částka (např. 200 Kč) nebo se může týkat dopravy zdarma.'],
  ['Jak použít slevový kód?', 'Vyberte si kupón na KupónMat.cz a klikněte na „Získejte kód“. Kód se vám zobrazí a zároveň se otevře stránka e-shopu. Při dokončení objednávky najděte pole „Slevový kód“ nebo „Promo kód“ a vložte do něj zkopírovaný kód. Sleva se automaticky odečte od celkové ceny.'],
  ['Jsou slevové kódy na KupónMat.cz zdarma?', 'Ano, všechny slevové kódy a kupóny na KupónMat.cz jsou zcela zdarma. Nemusíte se registrovat ani nic platit. Stačí si vybrat kupón a použít ho při nákupu.'],
  ['Kde najdu aktuální slevové kupóny?', 'Na hlavní stránce KupónMat.cz najdete nejnovější kupóny a TOP kódy. Můžete také využít vyhledávání v záhlaví stránky – stačí zadat název e-shopu a zobrazí se všechny dostupné slevy. Případně navštivte stránku konkrétního obchodu nebo procházejte kupóny podle kategorií.'],
  ['Co dělat, když slevový kód nefunguje?', 'Zkontrolujte, zda kód nebyl vypsán s překlepem a zda platí pro produkty ve vašem košíku. Některé kódy mají omezenou platnost nebo minimální hodnotu objednávky. Pokud kód stále nefunguje, zkuste jiný kupón pro stejný e-shop – na KupónMat.cz obvykle najdete více variant.'],
  ['Jak často přidáváte nové kupóny?', 'Nové slevové kódy a kupóny přidáváme každý den. Spolupracujeme přímo s e-shopy a affiliate sítěmi, abychom vám mohli nabídnout co nejaktuálnější slevy. Doporučujeme navštěvovat KupónMat.cz pravidelně, abyste nepřišli o žádnou výhodnou nabídku.'],
];
const FRONT_TAIL_HTML = `
    <section class="km-section">
        <div class="km-container">
            <div class="km-seo-block">
                <h2>Slevové kupóny</h2>
                <p><strong>KupónMat.cz</strong> je váš spolehlivý průvodce světem slevových kupónů a akčních kódů. Shromažďujeme aktuální slevové kódy, kupóny a výhodné nabídky z oblíbených českých i zahraničních e-shopů, abyste mohli nakupovat chytřeji a levněji.</p>
                <p>Slevové kupóny fungují jednoduše – stačí si vybrat kupón pro váš oblíbený obchod, kliknout na tlačítko „Získejte kód“ a při dokončení objednávky zadat slevový kód do příslušného pole. Sleva se automaticky odečte z celkové ceny nákupu. Sledujeme nabídky stovek e-shopů, takže u nás najdete kupóny na elektroniku, módu, kosmetiku, potraviny i služby.</p>
                <p>Všechny kupóny pravidelně ověřujeme a aktualizujeme, abyste měli jistotu, že kódy, které u nás najdete, skutečně fungují. Navštěvujte KupónMat.cz pravidelně – nové slevové kódy přidáváme každý den.</p>
            </div>
        </div>
    </section>

        <section class="km-section">
        <div class="km-container">
            <div class="km-section-header">
                <h2>Často kladené otázky</h2>
            </div>
            <div class="km-faq">
${HOME_FAQ.map(([q, a]) => `                                <details class="km-faq-item">
                    <summary>${esc_html(q)}</summary>
                    <div class="km-faq-answer">
                        <p>${esc_html(a)}</p>
                    </div>
                </details>
`).join('')}                            </div>
        </div>
    </section>
</main>


<script type="application/ld+json">${jsonUnescaped({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: HOME_FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) })}</script>

`;
void storeGrid; void kuponmat_store_mod_phrase;
