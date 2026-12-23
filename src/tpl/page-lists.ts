/**
 * Simple hub page templates: page-tpl_categories.php (/kategorie/), page-tpl_nove.php (/nove-obchody/),
 * page-tpl_best.php (/nejlepsi-slevy/), page-tpl_doprava.php (/doprava-zdarma/).
 * Data helpers from includes/redesign.php: kuponmat_v2_best_deals (~1013), kuponmat_v2_free_shipping_rows (~961).
 */
import { db, type Post } from '../wp/db';
import type { PageCtx } from '../wp/chrome';
import { SITE, esc_html, esc_url, get_term, get_term_link, get_term_meta, number_format, phpDate, time } from '../wp/wp';
import { kuponmat_cs_plural, kuponmat_v2_breadcrumbs } from '../wp/theme';
import { setLoopContext } from './coupon-item';
import { kuponmat_coupon_is_expired, kuponmat_discount_is_conditional, kuponmat_store_display_name, post_terms } from './store-helpers';
import { collate, kuponmat_cs_month_nom, kuponmat_v2_newest_stores, kuponmat_v2_render_coupon_rows, storeCard } from './hub-common';
import { pageCtx } from './hub-page';
import { rmPostDescription, rmPostTitle } from './rankmath';

const NBSP = '\u00a0';

/* ---------- /kategorie/ ---------- */
export function renderCategories(p: Post): { ctx: PageCtx; main: string } {
  const cats = db().terms.filter((t) => t.tax === 'coupon-category' && t.parent === 0 && t.count > 0)
    .sort((a, b) => collate(a.name, b.name) || a.id - b.id);
  let h = `<main>
    <div class="km-container">

        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Všechny kategorie', '']])}
        <div class="km-section" style="padding-top:4px">
            <div class="km-section-header">
                <h1 class="km-page-title">Všechny kategorie</h1>
            </div>

                        <div class="km-category-grid">
`;
  for (const c of cats) {
    if (String(get_term_meta(c.id, 'category_hide') ?? '') === '1') continue;
    h += `                                <a href="${esc_url(get_term_link(c))}" class="km-category-card">
                    <span class="cat-name">${esc_html(c.name)}</span>
                    <span class="cat-count">${esc_html(c.count)}</span>
                </a>
`;
  }
  h += `                            </div>
                    </div>

    </div>
</main>
`;
  const d = String(p.meta.rank_math_description ?? '').trim() ? rmPostDescription(p)
    : 'Procházejte slevové kódy a kupóny podle kategorií. Vyberte si módu, elektroniku, cestování, služby, kosmetiku, bydlení a další oblasti.';
  return { ctx: pageCtx(p, 'page-tpl_categories', { title: rmPostTitle(p), description: d }), main: h };
}

/* ---------- /nove-obchody/ ---------- */
export function renderNove(p: Post): { ctx: PageCtx; main: string } {
  let h = `<main>
    <div class="km-container">
        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Nové obchody', '']])}
        <h1 class="km-page-title">Nové obchody se slevami a kupóny</h1>
        <p class="km-intro-text">Nejnověji přidané e-shopy na KupónMatu. U každého najdete ověřené trvalé nabídky z jeho webu (doprava zdarma od částky, vrácení zboží, věrnostní programy, výprodej) a údaje o provozovateli, dopravě a platbě. Seznam je řazený od nejnovějších.</p>

`;
  const stores = kuponmat_v2_newest_stores(300);
  if (stores.length) {
    h += '                <div class="km-store-grid">\n';
    for (const s of stores) h += storeCard(s, ['nabídka', 'nabídky', 'nabídek'], '                        ');
    h += '                    </div>\n        \n';
  }
  h += `        <p class="km-intro-text"><a href="${SITE}/obchody/">Všechny obchody od A do Ž &rsaquo;</a></p>
    </div>
</main>
`;
  return { ctx: pageCtx(p, 'page-tpl_nove', { title: rmPostTitle(p), description: rmPostDescription(p) }), main: h };
}

/* ---------- /nejlepsi-slevy/ ---------- */
export interface BestDeal { id: number; pct: number; store: number }
let _best: BestDeal[] | null = null;
/** kuponmat_v2_best_deals(30) */
export function kuponmat_v2_best_deals(limit = 30): BestDeal[] {
  if (_best) return _best.slice(0, limit);
  const cand: { id: number; pct: number }[] = [];
  for (const p of db().postsByType.get('coupon') || []) {
    if (p.status !== 'publish' || !/[0-9]+ ?%/.test(p.title)) continue;
    const m = [...p.title.matchAll(/(\d{1,2})\s*%/gu)];
    if (!m.length) continue;
    const pct = Math.max(...m.map((x) => Number(x[1])));
    if (pct < 10 || pct > 90) continue;
    if (kuponmat_discount_is_conditional(p.title)) continue;
    if (!/slev|sleva|zlev|cashback|bonus|kód|kod|akce/iu.test(p.title)) continue;
    if (/banner|rozhraní programu|letní výprodej|letní slevy|sexshop|erotick/iu.test(p.title)) continue;
    cand.push({ id: p.id, pct });
  }
  cand.sort((a, b) => b.pct - a.pct || a.id - b.id);
  const out: BestDeal[] = []; const per = new Map<number, number>();
  for (const x of cand) {
    if (out.length >= 30) break;
    if (kuponmat_coupon_is_expired(x.id)) continue;
    const t = post_terms(x.id, 'coupon-store');
    if (!t.length) continue;
    const sid = t[0].id;
    if ((per.get(sid) || 0) >= 2) continue;
    per.set(sid, (per.get(sid) || 0) + 1);
    out.push({ id: x.id, pct: x.pct, store: sid });
  }
  _best = out;
  return out.slice(0, limit);
}
export function renderBest(p: Post): { ctx: PageCtx; main: string } {
  setLoopContext({ isStoreTax: false, requestUri: '/nejlepsi-slevy/' });
  const deals = kuponmat_v2_best_deals(30);
  const ids = deals.map((d) => d.id);
  const nStores = new Set(deals.map((d) => d.store)).size;
  let h = `<main>
    <div class="km-container">
        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Nejlepší slevy', '']])}
        <div class="km-letak-obchod-header">
            <h1>Nejlepší slevy a akce${deals.length ? `: až −${deals[0].pct} %` : ''}</h1>
            <p class="km-store-intro">Žebříček ${deals.length} aktuálních nabídek s nejvyšší uvedenou slevou z ${nStores} e-shopů. U „až X %" platí sleva jen pro vybrané zboží — podmínky jsou u každé nabídky. Seznam se průběžně obnovuje podle nabídek obchodů.</p>
        </div>
        <section class="km-section">
`;
  if (ids.length) h += `                        <div class="km-coupon-list">\n                ${kuponmat_v2_render_coupon_rows(ids)}            </div>\n            `;
  else h += '<p class="km-letak-prazdny">Právě teď nemáme žádné nabídky pro žebříček.</p>';
  h += `        </section>
        <p class="km-letak-fakta">Další přehledy: <a href="${SITE}/doprava-zdarma/">e-shopy s dopravou zdarma</a>, <a href="${SITE}/letaky/">akční letáky</a>, <a href="${SITE}/black-friday/">Black Friday</a>.</p>
    </div>
</main>
`;
  const max = deals.length ? deals[0].pct : 0;
  const title = max ? `Nejlepší slevy: až −${max} % u ${nStores} obchodů | ${kuponmat_cs_month_nom()}` : `Nejlepší slevy a akce | ${kuponmat_cs_month_nom()}`;
  const desc = 'Žebříček nejvyšších aktuálních slev z e-shopů: nabídky s nejvyšším uvedeným procentem, max. dvě na obchod. Údaje z nabídek obchodů, před nákupem je ověřte.';
  return { ctx: pageCtx(p, 'page-tpl_best', { title, description: desc }), main: h };
}

/* ---------- /doprava-zdarma/ ---------- */
export interface ShipRow { term_id: number; from: number | null; cond: boolean; title: string; post: number }
let _ship: ShipRow[] | null = null;
/** kuponmat_v2_free_shipping_rows(). Row order without ORDER BY = InnoDB primary-key scan (ID ASC; matched the snapshot
 * better than post_date order). Live caches the result 12 h (transient), so ties can differ from a fresh export. */
export function kuponmat_v2_free_shipping_rows(): ShipRow[] {
  if (_ship) return _ship;
  const rows = (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish' && /oprava zdarma|oštovné zdarma|opravné zdarma/i.test(p.title))
    .sort((a, b) => a.id - b.id).slice(0, 4000);
  const best = new Map<number, ShipRow & { rank: number }>();
  for (const r of rows) {
    if (kuponmat_coupon_is_expired(r)) continue;
    const terms = post_terms(r.id, 'coupon-store');
    if (!terms.length) continue;
    const t = terms[0];
    let from: number | null = null;
    const m = r.title.match(/(?:nad|od)\s+((?:\d[\d\s\u00a0.]*))\s*(?:Kč|CZK|,-)/iu);
    if (m) { from = Number(m[1].replace(/\D/g, '')); if (from <= 0 || from > 100000) from = null; }
    const free = from === null && /bez omezení|bez minim|ke všem objednávkám|na všechny|na vše|po (?:celé )?(?:české republice|čr)|vždy/iu.test(r.title);
    const rank = from !== null ? from : free ? 0 : 999999;
    const cur = best.get(t.id);
    if (!cur || rank < cur.rank) best.set(t.id, { rank, term_id: t.id, from, cond: from === null && !free, title: r.title, post: r.id });
  }
  const list = [...best.values()].sort((a, b) => a.rank - b.rank);
  _ship = list.filter((b) => get_term(b.term_id)).map(({ term_id, from, cond, title, post }) => ({ term_id, from, cond, title, post }));
  return _ship;
}
export function renderDoprava(p: Post): { ctx: PageCtx; main: string } {
  const rows = kuponmat_v2_free_shipping_rows();
  const buckets: [string, (r: ShipRow) => boolean][] = [
    ['Doprava zdarma bez minimální částky', (r) => r.from === null && !r.cond],
    ['Doprava zdarma do 1 000 Kč', (r) => r.from !== null && r.from <= 1000],
    ['Doprava zdarma od 1 001 do 2 000 Kč', (r) => r.from !== null && r.from > 1000 && r.from <= 2000],
    ['Doprava zdarma nad 2 000 Kč', (r) => r.from !== null && r.from > 2000],
    ['Doprava zdarma za určitých podmínek (výdejní místa, členství, vybrané produkty)', (r) => r.from === null && r.cond],
  ];
  let min: number | null = null;
  for (const r of rows) if (r.from !== null && (min === null || r.from < min)) min = r.from;
  let h = `<main>
    <div class="km-container">
        ${kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Doprava zdarma', '']])}
        <div class="km-letak-obchod-header">
            <h1>Eshopy s dopravou zdarma</h1>
            <p class="km-store-intro">Přehled ${rows.length} e-shopů, které mají dopravu zdarma, seřazený podle nejnižší hranice objednávky${min ? ` (od ${esc_html(number_format(min, 0, ',', NBSP))}&nbsp;Kč)` : ''}. Údaje berou z aktuálních nabídek obchodů; hranice se mohou měnit, vždy je ověřte v košíku.</p>
        </div>
`;
  for (const [label, fn] of buckets) {
    const part = rows.filter(fn);
    if (!part.length) continue;
    h += `                <section class="km-section">
            <div class="km-section-header"><h2>${esc_html(label)} <span class="km-coupon-group-count">(${part.length})</span></h2></div>
            <div class="km-akce-tabulka-wrap">
            <table class="km-akce-tabulka">
                <thead><tr><th>Obchod</th><th>Doprava zdarma od</th><th>Nabídka</th></tr></thead>
                <tbody>
`;
    for (const r of part) {
      const t = get_term(r.term_id);
      if (!t) continue;
      const od = r.from !== null ? esc_html(number_format(r.from, 0, ',', NBSP) + NBSP + 'Kč') : r.cond ? 'podle nabídky' : 'bez minima';
      h += `                                    <tr>
                        <td data-l="Obchod"><a href="${esc_url(get_term_link(t))}"><strong>${esc_html(kuponmat_store_display_name(t))}</strong></a></td>
                        <td data-l="Od">${od}</td>
                        <td data-l="Nabídka">${esc_html(r.title)}</td>
                    </tr>
`;
    }
    h += `                                </tbody>
            </table>
            </div>
        </section>
`;
  }
  h += `                <p class="km-letak-fakta">Přehled se obnovuje automaticky podle nabídek obchodů na KupónMatu. U každého obchodu najdete na jeho stránce další slevy a kupóny.</p>
    </div>
</main>
`;
  // date('Y') without timezone shift (UTC), month from current_time()
  const title = `Eshopy s dopravou zdarma: přehled hranic | ${kuponmat_cs_month_nom()} ${phpDate('Y', time(), { tz: 'UTC' })}`;
  const desc = `Přehled ${rows.length} e-shopů s dopravou zdarma a minimální hodnotou objednávky. Řazeno od nejnižší hranice, každý údaj z aktuální nabídky obchodu.`;
  return { ctx: pageCtx(p, 'page-tpl_doprava', { title, description: desc }), main: h };
}
void kuponmat_cs_plural;
