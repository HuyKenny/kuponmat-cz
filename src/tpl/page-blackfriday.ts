/**
 * page-tpl_blackfriday.php — /black-friday/ (+ includes/bf-status.php: km_bf_dates, km_bf_live_ids, km_bf_status_html;
 * functions.php kuponmat_seo_bf_hub_title/description). Dates are computed like PHP (WP runs PHP in UTC: mktime/date are UTC).
 */
import { db, type Post } from '../wp/db';
import type { PageCtx } from '../wp/chrome';
import { SITE, current_time, date_i18n, esc_html, esc_url, get_permalink, get_term_by, get_term_link, get_term_meta, mb_strlen, phpDate, time } from '../wp/wp';
import { kuponmat_cs_plural, kuponmat_v2_breadcrumbs } from '../wp/theme';
import { setLoopContext } from './coupon-item';
import { post_terms } from './store-helpers';
import { DAY, jsonUnescaped, kuponmat_get_popular_categories, kuponmat_priority_store_links, kuponmat_seo_trim_desc, kuponmat_v2_render_coupon_rows } from './hub-common';
import { kuponmat_aff_rewrite } from './hub-aff';
import { pageCtx } from './hub-page';
import { kuponmat_hreflang } from './hub-common';

const utc = (fmt: string, ts: number) => phpDate(fmt, ts, { tz: 'UTC' });
/** km_bf_dates($year) */
export function km_bf_dates(year: number): { thanksgiving: number; black_friday: number; cyber_monday: number } {
  const th: number[] = [];
  for (let d = 1; d <= 30; d++) { const ts = Date.UTC(year, 10, d, 12) / 1000; if (utc('N', ts) === '4') th.push(ts); }
  const tg = th[3];
  return { thanksgiving: tg, black_friday: tg + DAY, cyber_monday: tg + 4 * DAY };
}
function bfYear(): number {
  const today = Number(current_time('timestamp'));
  let y = Number(utc('Y', today));
  if (today > km_bf_dates(y).cyber_monday + DAY) y++;
  return y;
}
const MONTHS = ['', 'ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];
const DAYS = ['', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota', 'neděle'];
export const km_bf_cs_date = (ts: number) => `${DAYS[Number(utc('N', ts))]} ${Number(utc('j', ts))}. ${MONTHS[Number(utc('n', ts))]} ${Number(utc('Y', ts))}`;

const BF_STATUS = {
  year: 2026, checked: '2026-11-15',
  shops: [
    { slug: 'lego-com-eu', name: 'LEGO', state: 'announced', note: 'LEGO Black Friday 2026 poběží celý víkend od 27. 11. do 30. 11. (Cyber Monday)', url: 'https://www.lego.com/cs-cz/black-friday-deals' },
    { slug: 'datart-cz', name: 'Datart', state: 'announced', note: 'stránka Black Friday uvádí: „Akce platí od 1. 11. 2026 od 9:00 hodin do 30. 11. 2026.“', url: 'https://www.datart.cz/black-friday' },
    { slug: 'planeo-cz', name: 'Planeo', state: 'announced', note: 'Black Friday od 26. 10. do 30. 11. 2026 nebo do vyprodání zásob, slevy až 50 %', url: 'https://www.planeo.cz/black-friday' },
    { slug: 'mironet-cz', name: 'Mironet', state: 'announced', note: 'kampaň Black Friday probíhá od 6. 11. do 6. 12. 2026', url: 'https://www.mironet.cz/vyprodej/?v=black-friday' },
    { slug: 'jysk-cz', name: 'JYSK', state: 'announced', note: 'Black November od 2. do 29. listopadu 2026, v prodejnách i online, slevy až 70 %', url: 'https://jysk.cz/black-friday' },
    { slug: 'prokonzole-cz', name: 'ProKonzole', state: 'announced', note: 'Black Friday 2026 se slevami od 21. 11., konec akce neuvádí', url: 'https://www.prokonzole.cz/black-friday/' },
    { slug: 'zalando-cz', name: 'Zalando', state: 'announced', note: 'stránka „Black Friday 2026 | Slevy na Zalandu právě začínají“, konec akce neuvádí', url: 'https://www.zalando.cz/black-friday/' },
    { slug: 'notino-cz', name: 'Notino', state: 'page', note: 'stránka Black Friday existuje; v říjnu uváděla „několik týdnů slev“ v listopadu, přesný termín ne', url: 'https://www.notino.cz/black-friday/' },
    { slug: 'footshop-cz', name: 'Footshop', state: 'page', note: 'na úvodní stránce běží „Black Friday měsíc“ se slevami až 70 %, termín neuvádí', url: 'https://www.footshop.cz/cs/9958-black-friday' },
    { slug: 'gymbeam-cz', name: 'GymBeam', state: 'page', note: 'stránka Black Friday existuje, termín neuvádí', url: 'https://gymbeam.cz/black-friday' },
    { slug: 'answear-cz', name: 'Answear', state: 'page', note: 'odkaz Black Friday v navigaci, termín zatím neuvádí', url: 'https://answear.cz/s/black-friday' },
    { slug: 'douglas-cz', name: 'Douglas', state: 'page', note: 'kategorie Black Friday v menu, termín zatím neuvádí', url: 'https://www.douglas.cz/cs/c/black-friday/28' },
    { slug: 'sconto-cz', name: 'Sconto', state: 'page', note: 'kategorie Black Friday existuje, termín zatím neuvádí', url: 'https://www.sconto.cz/black-friday' },
    { slug: 'kondela-cz', name: 'Kondela', state: 'page', note: 'kategorie Black Friday existuje, termín zatím neuvádí', url: 'https://www.kondela.cz/black-friday/' },
    { slug: 'desigual-cz', name: 'Desigual', state: 'page', note: 'v menu odkazy Black Friday a Cyber Monday, termín zatím neuvádí', url: 'https://www.desigual.com/cs_CZ/black-friday/' },
  ],
};
export function km_bf_status_html(): string {
  const row = (s: (typeof BF_STATUS.shops)[number]) => {
    let name = esc_html(s.name);
    const t = s.slug ? get_term_by('slug', s.slug, 'coupon-store') : null;
    if (t) name = `<a href="${esc_url(get_term_link(t))}">${name}</a>`;
    const href = kuponmat_aff_rewrite(s.url);
    const rel = href !== s.url ? 'sponsored nofollow noopener' : 'nofollow noopener';
    return `<li><strong>${name}</strong> — ${esc_html(s.note)} (<a href="${esc_url(href)}" rel="${rel}" target="_blank">oficiální stránka</a>)</li>`;
  };
  const ann = BF_STATUS.shops.filter((s) => s.state === 'announced'), page = BF_STATUS.shops.filter((s) => s.state === 'page');
  const checked = Date.UTC(2026, 10, 15) / 1000; // strtotime('2026-11-15') in the site timezone (UTC)
  let h = `<h2>Co obchody ke Black Friday ${BF_STATUS.year} zatím oznámily</h2>`
    + `<p>Zkontrolovali jsme oficiální weby velkých obchodů (naposledy ${esc_html(date_i18n('j. n. Y', checked))}). Uvádíme jen to, co obchod sám zveřejnil — žádné slevy ani termíny si nedomýšlíme.</p>`;
  if (ann.length) h += '<h3>Už mají oficiální stránku nebo termín</h3><ul>' + ann.map(row).join('') + '</ul>';
  if (page.length) h += '<h3>Stránku mají, termín zatím ne</h3><ul>' + page.map(row).join('') + '</ul>';
  return h + '<p>Jakmile obchody akci vyhlásí, doplníme je sem i na jejich stránky s kupóny.</p>';
}
/** km_bf_live_ids(40) */
export function km_bf_live_ids(limit = 40): number[] {
  const now = time();
  const since = phpDate('Y-m-d H:i:s', now - 60 * DAY, { tz: 'UTC' });
  const re = /black friday|black week|black november|black month|cyber monday|blackfriday/i;
  const rows = (db().postsByType.get('coupon') || []).filter((p) => {
    if (p.status !== 'publish' || !p.cdata) return false;
    const e = Number(p.cdata.expire || 0);
    return (e === 0 || e > now) && p.date > since && re.test(p.title);
  }).sort((a, b) => ((Number(b.cdata!.ctype) === 1 ? 1 : 0) - (Number(a.cdata!.ctype) === 1 ? 1 : 0)) || (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1)).slice(0, 600);
  const per = new Map<number, number>(); const out: number[] = [];
  for (const p of rows) {
    const sid = post_terms(p.id, 'coupon-store')[0]?.id ?? 0;
    if (!sid || (per.get(sid) ?? 0) >= 2) continue;
    if (['casino', 'finance'].includes(String(get_term_meta(sid, 'km_store_kind') || ''))) continue;
    if (!(Number(get_term_meta(sid, 'store_image') || 0) > 0)) continue;
    per.set(sid, (per.get(sid) ?? 0) + 1);
    out.push(p.id);
    if (out.length >= limit) break;
  }
  return out;
}

export function renderBlackFriday(p: Post): { ctx: PageCtx; main: string } {
  setLoopContext({ isStoreTax: false, requestUri: '/black-friday/' });
  const year = bfYear();
  const today = Number(current_time('timestamp'));
  const d = km_bf_dates(year);
  const bf = d.black_friday, cm = d.cyber_monday;
  const daysLeft = Math.floor((bf - today) / DAY);
  const stores = kuponmat_priority_store_links(0).slice(0, 40);
  const cats = kuponmat_get_popular_categories(12);
  const live = km_bf_live_ids(40);

  let h = `<main>
    <div class="km-container">

        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], [`Black Friday ${year}`, '']])}
        <div class="km-store-header">
            <div class="km-store-header-info">
                <h1>Black Friday ${year} — kdy je a kde hledat slevy</h1>
                <p class="km-store-intro">
                    <strong>Black Friday ${year} připadá na ${esc_html(km_bf_cs_date(bf))}</strong>,
                    Cyber Monday na ${esc_html(km_bf_cs_date(cm))}.
                    ${daysLeft > 0 ? `                        Zbývá ${daysLeft} ${esc_html(kuponmat_cs_plural(daysLeft, 'den', 'dny', 'dní'))}.
                    ` : ''}                </p>
            </div>
        </div>

        <div class="km-store-content">
            <h2>Kdy je Black Friday ${year}?</h2>
            <p>Black Friday nemá pevné datum — je to <strong>pátek po americkém Díkůvzdání</strong>, které připadá na čtvrtý čtvrtek v listopadu. V roce ${year} tedy vychází na <strong>${esc_html(km_bf_cs_date(bf))}</strong>. Na něj o víkendu navazuje <strong>Cyber Monday</strong> — ${esc_html(km_bf_cs_date(cm))} — původně zaměřený na elektroniku a online nákupy.</p>
            <p>V Česku se ale samotný pátek dávno přestal dodržovat. Většina e-shopů spouští akce už v průběhu listopadu pod označením <strong>Black Week</strong> nebo <strong>Black Month</strong> a část nabídek běží ještě několik dní po Cyber Monday. Pokud čekáte na konkrétní produkt, vyplatí se sledovat ceny průběžně od začátku listopadu, ne až v pátek.</p>
            <p>Nakupujete i na Slovensku, nebo posíláte dárky rodině za hranice? Slovenské e-shopy mají vlastní akce a slevové kódy, které na českých stránkách obchodů nenajdete. Ty sbíráme na <a href="https://kuponmat.sk/black-friday/">Black Friday zľavy slovenských e-shopov na KupónMat.sk</a>.</p>

            `;
  if (live.length && daysLeft >= -4) {
    const n = new Set(live.map((id) => post_terms(id, 'coupon-store')[0]?.id ?? 0)).size;
    h += `            <h2>Black Friday ${year} slevy a kódy, které už platí</h2>
            <p>Tyhle Black Friday akce a slevové kódy obchody už vyhlásily (${n} ${esc_html(kuponmat_cs_plural(n, 'obchod', 'obchody', 'obchodů'))}, nejvýš dvě nabídky od každého). Seznam se průběžně doplňuje, jak přicházejí nové. Podmínky a termín konkrétní akce vždy najdete u nabídky.</p>
            <div class="km-coupon-list">
                ${kuponmat_v2_render_coupon_rows(live)}            </div>
            `;
  }
  h += `
            ${year === BF_STATUS.year ? km_bf_status_html() : ''}
            <p>Nakupujete o Black Friday už dárky? Projděte si <a href="${SITE}/vanocni-darky-2026/">tipy na vánoční dárky</a> pro muže, ženy, děti i kolegy a přehled <a href="${SITE}/adventni-kalendare-2026/">adventních kalendářů</a> s cenami z e-shopů.</p>
            <p>Co se o Black Friday vyplatí kupovat a co nechat na <a href="${SITE}/povanocni-vyprodeje/">povánoční výprodeje</a>, shrnuje <a href="${SITE}/black-friday-co-se-vyplati-koupit/">přehled podle kategorií</a>. Tipy na dárek podle obdarovaného: <a href="${SITE}/darek-pro-muze/">pro muže</a>, <a href="${SITE}/darek-pro-zenu/">pro ženu</a>, <a href="${SITE}/darek-pro-maminku/">pro maminku</a>, <a href="${SITE}/darek-pro-tatu/">pro tátu</a>, <a href="${SITE}/darek-pro-kamaradku/">pro kamarádku</a> nebo <a href="${SITE}/darkovy-poukaz-jak-vybrat/">dárkový poukaz</a>.</p>

            <h2>Na co si dát pozor</h2>
            <p>Největší past Black Friday je sleva počítaná z ceny, za kterou se nikdy neprodávalo. Od ledna 2023 proto <strong>české právo ukládá obchodníkům u každé slevy uvést nejnižší cenu, za kterou zboží nabízeli v předchozích 30 dnech</strong> (novela zákona o ochraně spotřebitele). Pokud tenhle údaj u produktu chybí nebo je sleva počítaná z „doporučené ceny výrobce", má smysl si cenu ověřit ve srovnávači.</p>
            <ul>
                <li><strong>Sledujte cenu předem.</strong> U dražšího zboží si pár týdnů dopředu poznamenejte běžnou cenu — pak poznáte, jestli je sleva skutečná.</li>
                <li><strong>Zkontrolujte dostupnost a dodání.</strong> V listopadu se dopravci přetěžují a „skladem" nemusí znamenat doručení do Vánoc.</li>
                <li><strong>Slevový kód se často nedá kombinovat</strong> s akční cenou. Vyzkoušejte obojí a nechte to, co vyjde levněji.</li>
                <li><strong>Právo na odstoupení do 14 dnů</strong> platí i o Black Friday — na akční zboží koupené online se nic nemění.</li>
            </ul>

            <h2>Kde budeme slevy sledovat</h2>
            <p>Na KupónMatu vedeme stránku ke každému obchodu, u kterého sledujeme slevové kódy a akce. Jakmile obchody vyhlásí konkrétní Black Friday nabídky, objeví se na jejich stránkách i tady. <strong>Žádné slevy si nevymýšlíme</strong> — dokud obchod akci nevyhlásí, žádné číslo tu neuvidíte.</p>
            `;
  if (stores.length) {
    h += '                        <div class="km-cat-stores-list" style="margin:14px 0 6px;">\n';
    for (const s of stores) h += `                                    <a href="${esc_url(s.url)}" class="km-cat-store-chip">${esc_html(s.label)}</a>\n`;
    h += `                            </div>
            <p class="km-store-cat-links"><a href="${esc_url(get_permalink(542))}">Zobrazit všechny obchody →</a></p>
            `;
  }
  if (cats.length) {
    h += `
                        <h2>Black Friday podle kategorií</h2>
            <p>Slevy se o Black Friday netýkají jen elektroniky. Tady jsou kategorie, ve kterých u nás najdete nejvíc nabídek po celý rok — v listopadu se do nich promítnou i Black Friday akce:</p>
            <div class="km-cat-stores-list" style="margin:14px 0;">
`;
    for (const c of cats) h += `                                    <a href="${esc_url(get_term_link(c))}" class="km-cat-store-chip">${esc_html(c.name)}</a>\n`;
    h += '                            </div>\n            ';
  }
  h += `
            <h2>Black Friday, Cyber Monday a Singles Day — jaký je rozdíl</h2>
            <p><strong>Black Friday</strong> je původem americký nákupní pátek po Díkůvzdání a dnes zahrnuje prakticky všechny obory. <strong>Cyber Monday</strong> následující pondělí cílil původně na elektroniku a online nákupy, dnes se rozdíl stírá. <strong>Singles Day</strong> (11. 11.) přišel z Číny a v Česku ho využívají hlavně e-shopy s čínským zbožím jako rozjezd listopadové slevové vlny.</p>
        </div>

        `;
  const faq = [
    { q: `Kdy je Black Friday ${year}?`, a: `Black Friday ${year} připadá na ${km_bf_cs_date(bf)}. Datum není pevné — jde vždy o pátek po americkém Díkůvzdání, tedy po čtvrtém čtvrtku v listopadu. Cyber Monday následuje ${km_bf_cs_date(cm)}.` },
    { q: 'Jak dlouho Black Friday slevy trvají?', a: 'Samotný Black Friday je jeden den, ale většina českých e-shopů akce spouští dřív pod názvem Black Week nebo Black Month a část nabídek dobíhá ještě po Cyber Monday. Konkrétní termín i délku akce určuje každý obchod sám.' },
    { q: 'Jak poznám, že je sleva o Black Friday skutečná?', a: 'Od ledna 2023 musí obchodník u slevy uvést nejnižší cenu, za kterou zboží nabízel v předchozích 30 dnech. Pokud tenhle údaj chybí nebo je sleva počítaná z doporučené ceny výrobce, ověřte si cenu ve srovnávači. U dražšího zboží pomáhá sledovat cenu už několik týdnů předem.' },
    { q: 'Můžu o Black Friday vrátit zboží koupené online?', a: 'Ano. Právo odstoupit od smlouvy do 14 dnů od převzetí platí u nákupů na dálku i pro akční zboží. Black Friday na tom nic nemění. U zboží koupeného v kamenné prodejně se toto právo neuplatňuje, tam záleží na podmínkách obchodu.' },
    { q: 'Jaký je rozdíl mezi Black Friday a Cyber Monday?', a: `Black Friday (${km_bf_cs_date(bf)}) je nákupní pátek po Díkůvzdání a týká se všech oborů. Cyber Monday (${km_bf_cs_date(cm)}) se původně zaměřoval na elektroniku a online nákupy, dnes se ale rozdíl mezi nimi do velké míry stírá.` },
  ];
  h += '<div class="km-store-faq">\n            <h2>Časté otázky o Black Friday</h2>\n            <div class="km-faq">\n';
  for (const q of faq) h += `                            <div class="km-faq-item">\n                    <h3>${esc_html(q.q)}</h3>\n                    <p>${esc_html(q.a)}</p>\n                </div>\n`;
  h += '                        </div>\n        </div>\n\n    </div>\n</main>\n\n';
  const url = get_permalink(p);
  h += `\n<script type="application/ld+json">${jsonUnescaped({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Domů', item: `${SITE}/` }, { '@type': 'ListItem', position: 2, name: `Black Friday ${year}`, item: url }] })}</script>\n`;
  h += `\n<script type="application/ld+json">${jsonUnescaped({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) })}</script>\n`;

  // SEO (kuponmat_seo_bf_hub_title / _description)
  const dj = (ts: number) => date_i18n('j. n.', ts);
  let title = `Black Friday ${year} — kdy je a kde hledat slevy | KupónMat`;
  for (const v of [`Kdy je Black Friday ${year}? Pátek ${dj(bf)} a slevy | KupónMat`, `Kdy je Black Friday ${year}? Pátek ${dj(bf)}`]) if (mb_strlen(v) <= 62) { title = v; break; }
  const desc = kuponmat_seo_trim_desc(`Kdy je Black Friday ${year}? Pátek ${dj(bf)}, Cyber Monday ${dj(cm)} – co už obchody oznámily (Datart a další), jak poznat skutečnou slevu a na co si dát pozor.`);
  return { ctx: pageCtx(p, 'page-tpl_blackfriday', { title, description: desc, hreflang: kuponmat_hreflang('/black-friday/') }), main: h };
}
