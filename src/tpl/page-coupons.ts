/**
 * page-tpl_coupons.php — /slevove-kupony/ and /slevove-kupony/page/N/.
 * Order of the list = kuponmat_v2_hub_ids() (redesign.php ~650), "Brzy končí" = kuponmat_v2_hub_expiring_ids().
 * The ?typ= filters are not built statically (robots.txt disallows them); only the default listing.
 */
import { db, type Post, type Term } from '../wp/db';
import type { PageCtx } from '../wp/chrome';
import { SITE, current_time, crc32, esc_html, esc_url, get_permalink, get_post_meta, get_term_by, get_term_link, get_term_meta, phpDate, time } from '../wp/wp';
import { kuponmat_v2_breadcrumbs } from '../wp/theme';
import { renderCouponListItem, setLoopContext } from './coupon-item';
import { km_get_the_title, kuponmat_store_display_name, post_terms, termCouponPosts } from './store-helpers';
import { couponsByDate, kuponmat_v2_disc_rank, kuponmat_v2_top_demand_stores, paginate_links_array, pagedUrl, DAY } from './hub-common';
import { pageCtx } from './hub-page';

export const HUB_PER_PAGE = 20;
const firstStoreId = (id: number) => post_terms(id, 'coupon-store')[0]?.id ?? 0;
const okStore = (sid: number) => !!sid && !['casino', 'finance'].includes(String(get_term_meta(sid, 'km_store_kind') || '')) && (Number(get_term_meta(sid, 'store_image') || 0) || 0) > 0;
const liveLocal = (p: Post) => !!p.cdata && Number(p.cdata.expire || 0) >= Number(current_time('timestamp'));

let _hub: number[] | null = null;
/** kuponmat_v2_hub_ids('') */
export function kuponmat_v2_hub_ids(): number[] {
  if (_hub) return _hub;
  let ids = couponsByDate().filter(liveLocal).slice(0, 5000).map((p) => p.id);
  const demand = new Map<number, number>();
  kuponmat_v2_top_demand_stores().forEach((t, i) => {
    demand.set(t.id, i);
    ids = ids.concat(termCouponPosts(t.id).slice(0, 30).map((p) => p.id));
  });
  ids = [...new Set(ids)];
  const day = phpDate('Ymd', time());
  const by = new Map<number, { id: number; score: number; rank: number; pos: number }[]>();
  ids.forEach((id, pos) => {
    const sid = firstStoreId(id);
    if (!okStore(sid)) return;
    const p = db().postById.get(id)!;
    const code = String(get_post_meta(id, 'coupon_code') ?? '').trim();
    const title = km_get_the_title(p);
    const score = code !== '' ? 3 : /\d\s*(%|Kč)|1\s*\+\s*1|zdarma/u.test(title) ? 2 : 1;
    if (!by.has(sid)) by.set(sid, []);
    by.get(sid)!.push({ id, score, rank: kuponmat_v2_disc_rank(p), pos });
  });
  for (const l of by.values()) l.sort((a, b) => b.score - a.score || b.rank - a.rank || a.pos - b.pos);
  const final: number[] = [];
  for (let round = 0; round < 3; round++) {
    const pass: [number, number, number, number, number][] = [];
    for (const [sid, l] of by) {
      if (!l[round]) continue;
      pass.push([-l[round].score, demand.has(sid) ? 0 : 1, -l[round].rank, crc32(`${sid}|${day}`), l[round].id]);
    }
    pass.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
    for (const r of pass) final.push(r[4]);
  }
  return (_hub = final);
}
/** kuponmat_v2_hub_expiring_ids(6, 7) — real time(), 1 per store. */
export function kuponmat_v2_hub_expiring_ids(limit = 6, days = 7): number[] {
  const now = time();
  const rows = (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish' && p.cdata && Number(p.cdata.expire) > now && Number(p.cdata.expire) < now + days * DAY)
    .sort((a, b) => Number(a.cdata!.expire) - Number(b.cdata!.expire) || a.id - b.id).slice(0, 400);
  const seen = new Set<number>(); const out: number[] = [];
  for (const p of rows) {
    const sid = firstStoreId(p.id);
    if (!sid || seen.has(sid)) continue;
    if (!okStore(sid)) continue;
    seen.add(sid); out.push(p.id);
    if (out.length >= limit) break;
  }
  return out;
}
/** Main list (post__in hub order, minus "Brzy končí", WP_Coupons_Query expire >= now local). */
let _main: Post[] | null = null;
export function hubMainList(): Post[] {
  if (_main) return _main;
  const exp = new Set(kuponmat_v2_hub_expiring_ids(6, 7));
  return (_main = kuponmat_v2_hub_ids().filter((id) => !exp.has(id)).map((id) => db().postById.get(id)!).filter((p) => p && p.status === 'publish' && liveLocal(p)));
}
export const hubPageCount = () => Math.max(1, Math.ceil(hubMainList().length / HUB_PER_PAGE));

const POPULAR_GROUPS = [['notino-cz', 'notino'], ['tchibo-cz', 'tchibo'], ['nazuby-cz', 'nazuby'], ['samsung-com', 'samsung'], ['douglas-cz', 'douglas'],
  ['queens-cz', 'queens'], ['zoohit-cz', 'zoohit'], ['vivantis-cz', 'vivantis'], ['asko-nabytek-cz', 'asko'], ['svojtka-cz', 'svojtka'],
  ['klenotyaurum-cz', 'klenoty-aurum'], ['palmknihy-cz', 'palmknihy'], ['calzedonia-com', 'calzedonia'], ['hodinky-cz', 'hodinky'], ['huawei', 'huawei-cz'],
  ['victorias-secret', 'victoria-secret'], ['krmeni-cz', 'krmeni'], ['krasa-cz', 'krasa'], ['parfemy-cz', 'parfemy'], ['lekarna-cz', 'lekarna'],
  ['teta-drogerie', 'teta-drogerie-cz'], ['fotoskoda-cz', 'fotoskoda'], ['kappa-sport-cz', 'kappa-sport'], ['sperky-cz', 'sperky'],
  ['aboutyou-cz', 'aboutyou', 'about-you-cz'], ['sinsay-com', 'sinsay'], ['slevomat-cz', 'slevomat'], ['lidl-shop-cz', 'lidl-shop'], ['eobuv-cz', 'eobuv'],
  ['brasty-cz', 'brasty'], ['sportano-cz', 'sportano'], ['expondo', 'expondo-cz'], ['allegro-cz', 'allegro'], ['benu-cz', 'benu'], ['answear-cz', 'answear'],
  ['decathlon-cz', 'decathlon'], ['adidas-cz', 'adidas'], ['bolt-eu', 'bolt'], ['footshop-cz', 'footshop']];

const STATIC_TAIL = "        <section class=\"km-section\">\n            <div class=\"km-seo-block\">\n                <h2>Promo kódy a slevové kupóny pro online nákupy</h2>\n                <p>Na této stránce najdete přehled aktuálních promo kódů, slevových kupónů a akčních nabídek do českých i zahraničních e-shopů. Promo kód obvykle stačí zkopírovat, přejít do obchodu a vložit ho v košíku do pole označeného jako „Slevový kód\", „Promo kód\", „Kupón\" nebo „Voucher\".</p>\n                <p>Nejčastěji lidé hledají kódy pro konkrétní obchod, proto vedle aktuálních kupónů najdete také rychlé odkazy na hledané e-shopy. Pokud si nejste jistí, kde začít, projděte kategorie nebo použijte vyhledávání obchodu v horní části webu.</p>\n            </div>\n        </section>\n\n        <section class=\"km-section\">\n            <div class=\"km-section-header\">\n                <h2>Často kladené otázky</h2>\n            </div>\n            <div class=\"km-faq\">\n                <details class=\"km-faq-item\">\n                    <summary>Co je promo kód?</summary>\n                    <div class=\"km-faq-answer\">\n                        <p>Promo kód je krátký kód, který zadáte v e-shopu při dokončení objednávky. Po jeho uplatnění se může odečíst procentuální sleva, pevná částka, doprava zdarma nebo jiná výhoda podle pravidel konkrétní akce.</p>\n                    </div>\n                </details>\n                <details class=\"km-faq-item\">\n                    <summary>Jsou promo kódy zdarma?</summary>\n                    <div class=\"km-faq-answer\">\n                        <p>Ano, promo kódy na KupónMat.cz zobrazujeme zdarma. Před nákupem si vždy zkontrolujte podmínky u konkrétní nabídky, protože některé kódy mohou platit jen pro vybrané produkty, minimální hodnotu objednávky nebo omezené období.</p>\n                    </div>\n                </details>\n                <details class=\"km-faq-item\">\n                    <summary>Jak získat slevový kód?</summary>\n                    <div class=\"km-faq-answer\">\n                        <p>Jednoduše si na KupónMat.cz vyberte kupón pro váš oblíbený e-shop a klikněte na tlačítko „Získejte kód\". Kód se vám zobrazí a zároveň se otevře stránka e-shopu. Při nákupu kód zkopírujte do pole pro slevový kód a sleva se automaticky uplatní.</p>\n                    </div>\n                </details>\n                <details class=\"km-faq-item\">\n                    <summary>Jaké jsou podmínky použití slevového kódu?</summary>\n                    <div class=\"km-faq-answer\">\n                        <p>Podmínky se liší podle e-shopu a typu kupónu. Některé kódy vyžadují minimální hodnotu objednávky, jiné platí pouze na určité kategorie produktů. Podmínky jsou vždy uvedeny u konkrétního kupónu. Obecně platí, že na jednu objednávku lze použít pouze jeden slevový kód.</p>\n                    </div>\n                </details>\n                <details class=\"km-faq-item\">\n                    <summary>Kde zadat slevový kód při nákupu?</summary>\n                    <div class=\"km-faq-answer\">\n                        <p>Pole pro zadání slevového kódu najdete většinou v košíku nebo při posledním kroku objednávky. Bývá označeno jako „Slevový kód\", „Promo kód\", „Kupón\" nebo „Voucher\". Po zadání kódu klikněte na „Uplatnit\" a sleva se odečte od celkové ceny.</p>\n                    </div>\n                </details>\n                <details class=\"km-faq-item\">\n                    <summary>Jde použít více slevových kódů na jednu objednávku?</summary>\n                    <div class=\"km-faq-answer\">\n                        <p>Ve většině e-shopů lze na jednu objednávku použít pouze jeden slevový kód. Pokud máte více kódů, doporučujeme použít ten s nejvyšší slevou. Některé obchody ale umožňují kombinovat slevový kód s jinými akcemi – záleží na podmínkách konkrétního e-shopu.</p>\n                    </div>\n                </details>\n                <details class=\"km-faq-item\">\n                    <summary>Jakou platnost mají slevové kódy?</summary>\n                    <div class=\"km-faq-answer\">\n                        <p>Platnost se liší – některé kódy platí jen několik dní, jiné i několik měsíců. U každého kupónu na KupónMat.cz uvádíme informaci o expiraci. Doporučujeme kupón použít co nejdříve, protože oblíbené kódy mohou být rychle vyčerpány.</p>\n                    </div>\n                </details>\n            </div>\n        </section>\n\n    </div>\n</main>\n\n<script type=\"application/ld+json\">\n{\n    \"@context\": \"https://schema.org\",\n    \"@type\": \"FAQPage\",\n    \"mainEntity\": [\n        {\"@type\":\"Question\",\"name\":\"Co je promo kód?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Promo kód je krátký kód, který zadáte v e-shopu při dokončení objednávky. Po jeho uplatnění se může odečíst procentuální sleva, pevná částka, doprava zdarma nebo jiná výhoda podle pravidel konkrétní akce.\"}},\n        {\"@type\":\"Question\",\"name\":\"Jsou promo kódy zdarma?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Ano, promo kódy na KupónMat.cz zobrazujeme zdarma. Před nákupem si vždy zkontrolujte podmínky u konkrétní nabídky.\"}},\n        {\"@type\":\"Question\",\"name\":\"Jak získat slevový kód?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Na KupónMat.cz si vyberte kupón a klikněte na Získejte kód. Kód se vám zobrazí a zároveň se otevře stránka e-shopu.\"}},\n        {\"@type\":\"Question\",\"name\":\"Jaké jsou podmínky použití slevového kódu?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Podmínky se liší podle e-shopu a typu kupónu. Některé kódy vyžadují minimální hodnotu objednávky, jiné platí pouze na určité kategorie produktů.\"}},\n        {\"@type\":\"Question\",\"name\":\"Kde zadat slevový kód při nákupu?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Pole pro slevový kód najdete v košíku nebo při posledním kroku objednávky. Bývá označeno jako Slevový kód, Promo kód nebo Kupón.\"}},\n        {\"@type\":\"Question\",\"name\":\"Jde použít více slevových kódů na jednu objednávku?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Ve většině e-shopů lze na jednu objednávku použít pouze jeden slevový kód. Některé obchody ale umožňují kombinovat slevový kód s jinými akcemi.\"}},\n        {\"@type\":\"Question\",\"name\":\"Jakou platnost mají slevové kódy?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Platnost se liší – některé kódy platí jen několik dní, jiné i několik měsíců. U každého kupónu uvádíme informaci o expiraci.\"}}\n    ]\n}\n</script>\n\n";

export function renderCoupons(p: Post, page = 1): { ctx: PageCtx; main: string } {
  const base = get_permalink(p);
  setLoopContext({ isStoreTax: false, requestUri: page > 1 ? `/slevove-kupony/page/${page}/` : '/slevove-kupony/' });
  const all = hubMainList();
  const total = Math.ceil(all.length / HUB_PER_PAGE);
  const posts = all.slice((page - 1) * HUB_PER_PAGE, page * HUB_PER_PAGE);
  const expIds = kuponmat_v2_hub_expiring_ids(6, 7);
  const cats = db().terms.filter((t) => t.tax === 'coupon-category' && t.parent === 0 && t.count > 0).sort((a, b) => b.count - a.count || a.id - b.id).slice(0, 20);
  const popular: Term[] = [];
  for (const g of POPULAR_GROUPS) for (const s of g) { const t = get_term_by('slug', s, 'coupon-store'); if (t && !popular.some((x) => x.id === t.id)) { popular.push(t); break; } }

  let h = `<main>
    <div class="km-container">

        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Kupóny', '']])}
        <h1 class="km-page-title">Promo kódy, slevové kupóny a kódy zdarma</h1>
        <p class="km-intro-text">Najděte aktuální promo kód, slevový kupón nebo akční nabídku do oblíbených e-shopů. Nabídky průběžně kontrolujeme a řadíme tak, abyste rychle našli kód použitelný v košíku.</p>

        <div class="km-filter-bar">
            <a href="${esc_url(base)}" class="active">Všechny</a>
            <a href="${esc_url(base + '?typ=kod')}" class="">Promo kódy</a>
            <a href="${esc_url(base + '?typ=sleva')}" class="">Slevy</a>
        </div>

        <div class="km-coupons-layout">
            <div class="km-coupons-main">
                `;
  if (page === 1 && expIds.length) {
    // WP_Coupons_Query(post__in) default expired=false → expire >= now local
    const exp = expIds.map((id) => db().postById.get(id)!).filter((x) => x && liveLocal(x));
    if (exp.length) {
      h += `                <section class="km-hub-expiring" aria-labelledby="km-hub-expiring-h">
                    <h2 id="km-hub-expiring-h" class="km-section-title">Brzy končí</h2>
                    <p class="km-intro-text">Tyhle nabídky platí už jen pár dní, nejdřív ty, které skončí nejdřív.</p>
                    <div class="km-coupon-list">
`;
      for (const x of exp) h += '                                                    ' + renderCouponListItem(x) + '                                            ';
      h += '                    </div>\n                </section>\n                ';
    }
  }
  if (posts.length) {
    h += '                <div class="km-coupon-list">\n';
    for (const x of posts) h += '                                            ' + renderCouponListItem(x) + '                                    ';
    h += '                </div>\n\n';
    if (total > 1) {
      h += '                                <div class="km-pagination">\n                    '
        + paginate_links_array({ base: pagedUrl(base), total, current: page, prevText: '&laquo;', nextText: '&raquo;' }).join('')
        + '                </div>\n                                \n';
    }
  } else {
    h += `                <div class="km-coupon-list-item km-coupon-empty">
                    <div class="km-coupon-list-content">
                        <h3>Žádné kupóny nebyly nalezeny.</h3>
                        <p>Zkuste jinou kategorii nebo se vraťte později.</p>
                    </div>
                </div>
`;
  }
  h += `                            </div>

            <aside class="km-sidebar">
`;
  if (popular.length) {
    h += `                                <div class="km-sidebar-box">
                    <h3>Hledané promo kódy</h3>
                    <ul class="km-sidebar-list">
`;
    for (const s of popular) {
      h += `                                                                        <li>
                            <a href="${esc_url(get_term_link(s))}">
                                ${esc_html(kuponmat_store_display_name(s))} promo kód
                                <span class="count">${esc_html(s.count)}</span>
                            </a>
                        </li>
`;
    }
    h += '                                            </ul>\n                </div>\n';
  }
  if (cats.length) {
    h += `                
                                <div class="km-sidebar-box">
                    <h3>Kategorie</h3>
                    <ul class="km-sidebar-list">
`;
    for (const c of cats) {
      h += `                                                <li>
                            <a href="${esc_url(get_term_link(c))}">
                                ${esc_html(c.name)}
                                <span class="count">${esc_html(c.count)}</span>
                            </a>
                        </li>
`;
    }
    h += '                                            </ul>\n                </div>\n';
  }
  h += `                            </aside>
        </div>

` + STATIC_TAIL;
  const ctx = pageCtx(p, 'page-tpl_coupons', {
    title: 'Promo kódy, slevové kupóny a kódy zdarma | KupónMat',
    description: 'Aktuální promo kódy, slevové kupóny a kódy zdarma do e-shopů. Vyberte nabídku, zkopírujte kód a ověřte slevu přímo v košíku.',
    noindex: page > 1, bodyClassExtra: { paged: page },
  });
  return { ctx, main: h };
}
