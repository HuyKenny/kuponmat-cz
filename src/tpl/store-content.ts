/**
 * Store page text blocks: intro, FAQ, top categories, related stores, rich content generator, data sections,
 * offer overview (includes/store-content.php), articles, money alternatives, Christmas delivery box, SK/PL twin link,
 * schema graph. Ports of functions.php / includes/*.php — PHP names kept, comments say where the PHP lives.
 */
import { db, type Post, type Term } from '../wp/db';
import {
  SITE, esc_attr, esc_html, esc_url, get_option, get_permalink, get_term_link, get_term_meta, home_url, mb_strlen, mb_substr,
  number_format_i18n, time, wp_get_attachment_image_src, wp_strip_all_tags, crc32,
} from '../wp/wp';
import { kuponmat_cs_plural } from '../wp/theme';
import {
  arsortKeys, displayTerm, km_get_the_title, kuponmat_clean_coupon_title, kuponmat_coupon_is_expired, kuponmat_cs_date, kuponmat_cs_list,
  kuponmat_cs_month_loc, kuponmat_cs_month_low, kuponmat_max_discount, kuponmat_money_data, kuponmat_money_is_joined, kuponmat_store_brand_alias,
  kuponmat_store_display_name, kuponmat_store_facts, kuponmat_store_is_service, kuponmat_store_kind, kuponmat_store_stats, kuponmat_v2_coupon_type,
  kuponmat_v2_days_left, kuponmat_v2_dm, kuponmat_v2_expire_ts, kuponmat_v2_verified_dm, localDate, post_terms, termCouponPosts, the_content,
} from './store-helpers';
import { kuponmat_v2_coupon_value } from './coupon-item';
import { kuponmat_hreflang_alts } from './store-hreflang';

const memo = <T>(m: Map<any, T>, k: any, f: () => T): T => { if (m.has(k)) return m.get(k)!; const v = f(); m.set(k, v); return v; };
const ucfirstPhp = (s: string) => (s && /^[a-z]/.test(s) ? s[0].toUpperCase() + s.slice(1) : s); // PHP ucfirst: ASCII only
// sprintf with positional args must not consume sequentially; handle both styles explicitly
function fmt(f: string, ...a: (string | number)[]): string {
  let i = 0;
  return f.replace(/%(?:(\d+)\$)?([sd%])/g, (_m, pos: string | undefined, t: string) => {
    if (t === '%') return '%';
    const v = pos ? a[Number(pos) - 1] : a[i++];
    return t === 'd' ? String(Math.trunc(Number(v))) : String(v);
  });
}

/* ---------------------------------------------------------------- intro (functions.php kuponmat_store_intro) */
export function kuponmat_store_intro(store: Term): string {
  const name = store.name;
  const date = kuponmat_cs_date();
  const stats = kuponmat_store_stats(store.id);
  const count = stats.count;
  const disc = stats.max ?? kuponmat_max_discount(store.id);
  const isService = kuponmat_store_is_service(store);
  const codes = stats.codes;
  let intro: string;
  if (count > 0) {
    if (isService) intro = fmt('Máme pro vás %d %s pro %s.', count, kuponmat_cs_plural(count, 'ověřenou nabídku', 'ověřené nabídky', 'ověřených nabídek'), name);
    else if (codes === 0) intro = fmt('Máme pro vás %d %s do %s.', count, kuponmat_cs_plural(count, 'ověřenou akci', 'ověřené akce', 'ověřených akcí'), name);
    else intro = fmt('Máme pro vás %d %s do %s.', count, kuponmat_cs_plural(count, 'ověřený slevový kód', 'ověřené slevové kódy', 'ověřených slevových kódů'), name);
  } else {
    intro = isService
      ? fmt('Sledujeme aktuální nabídky a kupóny pro %s a hned jak budou dostupné, najdete je tady.', name)
      : fmt('Sledujeme slevové kódy a kupóny do %s a hned jak budou dostupné, najdete je tady.', name);
  }
  if (disc > 0) intro += fmt(' Aktuálně nejvyšší sleva až %d %%.', disc);
  if (isService) intro += ' Nabídku si vždy ověřte přímo u poskytovatele před sjednáním, rezervací nebo aktivací služby. Naposledy ověřeno ' + date + '.';
  else if (count > 0 && codes === 0) intro += ' Sleva se aktivuje proklikem, žádný kód zadávat nemusíte. Naposledy ověřeno ' + date + '.';
  else intro += ' Kód stačí zkopírovat a vložit v košíku při dokončení objednávky. Naposledy ověřeno ' + date + '.';
  return intro;
}

/* ---------------------------------------------------------------- store-content.php */
export interface LiveOffer { id: number; title: string; value: string; kind: string; ts: number; days: number | null }
export function kuponmat_store_live_offers(store: Term, limit = 40): LiveOffer[] {
  const now = time();
  const rows: LiveOffer[] = [];
  for (const p of termCouponPosts(store.id).slice(0, limit)) {
    const ts = kuponmat_v2_expire_ts(p);
    if (ts && ts <= now) continue;
    if (!ts && kuponmat_coupon_is_expired(p)) continue;
    const title = kuponmat_clean_coupon_title(km_get_the_title(p));
    const type = kuponmat_v2_coupon_type(p);
    const v = kuponmat_v2_coupon_value(title, type);
    rows.push({ id: p.id, title, value: v.kind !== 'type' ? v.big : '—', kind: type === 1 ? 'Kód' : 'Akce', ts, days: ts ? kuponmat_v2_days_left(ts) : null });
  }
  return rows.sort((a, b) => (a.ts && b.ts ? a.ts - b.ts : a.ts ? -1 : b.ts ? 1 : 0));
}
export function kuponmat_store_expiry_phrase(ts: number, days: number | null): string {
  if (!ts) return 'bez data konce';
  const d = kuponmat_v2_dm(ts);
  const n = Number(days);
  if (n <= 0) return 'dnes končí';
  if (n === 1) return 'do ' + d + ' (zítra končí)';
  if (n <= 7) return 'do ' + d + ' (zbývají ' + n + ' ' + kuponmat_cs_plural(n, 'den', 'dny', 'dní') + ')';
  return 'do ' + d;
}
export function kuponmat_store_offer_overview(store: Term): string {
  const rows = kuponmat_store_live_offers(store);
  let out = '';
  if (rows.length >= 2) {
    const name = kuponmat_store_display_name(store);
    const shown = rows.slice(0, 8);
    out += '<h2>Přehled aktuálních nabídek ' + esc_html(name) + '</h2>';
    out += '<div class="km-offer-table-wrap"><table class="km-offer-table">';
    out += '<caption class="screen-reader-text">Aktuální nabídky ' + esc_html(name) + ' s platností</caption>';
    out += '<thead><tr><th scope="col">Nabídka</th><th scope="col">Sleva</th><th scope="col">Typ</th><th scope="col">Platnost</th></tr></thead><tbody>';
    for (const r of shown) {
      const title = mb_strlen(r.title) > 90 ? mb_substr(r.title, 0, 88) + '…' : r.title;
      out += '<tr><td data-label="Nabídka">' + esc_html(title) + '</td>'
        + '<td data-label="Sleva">' + esc_html(r.value) + '</td>'
        + '<td data-label="Typ">' + esc_html(r.kind) + '</td>'
        + '<td data-label="Platnost">' + esc_html(kuponmat_store_expiry_phrase(r.ts, r.days)) + '</td></tr>';
    }
    out += '</tbody></table></div>';
    const bits: string[] = [];
    const soon = rows.find((r) => r.ts);
    if (soon) bits.push(fmt('Nejdřív končí nabídka „%s“ — %s.', esc_html(soon.title), esc_html(kuponmat_store_expiry_phrase(soon.ts, soon.days))));
    else bits.push('U žádné z nabídek obchod neuvádí datum konce, proto jejich platnost průběžně ověřujeme sami.');
    const ver = kuponmat_v2_verified_dm();
    if (ver !== '') bits.push('Seznam nabídek jsme naposledy porovnali s obchodem ' + esc_html(ver) + '.');
    if (rows.length > shown.length) {
      const n = rows.length - shown.length;
      bits.push(fmt('Dalších %d %s najdete v seznamu výše.', n, kuponmat_cs_plural(n, 'nabídku', 'nabídky', 'nabídek')));
    }
    out += '<p>' + bits.join(' ') + '</p>';
  }
  return out;
}

/* ---------------------------------------------------------------- redesign.php kuponmat_v2_free_shipping_rows */
interface FreeShipRow { term_id: number; from: number | null; cond: boolean; title: string; post: number }
let _fs: FreeShipRow[] | null = null;
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function kuponmat_v2_free_shipping_rows(): FreeShipRow[] {
  if (_fs) return _fs;
  // SQL LIKE under utf8mb4_unicode_ci = case- and accent-insensitive; no ORDER BY → primary key order
  const rows = db().posts.filter((p) => p.type === 'coupon' && p.status === 'publish')
    .filter((p) => { const t = fold(p.title); return t.includes('oprava zdarma') || t.includes('ostovne zdarma') || t.includes('opravne zdarma'); })
    .sort((a, b) => a.id - b.id).slice(0, 4000);
  const best = new Map<number, FreeShipRow & { rank: number }>();
  for (const r of rows) {
    if (kuponmat_coupon_is_expired(r)) continue;
    const terms = post_terms(r.id, 'coupon-store');
    if (!terms.length) continue;
    const t = terms[0];
    let from: number | null = null;
    const m = r.title.match(/(?:nad|od)\s+((?:\d[\d\s\u00a0.]*))\s*(?:Kč|CZK|,-)/iu);
    if (m) { from = Number(m[1].replace(/\D/g, '')) || 0; if (from <= 0 || from > 100000) from = null; }
    const free = from === null && /bez omezení|bez minim|ke všem objednávkám|na všechny|na vše|po (?:celé )?(?:české republice|čr)|vždy/iu.test(r.title);
    const rank = from !== null ? from : free ? 0 : 999999;
    const cur = best.get(t.id);
    if (!cur || rank < cur.rank) best.set(t.id, { rank, term_id: t.id, from, cond: from === null && !free, title: r.title, post: r.id });
  }
  _fs = [...best.values()].sort((a, b) => a.rank - b.rank).map(({ rank: _r, ...x }) => x);
  return _fs;
}

/* ---------------------------------------------------------------- FAQ (functions.php kuponmat_store_faq) */
export interface FaqItem { q: string; a: string }
export function kuponmat_store_faq(store: Term): FaqItem[] {
  const name = kuponmat_store_display_name(store);
  const stats = kuponmat_store_stats(store.id);
  const { count, codes, max, max_czk } = stats;
  const freeShip = stats.free_ship;
  const faq: FaqItem[] = [];
  const isService = kuponmat_store_is_service(store);
  if (kuponmat_store_kind(store) === 'casino') {
    faq.push({ q: fmt('Jaké bonusy má %s právě teď?', name), a: count > 0
      ? fmt('Aktuálně evidujeme %d %s %s; u každého je uvedena platnost. Seznam se obnovuje denně.', count, kuponmat_cs_plural(count, 'bonus', 'bonusy', 'bonusů'), name)
      : fmt('Teď pro %s nemáme žádný platný bonus. Seznam se obnovuje denně.', name) });
    faq.push({ q: fmt('Jak získat bonus %s?', name), a: 'Bonus se aktivuje přes tlačítko u nabídky na webu provozovatele. Část bonusů je jen pro nové hráče nebo po ověření účtu; přesné podmínky (sázkový obrat, maximální výhra, platnost) stanovuje provozovatel.' });
    faq.push({ q: 'Od kolika let lze hrát?', a: 'Hrát smíte jen od 18 let. Hazardní hra může způsobit závislost — hrajte zodpovědně a jen za peníze, které si můžete dovolit prohrát; pomoc nabízí hazardni-hrani.cz.' });
    return faq;
  }
  const extraRaw = get_term_meta(store.id, 'km_faq_extra');
  if (extraRaw) {
    let extra: any = null;
    try { extra = typeof extraRaw === 'string' ? JSON.parse(extraRaw) : extraRaw; } catch { extra = null; }
    if (extra && typeof extra === 'object') {
      for (const item of Object.values(extra) as any[]) {
        if (item && item.q && item.a) faq.push({ q: String(item.q), a: String(item.a) });
      }
    }
  }
  let a1: string;
  if (count > 0) {
    if (isService) a1 = 'Ano. Aktuálně pro ' + name + ' evidujeme ' + count + ' aktivních nabídek nebo kupónů. Před využitím si vždy ověřte přesné podmínky přímo u poskytovatele.';
    else if (codes === 0) a1 = 'Ne, ' + name + ' aktuálně žádný slevový kód nemá. Evidujeme ' + count + ' ' + kuponmat_cs_plural(count, 'nabídku', 'nabídky', 'nabídek') + ' bez kódu: výhoda se uplatní po prokliku na web obchodu a nic se nezadává.';
    else {
      a1 = 'Ano. Aktuálně pro ' + name + ' evidujeme ' + count + ' aktivních slevových kódů a kupónů, z toho ' + codes + ' přímo s kódem.';
      if (max > 0) a1 += ' Nejvyšší aktuální sleva dosahuje až ' + max + ' %.';
      a1 += ' Seznam průběžně aktualizujeme, takže najdete vždy ty platné.';
    }
  } else {
    a1 = isService
      ? 'Momentálně pro ' + name + ' neevidujeme aktivní nabídku, ale stránku pravidelně kontrolujeme a novou možnost přidáme hned, jak bude dostupná.'
      : 'Momentálně pro ' + name + ' neevidujeme aktivní slevový kód, ale nabídky pravidelně kontrolujeme a nové kódy přidáme hned, jak budou dostupné.';
  }
  faq.push({ q: isService ? 'Má ' + name + ' aktuální nabídku?' : 'Má ' + name + ' slevový kód?', a: a1 });
  const alias = kuponmat_store_brand_alias(store);
  if (alias !== '') faq[faq.length - 1].q = isService ? 'Má ' + alias + ' (' + name + ') aktuální nabídku?' : 'Má ' + alias + ' (' + name + ') slevový kód?';
  if (isService) {
    faq.push({ q: 'Jak využiju nabídku ' + name + '?', a: 'Vyberte nabídku výše a pokračujte přes ověřený proklik. Pokud je dostupný kód, zkopírujte ho a ověřte přímo u poskytovatele při sjednání, rezervaci nebo aktivaci služby.' });
  } else {
    faq.push(codes === 0
      ? { q: 'Jak využiju nabídky ' + name + '?', a: 'Vyberte nabídku výše a klikněte na ni. Otevře se ' + name + ' a podmínky akce si ověřte přímo tam, žádný kód se nezadává.' }
      : { q: 'Jak uplatním slevový kód v ' + name + '?', a: 'Vyberte si kupón výše a klikněte na tlačítko pro zobrazení kódu. Kód si zkopírujte, přejděte do e-shopu ' + name + ' a při dokončení objednávky ho vložte do pole „Slevový kód" nebo „Promo kód". Sleva se automaticky odečte z ceny.' });
  }
  let a3 = '';
  if (isService) {
    a3 = 'U služeb rozhodují přesné podmínky, rozsah, tarif, termín nebo typ produktu. Před využitím nabídky si proto vždy zkontrolujte finální parametry přímo na webu poskytovatele.';
  } else {
    if (max > 0 && max_czk > 0) a3 = 'Nejvyšší aktuální sleva je až ' + max + ' %, mezi nabídkami je i sleva až ' + max_czk + ' Kč. ';
    else if (max > 0) a3 = 'Nejvyšší aktuální sleva dosahuje až ' + max + ' %. ';
    else if (max_czk > 0) a3 = 'Nejvyšší aktuální sleva dosahuje až ' + max_czk + ' Kč. ';
    a3 += 'Výše úspory závisí na konkrétní akci — doporučujeme porovnat všechny aktuální kupóny ' + name + ' a vybrat ten nejvýhodnější pro váš nákup.';
  }
  faq.push({ q: isService ? 'Na co si dát pozor u ' + name + '?' : 'Kolik můžu v ' + name + ' ušetřit?', a: a3 });
  const extraHasShip = faq.some((f) => /doprav|poštovn/iu.test(f.q));
  if (!isService && freeShip && !extraHasShip) {
    let shipA = 'Ano — mezi aktuálními nabídkami ' + name + ' je i kupón nebo akce na dopravu zdarma. Podmínky (například minimální hodnota objednávky) najdete u konkrétní nabídky výše.';
    for (const fs of kuponmat_v2_free_shipping_rows()) {
      if (fs.term_id !== store.id) continue;
      if (fs.from) shipA = 'Ano. ' + name + ' má dopravu zdarma při nákupu nad ' + number_format_i18n(fs.from) + ' Kč (nabídka „' + wp_strip_all_tags(fs.title) + '“). Hranice se při akcích mění — aktuální podmínky najdete u nabídky výše a v košíku e-shopu.';
      else if (!fs.cond) shipA = 'Ano. ' + name + ' nabízí dopravu zdarma bez minimální hodnoty objednávky (nabídka „' + wp_strip_all_tags(fs.title) + '“). Podmínky si ověřte u nabídky výše.';
      else shipA = 'Ano, za podmínek uvedených u nabídky „' + wp_strip_all_tags(fs.title) + '“ výše. Podmínky (způsob dopravy, minimální částka nebo období akce) si ověřte v košíku e-shopu.';
      break;
    }
    faq.push({ q: 'Má ' + name + ' dopravu zdarma?', a: shipA });
  }
  if (count >= 2) {
    const live = kuponmat_store_live_offers(store, 40);
    if (live.length >= 2) {
      const soon = live.find((lo) => lo.ts) ?? null;
      const ver = kuponmat_v2_verified_dm();
      let aValid = soon
        ? 'Nejdřív končí nabídka „' + soon.title + '“ — ' + kuponmat_store_expiry_phrase(soon.ts, soon.days) + '. U ostatních nabídek obchod datum konce neuvádí, proto jejich platnost průběžně ověřujeme.'
        : 'U aktuálních nabídek ' + name + ' obchod datum konce neuvádí, proto jejich platnost průběžně ověřujeme sami.';
      if (ver !== '') aValid += ' Seznam jsme naposledy porovnali s obchodem ' + ver + '.';
      faq.push({ q: 'Do kdy platí kupóny ' + name + '?', a: aValid });
    }
  }
  faq.push({
    q: 'Jak často přidáváte nové kódy pro ' + name + '?',
    a: isService
      ? 'Nabídky ' + name + ' kontrolujeme a aktualizujeme pravidelně. Stránku se vyplatí otevřít před sjednáním nebo rezervací, abyste pracovali s aktuálním proklikem.'
      : 'Nabídky ' + name + ' kontrolujeme a aktualizujeme pravidelně, neplatné kódy odebíráme. Stránku proto vyplatí navštívit před každým nákupem, ať máte jistotu aktuální slevy.',
  });
  return faq;
}

/* ---------------------------------------------------------------- categories / related */
export function kuponmat_store_top_categories(store: Term, max = 6): Term[] {
  const counts = new Map<number, number>();
  for (const p of termCouponPosts(store.id).slice(0, 50)) {
    if (kuponmat_coupon_is_expired(p)) continue;
    for (const t of post_terms(p.id, 'coupon-category')) counts.set(t.id, (counts.get(t.id) || 0) + 1);
  }
  return arsortKeys(counts).slice(0, Math.max(1, max)).map((id) => db().termById.get(id)!).filter(Boolean).slice(0, max);
}

/** get_terms(coupon-store, orderby count DESC, hide_empty): MySQL tie order = term_taxonomy scan order (tt id). */
let _byCount: Term[] | null = null;
function storesByCount(): Term[] {
  _byCount ??= db().terms.filter((t) => t.tax === 'coupon-store' && t.count > 0).sort((a, b) => b.count - a.count || a.tt - b.tt);
  return _byCount;
}
let _newest: Term[] | null = null;
function storesNewest(): Term[] {
  _newest ??= db().terms.filter((t) => t.tax === 'coupon-store' && t.count > 0).sort((a, b) => b.id - a.id).slice(0, 400);
  return _newest;
}
const _catPosts = new Map<number, Post[]>();
function catCouponPosts(catId: number): Post[] {
  return memo(_catPosts, catId, () => termCouponPosts(catId));
}
const _rel = new Map<string, Term[]>();
export function kuponmat_store_related(store: Term, count = 24, strict = false): Term[] {
  return memo(_rel, `${store.id}|${count}|${strict}`, () => {
    const bucketOf = (tid: number) => { const b = String(get_term_meta(tid, 'km_store_bucket') || ''); return b !== '' ? b : 'eshop'; };
    const my = bucketOf(store.id);
    const isCasino = my === 'kasina';
    const fits = (tid: number) => { const b = bucketOf(tid); if (isCasino || b === 'kasina') return isCasino && b === 'kasina'; return my === 'eshop' || b === my; };
    const catIds = new Map<number, number>();
    for (const p of termCouponPosts(store.id).slice(0, 50)) for (const t of post_terms(p.id, 'coupon-category')) catIds.set(t.id, (catIds.get(t.id) || 0) + 1);
    const score = new Map<number, number>();
    arsortKeys(catIds).slice(0, 3).forEach((cid, rank) => {
      for (const p of catCouponPosts(cid).slice(0, 120)) {
        for (const s of post_terms(p.id, 'coupon-store')) {
          if (s.id === store.id || !fits(s.id)) continue;
          score.set(s.id, (score.get(s.id) || 0) + (3 - rank));
        }
      }
    });
    for (const [sid, v] of score) { const tt = db().termById.get(sid); if (tt && kuponmat_money_is_joined(tt.slug)) score.set(sid, v * 3); }
    let ids = arsortKeys(score).slice(0, count);
    if (count >= 12) {
      const pool = new Map<number, number>();
      for (const n of storesNewest()) {
        if (n.id === store.id || ids.includes(n.id) || !fits(n.id)) continue;
        const img = get_term_meta(n.id, 'store_image');
        if (!img || String(img) === '0') continue;
        pool.set(n.id, crc32(store.id + '|' + n.id));
      }
      const fresh = [...pool.entries()].map((e, i) => [e, i] as const).sort((a, b) => a[0][1] - b[0][1] || a[1] - b[1]).map((x) => x[0][0]).slice(0, 6);
      if (fresh.length) ids = [...ids.slice(0, Math.max(0, count - fresh.length)), ...fresh];
    }
    if (ids.length < count && my !== 'eshop') {
      const ex = new Set([...ids, store.id]);
      const fill = storesByCount().filter((t) => !ex.has(t.id) && String(get_term_meta(t.id, 'km_store_bucket') || '') === my).slice(0, count - ids.length);
      ids = [...ids, ...fill.map((t) => t.id)];
    }
    if (!strict && my === 'eshop' && ids.length < count) {
      const ex = new Set([...ids, store.id]);
      const fill = storesByCount().filter((t) => !ex.has(t.id)).slice(0, count - ids.length + 10);
      for (const f of fill) { if (ids.length >= count) break; if (bucketOf(f.id) !== 'kasina') ids.push(f.id); }
    }
    return ids.map((id) => displayTerm(id)).filter((t): t is Term => !!t);
  });
}

/* ---------------------------------------------------------------- rich content generator */
const SKIP_HOSTS = ['affiliateport', 'dognet', 'ehub', 'jdoqocy', 'tkqlhce', 'kqzyfj', 'anrdoezrs', 'espoluprace', 'affial', 'cj.com', 'commission', 'tradedoubler', 'awin', 'bit.ly'];
export function kuponmat_store_real_domain(store: Term): string {
  const hosts = new Map<string, number>();
  for (const p of termCouponPosts(store.id).slice(0, 20)) {
    const u = String(p.meta.coupon_url ?? '');
    if (u === '') continue;
    let h = '';
    try { h = new URL(u).hostname; } catch { const m = u.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i); h = m ? m[1] : ''; }
    if (!h) continue;
    h = h.toLocaleLowerCase('cs').replace(/^www\./i, '');
    if (SKIP_HOSTS.some((b) => h.includes(b))) h = '';
    if (h !== '') hosts.set(h, (hosts.get(h) || 0) + 1);
  }
  let out = '';
  const top = arsortKeys(hosts);
  if (top.length) out = top[0];
  if (out === '' && /^([a-z0-9][a-z0-9-]*\.(cz|com|sk|eu|net|org|shop|store|io))$/i.test(store.name.trim())) out = store.name.trim().toLocaleLowerCase('cs');
  return out;
}
const CONTENT_BUCKETS: [string, string][] = [
  ['moda', 'móda|oblečení|obuv|boty|fashion|textil'], ['kosmetika', 'kosmetik|zdraví|výživa|parfém|drogerie|péče'],
  ['elektronika', 'elektronik|spotřebič|mobil|počítač|foto|tv'], ['sport', 'sport|fitness|outdoor|kolo|cyklo'],
  ['dum', 'dům|zahrad|bydlen|nábytek|kuchyň|interiér'], ['deti', 'dětsk|hračk|miminko|kojen'],
  ['potraviny', 'potravin|nápoj|jídlo|víno|káva|delikates'], ['knihy', 'knih|papírnict|hobby|kreativ'], ['zvire', 'zvíř|mazlíč|pet|krmiv'],
];
export function kuponmat_store_content_bucket(store: Term): string {
  if (kuponmat_store_is_service(store)) return kuponmat_store_kind(store);
  const hay = kuponmat_store_stats(store.id).top_cats.join(' ').toLocaleLowerCase('cs');
  for (const [b, re] of CONTENT_BUCKETS) if (new RegExp(re, 'u').test(hay)) return b;
  return 'eshop';
}

export function kuponmat_store_data_sections(store: Term): string {
  const name = kuponmat_store_display_name(store);
  const stats = kuponmat_store_stats(store.id);
  const facts = kuponmat_store_facts(store.id);
  const { codes, deals } = stats;
  const salted = (arr: string[], salt: string) => (arr.length ? arr[crc32(store.slug + '|' + salt) % arr.length] : '');
  let out = kuponmat_store_offer_overview(store);
  const mix: string[] = [];
  if (codes > 0 && deals > 0) {
    mix.push(fmt(salted([
      'Z aktuálních nabídek je %1$d %2$s ke zkopírování a %3$d %4$s, kde se sleva načte samotným přechodem do obchodu.',
      'Nabídky se dělí na %1$d %2$s a %3$d %4$s bez kódu — u těch stačí kliknout a sleva je v košíku.',
      'Momentálně tu najdete %1$d %2$s a k tomu %3$d %4$s, u kterých žádný kód opisovat nemusíte.',
    ], 'mix'), codes, kuponmat_cs_plural(codes, 'kód', 'kódy', 'kódů'), deals, kuponmat_cs_plural(deals, 'akci', 'akce', 'akcí')));
  } else if (codes > 0) {
    mix.push(fmt(salted(['Všech %1$d %2$s tu má vlastní kód, který zkopírujete a vložíte v košíku.', 'Nabídky jsou tu vázané na kód — celkem %1$d %2$s ke zkopírování.'], 'mixc'),
      codes, kuponmat_cs_plural(codes, 'nabídka', 'nabídky', 'nabídek')));
  } else if (deals > 0) {
    mix.push(fmt(salted(['Slevy tu běží bez kódu — u všech %1$d %2$s se zvýhodnění načte samotným přechodem do obchodu.', 'Žádný kód tu opisovat nemusíte: všech %1$d %2$s funguje jako proklik se slevou.'], 'mixd'),
      deals, kuponmat_cs_plural(deals, 'nabídky', 'nabídek', 'nabídek')));
  }
  const pcts = [...new Set(facts.pcts)].sort((a, b) => a - b);
  if (pcts.length >= 2 && pcts[0] < pcts[pcts.length - 1]) {
    mix.push(fmt(salted([
      'Sleva se u jednotlivých akcí pohybuje od %1$d %% do %2$d %%, takže se vyplatí projít celý seznam, ne jen první položku.',
      'Rozsah slev je od %1$d %% po %2$d %% — nejvyšší čísla bývají u výprodejových kategorií.',
      'Jednotlivé nabídky se liší: nejnižší dává %1$d %%, nejvyšší %2$d %%.',
    ], 'range'), pcts[0], pcts[pcts.length - 1]));
  }
  const catsNamed = stats.top_cats.slice(0, 3).map(String).filter(Boolean);
  if (catsNamed.length) {
    mix.push(fmt(salted(['Nabídky spadají hlavně do kategorií %s.', 'Podle zařazení jde především o kategorie %s.', 'Tematicky jsou nabídky nejčastěji z kategorií %s.'], 'cats'), kuponmat_cs_list(catsNamed)));
  }
  if (facts.outlet) {
    mix.push(salted(['Součástí nabídky je i výprodejová sekce, kde bývají nejvyšší slevy na doprodávané zboží.', 'Kromě běžných akcí tu jsou i outletové položky — tam se sleva počítá z původní ceny.'], 'outlet'));
  }
  if (mix.length >= 2) {
    out += '<h2>Jaké slevy u ' + esc_html(name) + ' právě běží</h2>';
    out += '<p>' + mix.join(' ') + '</p>';
  }
  const ship: string[] = [];
  if (facts.free_ship) ship.push(salted(['U části nabídek je doprava zdarma.', 'Mezi akcemi se objevuje i doprava zdarma.'], 'fs'));
  if (facts.thresholds.length) {
    ship.push(fmt(salted(['Některé slevy se aktivují až od určité hodnoty košíku — nejčastěji %s.', 'U některých akcí je podmínkou minimální nákup, obvykle %s.'], 'thr'),
      kuponmat_cs_list(facts.thresholds.slice(0, 2).map((v) => number_format_i18n(v) + ' Kč'))));
  }
  if (facts.pickup.length) {
    ship.push(fmt(salted(['V nabídkách se jmenovitě objevuje doručení přes %s.', 'Z přepravců jsou v akcích zmíněni %s.'], 'pick'), kuponmat_cs_list(facts.pickup.slice(0, 3))));
  }
  if (facts.installments) ship.push('U dražších položek obchod nabízí i platbu na splátky.');
  if (ship.length >= 2) {
    out += '<h2>Doprava a platba u ' + esc_html(name) + '</h2>';
    out += '<p>' + ship.join(' ') + '</p>';
  }
  return out;
}

const WATCH: Record<string, string[]> = {
  moda: ['U oblečení rozhoduje velikostní tabulka konkrétní značky, ne velikost, kterou běžně nosíte.', 'Před nákupem se vyplatí zkontrolovat materiálové složení — u basic kousků rozhoduje podíl bavlny.', 'U obuvi je dobré znát délku chodidla v milimetrech; číslování se mezi značkami liší.', 'Fotky bývají stylizované, takže popis střihu (oversize, slim) říká víc než obrázek.', 'U sezónních kolekcí se velikosti vyprodávají odspodu, takže s populární velikostí je lepší neváhat.', 'Vyplatí se přečíst podmínky výměny — u oblečení jde o nejčastější důvod vracení.'],
  kosmetika: ['U kosmetiky rozhoduje složení a objem balení, ne cena za kus.', 'Vyplatí se zkontrolovat trvanlivost po otevření, zvlášť u větších balení.', 'U aktivních látek je podstatná koncentrace, kterou popis obvykle uvádí.', 'Pokud máte citlivou pleť, projděte složení kvůli parfemaci a alkoholu.', 'Sady bývají výhodnější na jednotku než jednotlivé kusy, pokud produkt používáte pravidelně.', 'U doplňků stravy si všímejte doporučeného dávkování — z něj se dá spočítat, na jak dlouho balení vydrží.'],
  elektronika: ['U elektroniky se vyplatí porovnat záruku a dostupnost servisu, ne jen cenu.', 'Zkontrolujte, co je v balení — u některých zařízení chybí nabíječka nebo kabel.', 'U větších spotřebičů si předem změřte prostor včetně otevírání dvířek.', 'Parametry v popisu jsou důležitější než marketingový název modelu.', 'U baterií a příslušenství hlídejte kompatibilitu s konkrétní generací zařízení.', 'Vyplatí se ověřit, jestli jde o českou distribuci — má vliv na servis a záruku.'],
  sport: ['U sportovního vybavení rozhoduje účel — vybavení na halu a do terénu se liší.', 'Vyplatí se zkontrolovat hmotnostní limity a doporučenou výšku uživatele.', 'U obuvi hlídejte typ podrážky podle povrchu, na kterém budete trénovat.', 'U funkčního prádla je podstatný materiál, protože ovlivňuje odvod potu.', 'Sezónní vybavení bývá nejvýhodnější mimo hlavní sezónu.', 'U vybavení pro děti se vyplatí zvážit rezervu na vyrůstání.'],
  dum: ['U nábytku si předem změřte prostor i průchod dveřmi a schodištěm.', 'Vyplatí se zkontrolovat, jestli je zboží v ceně smontované, nebo v balíku.', 'U textilu do domácnosti rozhoduje gramáž a rozměr po vyprání.', 'U zahradní techniky hlídejte hmotnost — ovlivňuje cenu dopravy víc než rozměr.', 'Materiál a povrchová úprava rozhodují o životnosti víc než design.', 'U větších kusů se vyplatí zkontrolovat podmínky vynesení a montáže.'],
  deti: ['U dětského zboží hlídejte věkové určení, které bývá závazné z bezpečnostních důvodů.', 'U oblečení pro děti se vyplatí kupovat s rezervou na vyrůstání.', 'Vyplatí se zkontrolovat certifikace a materiály, které jdou do kontaktu s pokožkou.', 'U hraček je dobré ověřit, jestli obsahují baterie a jaké.', 'Velikosti dětského oblečení se mezi značkami liší i o dvě čísla.', 'U kočárků a autosedaček rozhoduje kompatibilita s podvozkem a normou.'],
  potraviny: ['U potravin se vyplatí porovnat cenu za kilogram nebo litr, ne za balení.', 'Hlídejte trvanlivost, zvlášť u větších balení a akčních setů.', 'Cena dopravy roste s hmotností, takže jedna větší objednávka vyjde lépe než několik menších.', 'U specialit se vyplatí přečíst původ a složení, ne jen název.', 'U nápojů je podstatné, jestli je cena za kus, nebo za karton.', 'U chlazeného zboží zkontrolujte podmínky přepravy.'],
  knihy: ['U knih se vyplatí ověřit vydání a vazbu — brožovaná a pevná se cenou liší výrazně.', 'U e-knih zkontrolujte formát a to, jestli jde o soubor s DRM.', 'Sety a kolekce bývají výhodnější než jednotlivé díly.', 'U audioknih je podstatná délka nahrávky a interpret.', 'U hobby potřeb hlídejte rozměry a počet kusů v balení.', 'U předprodejů se datum vydání může posunout.'],
  zvire: ['U krmiva rozhoduje složení a podíl skutečného mesa, ne obrázek na obalu.', 'Vyplatí se porovnat cenu za kilogram, protože balení mají různou hmotnost.', 'U větších pytlů hlídejte trvanlivost po otevření a způsob uskladnění.', 'Přechod na nové krmivo je dobré udělat postupně.', 'U doplňků pro zvířata sledujte hmotnostní kategorii, pro kterou jsou určené.', 'Cena dopravy u krmiva roste s hmotností, takže se vyplatí objednávat po větších dávkách.'],
  eshop: ['Před nákupem se vyplatí porovnat celkovou cenu včetně dopravy, ne jen cenu produktu.', 'U popisu produktu si všímejte parametrů, ne marketingového názvu.', 'Vyplatí se zkontrolovat, jak dlouho trvá dodání a jaké jsou možnosti vyzvednutí.', 'Podmínky vrácení se u jednotlivých kategorií zboží mohou lišit.', 'U akčních setů porovnejte cenu za kus s běžnou cenou.', 'Vyplatí se ověřit dostupnost, protože zboží na dotaz může znamenat delší dodání.'],
};
const TACTIC = ['Vyplatí se projít i výprodejovou sekci; kombinace akční ceny a kódu bývá nejsilnější.', 'Porovnejte, co ušetří víc: procenta, sleva v korunách, nebo doprava zdarma.', 'U opakovaných nákupů se vyplatí odběr novinek; často přijde sleva na první objednávku.', 'Košík těsně pod hranicí dopravy zdarma se vyplatí dobrat.', 'Srovnejte platební metody; dobírka bývá jediná zpoplatněná.', 'Sezónní výprodej mívá hlubší slevy než běžné kódy.', 'Stránku si můžete uložit, nové kódy sem přidáváme průběžně.', 'U dražších nákupů zvažte splátky nebo odloženou platbu.'];
const PITFALL = ['Většina kódů má minimální hodnotu objednávky uvedenou v podmínkách.', 'Kódy obvykle nejdou kombinovat s jinou akcí.', 'Část akcí neplatí na už zlevněné zboží — nejčastější důvod, proč kód neprojde.', 'U časově omezených akcí rozhoduje dokončení objednávky, ne vložení do košíku.', 'Sleva se musí projevit v souhrnu ceny, jinak podmínky nesedí.'];

export function kuponmat_store_rich_content(store: Term): string {
  const name = esc_html(store.name);
  const stats = kuponmat_store_stats(store.id);
  const facts = kuponmat_store_facts(store.id);
  const bucket = kuponmat_store_content_bucket(store);
  const { count, codes, deals, max, max_czk } = stats;
  const topCats = stats.top_cats.filter(Boolean);
  const month = kuponmat_cs_month_low();
  const year = localDate('Y');
  const isService = kuponmat_store_is_service(store);
  const seed = crc32(store.slug);
  const pick = <T>(arr: T[]) => arr[seed % Math.max(1, arr.length)];
  const pick2 = <T>(arr: T[]) => arr[Math.floor(seed / 7) % Math.max(1, arr.length)];
  const domain = kuponmat_store_real_domain(store);
  let html = '';
  let sell = '';
  if (!isService && facts.brands.length) sell = fmt('mezi aktuálními nabídkami se objevují %s', esc_html(kuponmat_cs_list(facts.brands)));
  else if (topCats.length) sell = fmt('nabídky míří hlavně do %s %s', topCats.length === 1 ? 'kategorie' : 'kategorií', esc_html(kuponmat_cs_list(topCats)));
  let lead: string;
  if (count > 0) {
    const bits: string[] = [];
    if (codes > 0 && deals > 0) bits.push(fmt('%d %s a %d %s bez kódu', codes, kuponmat_cs_plural(codes, 'slevový kód', 'slevové kódy', 'slevových kódů'), deals, kuponmat_cs_plural(deals, 'akci', 'akce', 'akcí')));
    else if (codes > 0) bits.push(fmt('%d %s', codes, kuponmat_cs_plural(codes, 'slevový kód', 'slevové kódy', 'slevových kódů')));
    else bits.push(fmt('%d %s, u %s kód nepotřebujete', deals, kuponmat_cs_plural(deals, 'akci', 'akce', 'akcí'), kuponmat_cs_plural(deals, 'které', 'kterých', 'kterých')));
    const tpl = pick(['Pro %1$s máme v %2$s %3$s %4$s.', 'U %1$s teď evidujeme %4$s (stav k %2$s %3$s).', '%1$s: %4$s, které jsme ověřili v %2$s %3$s.', 'Aktuálně k %1$s vedeme %4$s — kontrolováno v %2$s %3$s.', 'V %2$s %3$s máme pro %1$s %4$s.', 'Nabídka %1$s k %2$s %3$s: %4$s.']);
    lead = fmt(tpl, name, kuponmat_cs_month_loc(), year, kuponmat_cs_list(bits));
    if (sell !== '') lead += ' ' + ucfirstPhp(sell) + '.';
  } else {
    lead = fmt(pick(['Pro %1$s právě nemáme žádnou platnou nabídku. Sledujeme %2$s, a jakmile se objeví sleva, najdete ji tady.', 'U %1$s teď žádná akce neběží. %3$s průběžně kontrolujeme — nová nabídka se tu objeví hned.', '%1$s aktuálně nemá platnou slevu. Hlídáme %2$s a přidáme ji, jakmile bude.']),
      name, isService ? 'nabídky poskytovatele' : 'nabídky obchodu', isService ? 'Podmínky' : 'Akce');
  }
  html += '<p>' + lead + '</p>';
  const cond: string[] = [];
  if (max > 0 && max_czk > 0) cond.push(fmt('nejvyšší sleva jde až na %d %%, u jiné nabídky až %d Kč', max, max_czk));
  else if (max > 0) cond.push(fmt('nejvyšší sleva jde až na %d %%', max));
  else if (max_czk > 0) cond.push(fmt('nejvyšší sleva je až %d Kč', max_czk));
  if (facts.thresholds.length) {
    const th = facts.thresholds.slice(0, 2);
    cond.push(th.length === 1 ? fmt('část akcí platí od objednávky nad %s Kč', number_format_i18n(th[0])) : fmt('prahy pro uplatnění začínají na %s Kč a %s Kč', number_format_i18n(th[0]), number_format_i18n(th[1])));
  }
  if (facts.free_ship && !isService) cond.push('mezi nabídkami je i doprava zdarma');
  if (facts.gift) cond.push(isService ? 'u některých nabídek je bonus navíc' : 'u některých akcí dostanete dárek k nákupu');
  if (facts.bundle && !isService) cond.push('objevují se i balíčkové akce typu 1+1');
  if (facts.loyalty) cond.push(isService ? fmt('%s nabízí i bonusový nebo věrnostní program', name) : fmt('%s má i věrnostní program, kde se část útraty vrací zpět', name));
  if (facts.newsletter) cond.push('slevu na první nákup dostanete za přihlášení k newsletteru');
  if (facts.student) cond.push('nabídka zahrnuje studentskou slevu');
  if (facts.installments) cond.push('nákup lze rozložit na splátky');
  if (facts.pickup.length && !isService) cond.push(fmt('doručení řeší %s', esc_html(kuponmat_cs_list(facts.pickup.slice(0, 3)))));
  if (facts.outlet && !isService) cond.push('vedle kupónů běží i výprodejová sekce');
  if (cond.length) {
    html += '<h2>' + fmt('Co u %s aktuálně platí', name) + '</h2>';
    const introC = pick(['Z aktuálních nabídek na této stránce vyplývá:', 'Konkrétně jde o tyto podmínky:', 'Ve zkratce, co dnes u tohoto obchodu platí:', 'Podmínky aktuálních akcí:']);
    html += '<p>' + introC + ' ' + ucfirstPhp(kuponmat_cs_list(cond)) + '.</p>';
  }
  if (isService && count > 0) {
    html += '<h2>' + fmt('Jak nabídku %s využít', name) + '</h2>';
    html += '<p>' + pick(['Vyberte nabídku výše a pokračujte přes ověřený odkaz k poskytovateli; je-li součástí kód, zadejte ho při sjednání.', 'Pokračujte přes ověřený odkaz přímo k poskytovateli — případný kód uplatníte při registraci nebo sjednání.', 'Klikněte na nabídku a dokončete sjednání u poskytovatele; kód, pokud u akce je, vložíte v průběhu.'])
      + ' ' + pick2(['Rozsah, dobu platnosti a případné poplatky si před podpisem ověřte přímo u poskytovatele.', 'Konkrétní podmínky a poplatky se u jednotlivých tarifů liší — ověřte si je před sjednáním.', 'Než nabídku potvrdíte, zkontrolujte si podmínky a platnost přímo u poskytovatele.']) + '</p>';
  } else if (codes > 0 && !get_term_meta(store.id, 'km_howto')) {   // stores with the screenshot guide have their own section
    html += '<h2>' + fmt('Jak uplatnit slevový kód %s', name) + '</h2>';
    const where = domain !== '' ? esc_html(domain) : '';
    const step1 = where !== ''
      ? pick([fmt('Kód si zobrazíte kliknutím na nabídku a vložíte ho v košíku na %s.', where), fmt('Klikněte na nabídku, kód se zkopíruje, a vložte ho při objednávce na %s.', where), fmt('Po kliknutí na nabídku se kód odkryje — použijte ho v košíku na %s.', where), fmt('Kód najdete po rozkliknutí nabídky; zadejte ho v košíku na %s.', where), fmt('Nabídku rozklikněte, kód zkopírujte a uplatněte na %s při placení.', where)])
      : pick(['Kód si zobrazíte kliknutím na nabídku a vložíte ho v košíku před dokončením objednávky.', 'Klikněte na nabídku, kód se zkopíruje, a vložte ho při dokončení objednávky.', 'Po kliknutí na nabídku se kód odkryje — použijte ho v košíku obchodu.', 'Kód najdete po rozkliknutí nabídky; zadejte ho v košíku při placení.', 'Nabídku rozklikněte, kód zkopírujte a uplatněte ho v košíku.']);
    const step2 = pick2(['Pokud se sleva neodečte, zkontrolujte minimální hodnotu objednávky a platnost.', 'Když kód neprojde, bývá důvodem minimální útrata nebo vyloučené zlevněné zboží.', 'Sleva se musí projevit v souhrnu ceny — jinak nákup podmínky kódu nesplňuje.', 'Nezobrazí-li se sleva v souhrnu, kód se na zboží v košíku nevztahuje.', 'Neprojde-li kód, mrkněte na minimální objednávku a na výjimky u zlevněných kusů.']);
    html += '<p>' + step1 + ' ' + step2 + '</p>';
  }
  const relAll = kuponmat_store_related(store, 12, true);
  const n = relAll.length;
  let rel: Term[];
  if (n > 4) {
    let stride = 1 + (seed % Math.max(1, n - 1));
    while (n % stride === 0 && stride < n) stride++;
    const off = Math.floor(seed / 13) % n;
    rel = [];
    const seen = new Set<number>();
    for (let i = 0; rel.length < 4 && i < n * 2; i++) {
      const idx = (off + i * stride) % n;
      if (seen.has(idx)) continue;
      seen.add(idx);
      rel.push(relAll[idx]);
    }
  } else rel = relAll;
  const names = rel.filter((r) => r && r.name).map((r) => '<a href="' + esc_url(get_term_link(r)) + '">' + esc_html(r.name) + '</a>');
  if (names.length >= 2) {
    html += '<h2>' + fmt('Alternativy k %s', name) + '</h2>';
    const tail = pick(isService ? ['Jejich nabídky vedeme na samostatných stránkách.', 'U každého sledujeme aktuální podmínky.', 'Přehled k nim najdete na jejich stránkách.']
      : ['Kupóny k nim najdete na jejich stránkách.', 'U každého vedeme vlastní přehled akcí.', 'Jejich aktuální nabídky máme na samostatných stránkách.', 'I u nich sledujeme slevové kódy.']);
    html += '<p>' + fmt('%s %s. ' + tail.replace(/%/g, '%%'), pick2(isService ? ['Podobné služby sledujeme také u', 'Porovnat se vyplatí i s poskytovateli', 'Ve stejné oblasti vedeme i', 'Alternativy najdete u']
      : ['Ve stejné kategorii u nás sledujeme také', 'Pokud tu teď nic nesedí, podobné nabídky mají', 'Srovnat se vyplatí i s obchody', 'Ke stejnému typu nákupu vedeme i']), kuponmat_cs_list(names.slice(0, 4))) + '</p>';
  }
  const salted = (arr: string[], salt: string) => arr[crc32(store.slug + '|' + salt) % Math.max(1, arr.length)];
  const wb = WATCH[bucket] ?? WATCH.eshop;
  const sentences = [salted(wb, 'watch'), salted(TACTIC, 'tactic'), salted(PITFALL, 'pitfall')];
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const ord = orders[crc32(store.slug + '|order') % 6];
  html += '<h2>' + fmt(salted(['Na co si dát pozor při nákupu v %s', 'Co zvážit před objednávkou v %s', 'Na co myslet při nákupu v %s', 'Čemu věnovat pozornost u %s'], 'h2') + '</h2>', name);
  html += '<p>' + ord.map((i) => sentences[i]).join(' ') + '</p>';
  html += kuponmat_store_data_sections(store);
  html += '<p class="km-freshness">' + fmt(pick2([
    'Nabídky %1$s kontrolujeme průběžně; neplatné odebíráme. Naposledy aktualizováno %2$s %3$s.',
    'Seznam u %1$s procházíme pravidelně a prošlé akce mažeme. Stav %2$s %3$s.',
    'Co u %1$s neplatí, ze stránky odebíráme. Poslední kontrola %2$s %3$s.',
    'Přehled %1$s držíme aktuální — neplatné nabídky odstraňujeme. Aktualizace %2$s %3$s.',
  ]), name, month, year) + '</p>';
  html += kuponmat_store_blackfriday_block(store.name);
  return html;
}
/** Shown 1. 9. – 5. 12. only. */
export function kuponmat_store_blackfriday_block(storeName: string): string {
  const md = Number(localDate('nd'));
  if (md < 901 || md > 1205) return '';
  const year = Number(localDate('Y'));
  let bf = 0;
  let th = 0;
  for (let d = 1; d <= 30; d++) { const ts = Date.UTC(year, 10, d, 12) / 1000; if (new Date(ts * 1000).getUTCDay() === 4 && ++th === 4) { bf = ts + 86400; break; } }
  const MONTHS = ['', 'ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];
  const bfD = new Date(bf * 1000);
  const bfTxt = `${bfD.getUTCDate()}. ${MONTHS[bfD.getUTCMonth() + 1]} ${year}`;
  const name = esc_html(storeName);
  const hub = db().postBySlug.get('page:black-friday');
  const hubLink = hub ? esc_url(get_permalink(hub)) : '';
  let out = '<h2>' + name + ' a Black Friday ' + year + '</h2>';
  out += '<p>Black Friday letos připadá na <strong>' + esc_html(bfTxt) + '</strong>. Jestli ' + name
    + ' akci vyhlásí a s jakou slevou, se dozvíte až od obchodu — dopředu to netušíme a nabídky si nevymýšlíme. '
    + 'Jakmile se objeví, najdete je v seznamu na začátku téhle stránky. Řada českých e-shopů navíc slevy spouští '
    + 'už dřív v rámci takzvaného Black Week, takže se sem vyplatí kouknout i v průběhu listopadu.</p>';
  if (hubLink !== '') out += '<p>Termíny, rozdíl mezi Black Friday a Cyber Monday i tipy, jak poznat skutečnou slevu, jsme sepsali na stránce <a href="' + hubLink + '">Black Friday ' + year + '</a>.</p>';
  return out;
}

/* ---------------------------------------------------------------- articles (redesign.php kuponmat_store_articles) */
let _artMap: Map<string, [number, boolean][]> | null = null;
let _guides: [number, string][] = [];
export function kuponmat_store_articles(store: Term, limit = 4): { url: string; title: string; guide: boolean }[] {
  if (!_artMap) {
    _artMap = new Map();
    const rows = db().posts.filter((p) => p.type === 'post' && p.status === 'publish')
      .sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
    for (const r of rows) {
      const guide = /vrac|vratit|reklamac/.test(r.slug);
      if (guide) _guides.push([r.id, r.slug]);
      const slugs = [...String(r.content || '').matchAll(/\/shop\/([a-z0-9-]+)\//g)].map((m) => m[1]);
      for (const s of new Set(slugs)) { if (!_artMap.has(s)) _artMap.set(s, []); _artMap.get(s)!.push([r.id, guide]); }
    }
  }
  const slug = store.slug;
  let items = (_artMap.get(slug) || []).slice();
  const base = slug.replace(/-(cz|com|eu|sk|de)$/, '');
  if (base.length >= 2 && _guides.length) {
    const re = new RegExp('(^|-)' + base.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&') + '(-|$)');
    for (const g of _guides) {
      if (re.test(g[1]) && !items.some((it) => it[0] === g[0])) items.unshift([g[0], true]);
    }
  }
  if (!items.length) return [];
  const own = (it: [number, boolean]) => it[1] && (db().postById.get(it[0])?.slug ?? '').includes(base);
  items = items.map((it, i) => [it, i] as const).sort((a, b) => { const ao = own(a[0]), bo = own(b[0]); return ao !== bo ? (ao ? -1 : 1) : a[1] - b[1]; }).map((x) => x[0]);
  return items.slice(0, limit).map((it) => ({ url: get_permalink(it[0]), title: km_get_the_title(it[0]), guide: it[1] }));
}

/* ---------------------------------------------------------------- money.php */
export function kuponmat_money_alternatives_html(store: Term): string {
  const d = kuponmat_money_data();
  const alts: string[] = (d.unpaid && d.unpaid[store.slug]) ? [].concat(d.unpaid[store.slug]) : [];
  if (!alts.length) return '';
  let items = '';
  let n = 0;
  for (const slug of alts) {
    if (n >= 6) break;
    const t = db().termBySlug.get(`coupon-store:${slug}`);
    if (!t || t.id === store.id) continue;
    const link = get_term_link(t);
    const st = kuponmat_store_stats(t.id);
    const name = kuponmat_store_display_name(t);
    const hint = st.codes ? st.codes + ' ' + kuponmat_cs_plural(st.codes, 'slevový kód', 'slevové kódy', 'slevových kódů')
      : st.count ? st.count + ' ' + kuponmat_cs_plural(st.count, 'nabídka', 'nabídky', 'nabídek') : '';
    items += '<a class="km-cat-store-chip" href="' + esc_url(link) + '">' + esc_html(name + (hint !== '' ? ' · ' + hint : '')) + '</a>';
    n++;
  }
  if (n < 3) return '';
  const disp = kuponmat_store_display_name(store);
  return '<section class="km-section km-money-alts"><div class="km-section-header"><h2>Další ověřené nabídky ve stejné kategorii</h2></div>'
    + '<p class="km-money-alts-text">Kromě nabídek ' + esc_html(disp) + ' můžete porovnat i tyto obchody. U každého je uvedený aktuální počet ověřených kódů nebo nabídek.</p>'
    + '<div class="km-store-chips">' + items + '</div></section>';
}

/* ---------------------------------------------------------------- vanoce-doruceni.php */
export function km_xmas_store_html(store: Term): string {
  const md = Number(localDate('nd'));
  if (md < 1201 || md > 1224 || !store.slug) return '';
  const d: any = get_option('km_xmas_doruceni', {}) || {};
  const s = d.shops?.[store.slug];
  if (!s || (!s.deadline && !s.returns)) return '';
  let out = '<div class="km-xmas-box" role="note">';
  if (s.deadline) {
    out += '<strong>Doručení do Vánoc:</strong> ' + esc_html(s.deadline) + '.';
    if (s.returns) out += ' ' + esc_html(s.returns) + '.';
  } else out += '<strong>Vánoční vracení:</strong> ' + esc_html(s.returns) + '.';
  out += ' <span class="km-xmas-zdroj">Podle <a href="' + esc_url(s.url) + '" rel="nofollow noopener" target="_blank">webu obchodu</a>';
  if (d.checked) { const [Y, m, dd] = String(d.checked).split('-').map(Number); out += ', ověřeno ' + esc_html(`${dd}. ${m}. ${Y}`); }
  out += '.</span> <a href="' + esc_url(home_url('/doruceni-do-vanoc/')) + '">Termíny dalších obchodů &rsaquo;</a>';
  out += '</div>';
  return out;
}

/* ---------------------------------------------------------------- hreflang-sk.php kuponmat_sk_twin_link_html */
export function kuponmat_sk_twin_link_html(path: string, storeName: string): string {
  if (!path.startsWith('/shop/')) return '';
  const alts = kuponmat_hreflang_alts(path);
  const name = String(storeName).replace(/\.(cz|sk|pl)$/i, '');
  const parts: string[] = [];
  if (alts.sk) parts.push('Nakupujete zo Slovenska? <a href="' + esc_url(alts.sk) + '" hreflang="sk" lang="sk">Zľavy ' + esc_html(name) + ' na kuponmat.sk</a>');
  if (alts.pl) parts.push('Kupujesz w Polsce? <a href="' + esc_url(alts.pl) + '" hreflang="pl" lang="pl">Kody rabatowe ' + esc_html(name) + ' na rabatmat.pl</a>');
  return parts.length ? '<p class="km-sk-twin">' + parts.join('<br>') + '</p>' : '';
}

/* ---------------------------------------------------------------- schema (functions.php kuponmat_store_schema_graph) */
export function kuponmat_store_schema_graph(store: Term, coupons: string[]): Record<string, any>[] {
  const graph: Record<string, any>[] = [];
  const storeName = kuponmat_store_display_name(store);
  const img = Number(get_term_meta(store.id, 'store_image') || 0);
  const org: Record<string, any> = { '@type': 'Organization', name: storeName };
  const alias = kuponmat_store_brand_alias(store);
  if (alias !== '') org.alternateName = alias;
  const nm = storeName.trim();
  if (/^([a-z0-9][a-z0-9-]*\.(cz|com|sk|eu|net|org|shop|store|io))$/i.test(nm)) org.url = 'https://' + nm.toLowerCase();
  if (img) { const src = wp_get_attachment_image_src(img, 'full'); if (src?.[0]) org.logo = src[0]; }
  graph.push(org);
  const items: Record<string, any>[] = [];
  let pos = 1;
  for (const c of coupons) {
    const t = kuponmat_clean_coupon_title(c);
    if (t === '') continue;
    items.push({ '@type': 'ListItem', position: pos++, name: t });
  }
  if (items.length) graph.push({ '@type': 'ItemList', name: 'Slevové kódy a kupóny ' + storeName, numberOfItems: items.length, itemListElement: items });
  return graph;
}
export { the_content };
