/**
 * /shop/<slug>/ and /shop/<slug>/page/N/ = taxonomy-coupon-store.php (+ SEO filters from functions.php,
 * includes/store-content.php, hreflang-sk.php, bf-status.php). Output mirrors the PHP echo whitespace.
 */
import { db, dataJson, type Post, type Term } from '../wp/db';
import {
  SITE, esc_attr, esc_html, esc_url, get_option, get_term_link, get_term_meta, html_entity_decode, mb_strlen, mb_substr, number_format,
  time, wp_get_attachment_image_src, wp_strip_all_tags, current_time,
} from '../wp/wp';
import { mainTaxQuery, paginate, STORE_PER_PAGE } from '../wp/coupons';
import { kuponmat_cs_plural, kuponmat_v2_breadcrumbs } from '../wp/theme';
import { ROBOTS_INDEX, type PageCtx } from '../wp/chrome';
import { graph, websiteNode } from '../wp/seo';
import {
  displayTerm, km_fin_is_store, km_fin_warn_html, km_get_the_title, km_kasina_is_store, km_kasina_warn_html, kuponmat_cs_date, kuponmat_cs_month_low,
  kuponmat_cs_month_nom, kuponmat_get_store_logo_simple, kuponmat_store_brand_alias, kuponmat_store_display_name, kuponmat_store_is_service,
  kuponmat_store_kind, kuponmat_store_mod_phrase, kuponmat_store_stats, localDate, post_terms, the_content, U,
  km_seo_test, kuponmat_store_query_name,
} from './store-helpers';
import {
  getPageCoupons, kuponmat_v2_coupon_group, kuponmat_v2_coupon_group_labels, kuponmat_v2_sort_by_discount, renderCouponListItem, setLoopContext,
} from './coupon-item';
import {
  km_xmas_store_html, kuponmat_money_alternatives_html, kuponmat_sk_twin_link_html, kuponmat_store_articles, kuponmat_store_data_sections,
  kuponmat_store_faq, kuponmat_store_intro, kuponmat_store_related, kuponmat_store_rich_content, kuponmat_store_schema_graph,
  kuponmat_store_top_categories,
} from './store-content';
import { storeHreflang } from './store-hreflang';
import { km_letak_pro_obchod } from './letak-helpers';

/* ---------------------------------------------------------------- which stores have pages */
/** Every coupon-store term WP serves with 200: all terms except old slugs in km_store_slug_redirects (301). */
export function storeTerms(): Term[] {
  const red = (get_option<Record<string, string>>('km_store_slug_redirects', {}) || {}) as Record<string, string>;
  const only = process.env.KM_STORE_SLUGS ? new Set(process.env.KM_STORE_SLUGS.split(',')) : null;
  return db().terms.filter((t) => t.tax === 'coupon-store' && !(t.slug in red) && (!only || only.has(t.slug)));
}
const _q = new Map<number, Post[]>();
export const storeQuery = (t: Term) => { let v = _q.get(t.id); if (!v) { v = mainTaxQuery(t); _q.set(t.id, v); } return v; };
export function storePageCount(t: Term): number { return Math.max(1, Math.ceil(storeQuery(t).length / STORE_PER_PAGE)); }

/* ---------------------------------------------------------------- SEO: title / description */
export function kuponmat_seo_store_title(term: Term): string {
  const fresh = ' (' + kuponmat_cs_month_nom() + ' ' + localDate('Y') + ')';
  // test group: the value wins over the brand tail (SERP winners spend the 60 chars on "{Brand} slevový kód {value}")
  const test = km_seo_test(term);
  const tail = test ? '' : ' | KupónMat';
  const name = kuponmat_store_query_name(term);
  const core = String(get_term_meta(term.id, '_km_seo_title') || '').trim();
  if (core !== '') {
    for (const cv of [core + fresh + tail, core + fresh, core]) if (mb_strlen(cv) <= 60) return cv;
    return core;
  }
  if (kuponmat_store_is_service(term)) {
    const sv = name + ' kupóny a aktuální nabídky' + fresh + tail;
    return mb_strlen(sv) <= 60 ? sv : name + ' kupóny a nabídky' + fresh + tail;
  }
  const stats = kuponmat_store_stats(term.id);
  let max = stats.max;
  const maxCzk = stats.max_czk;
  const count = stats.count;
  const v: string[] = [];
  if (max < 5) max = 0;
  if (maxCzk > 0 && max > 0) v.push(name + ' slevový kód až ' + maxCzk + ' Kč i ' + max + ' %' + fresh + tail);
  if (maxCzk > 0) v.push(name + ' slevový kód až ' + maxCzk + ' Kč' + fresh + tail);
  if (max > 0) v.push(name + ' slevový kód až ' + max + ' %' + fresh + tail);
  const freeFrom = stats.free_from;
  if (freeFrom > 0 && max === 0 && maxCzk === 0) {
    v.push(name + ' slevový kód a doprava zdarma od ' + number_format(freeFrom, 0, ',', ' ') + ' Kč' + fresh + tail);
    v.push(name + ' slevový kód, doprava zdarma od ' + number_format(freeFrom, 0, ',', ' ') + ' Kč' + fresh);
  }
  if (count >= 3) v.push(name + ' slevový kód a ' + count + ' ' + kuponmat_cs_plural(count, 'kupón', 'kupóny', 'kupónů') + fresh + tail);
  if (stats.free_ship && count >= 2) {
    v.push(name + ' slevový kód, doprava zdarma a ' + count + ' ' + kuponmat_cs_plural(count, 'nabídka', 'nabídky', 'nabídek') + fresh + tail);
    v.push(name + ' slevový kód a doprava zdarma' + fresh + tail);
  } else if (count >= 2) {
    v.push(name + ' slevový kód a ' + count + ' ' + kuponmat_cs_plural(count, 'nabídka', 'nabídky', 'nabídek') + fresh + tail);
  }
  v.push(name + ' slevový kód a kupóny' + fresh + tail);
  v.push(name + ' slevový kód a kupóny' + fresh);
  const variants = v.map((x) => kuponmat_store_mod_phrase(x, term.id));
  for (const x of variants) {
    if (mb_strlen(x) <= 60) return x;
    if (tail === '') continue;
    const bez = x.split(tail).join('');
    if (bez !== x && mb_strlen(bez) <= 60 && /(slevový kód|slevový kupón|sleva)[^(]*(\d|zdarma)/u.test(bez)) return bez;
  }
  return variants[variants.length - 1];
}

export function kuponmat_seo_trim_desc(text: string, max = 158): string {
  text = wp_strip_all_tags(String(text)).replace(/\s+/gu, ' ').trim();
  if (mb_strlen(text) <= max) return text;
  let cut = mb_substr(text, 0, max);
  const chars = [...cut];
  const sp = chars.lastIndexOf(' ');
  if (sp > 0) cut = chars.slice(0, sp).join('');
  return cut.replace(/[ ,;:\-–—]+$/u, '') + '…';
}
function kuponmat_seo_trim_desc_list(text: string, max = 158): string {
  text = wp_strip_all_tags(String(text)).replace(/\s+/gu, ' ').trim();
  if (mb_strlen(text) <= max) return text;
  const chars = [...mb_substr(text, 0, max)];
  const cut = chars.join('');
  const rpos = (needle: string) => { const i = cut.lastIndexOf(needle); return i < 0 ? 0 : [...cut.slice(0, i)].length; };
  const pos = Math.max(rpos(', '), rpos('; '), rpos(' – '));
  if (pos >= 70) return chars.slice(0, pos).join('').replace(/[ ,;:\-–—]+$/u, '') + '.';
  return kuponmat_seo_trim_desc(text, max);
}
function kuponmat_seo_desc_should_replace(d: string): boolean {
  if (d === '') return true;
  if (d.includes('před využitím ověřte')) return true;
  if (d.includes('slevové kódy, promo kódy a aktuální akce')) return true;
  if (d.includes('slevové kupony a aktuální akce')) return true;
  const last = [...d.replace(/\s+$/u, '')].pop() ?? '';
  if (!['.', '…', '!', '?'].includes(last)) return true;
  if (/(?<![0-9])[1-4]\s+(aktuálních|ověřených)\s+(nabídek|akcí|slevových)/u.test(d)) return true;
  if (d.includes('&#0')) return true;
  return false;
}
function kuponmat_seo_store_description(term: Term): string {
  const name = kuponmat_store_display_name(term);
  const isService = kuponmat_store_is_service(term);
  const { count, max } = kuponmat_store_stats(term.id);
  const month = kuponmat_cs_month_low();
  const year = localDate('Y');
  if (kuponmat_store_kind(term) === 'casino') {
    let d = `${name}: aktuální bonusy a free spiny ${month} ${year}`;
    d += count > 0 ? ` — ${count} ${kuponmat_cs_plural(count, 'nabídka', 'nabídky', 'nabídek')} s platností.` : '.';
    return d + ' Jen 18+, hrajte zodpovědně.';
  }
  if (isService) {
    let d = `${name}: aktuální nabídky a kupóny ${month} ${year} na KuponMat.cz.`;
    if (count > 0) d += ` Máme ${count} ${kuponmat_cs_plural(count, 'ověřenou nabídku', 'ověřené nabídky', 'ověřených nabídek')}.`;
    return d + ' Ověřte podmínky u poskytovatele před sjednáním.';
  }
  let d = `${name} slevové kódy a kupóny ${month} ${year}.`;
  if (count > 0) {
    d += ` ${count} ${kuponmat_cs_plural(count, 'ověřená nabídka', 'ověřené nabídky', 'ověřených nabídek')}`;
    if (max > 0) d += ` se slevou až ${max} %`;
    d += '.';
  }
  return d + ' Zkopírujte kód a ušetřete při nákupu.';
}
function kuponmat_seo_desc_drop_stale(text: string): string {
  const month = Number(localDate('n')), day = Number(localDate('j'));
  const parts = String(text).split(/(?<=,)\s+/u);
  const keep: string[] = [];
  for (const part of parts) {
    let stale = false;
    if (month !== 11 && /black\s*friday|černý\s+pátek|cyber\s*monday/iu.test(part)) stale = true;
    for (const m of part.matchAll(U(/\bdo\s+(\d{1,2})\.\s*(\d{1,2})\.(?!\s*\d)/gu))) {
      const dm = Number(m[2]);
      if ((dm < month && month - dm <= 3) || (dm === month && Number(m[1]) < day)) stale = true;
    }
    if (!stale) keep.push(part);
  }
  const out = keep.join(' ').trim();
  return out !== '' ? out : String(text);
}
function kuponmat_seo_desc_needs_lead(d: string): boolean {
  if (/\d+\s+(ověřen|aktuáln|nabíd|kód|kupón)/u.test(d)) return false;
  if (/až\s+\d+\s*%/u.test(d)) return false;
  if (d.toLocaleLowerCase('cs').includes('aktualizov')) return false;
  return true;
}
function kuponmat_seo_store_lead(term: Term, display: string): string {
  const name = display !== '' ? display : kuponmat_store_display_name(term);
  const { count, max } = kuponmat_store_stats(term.id);
  if (count < 1) return '';
  const isService = kuponmat_store_is_service(term);
  let lead = `${name} ${isService ? 'nabídky' : 'slevový kód'} (${kuponmat_cs_month_low()} ${localDate('Y')}): ${count} ${kuponmat_cs_plural(count, 'nabídka', 'nabídky', 'nabídek')}`;
  if (max > 0 && !isService) lead += `, sleva až ${max} %`;
  return lead + '.';
}
/** Rank Math description for the store (term meta rank_math_description, else %term_description%) → theme filter. */
/** Test group: "{Brand} slevový kód (prosinec 2026): 21 nabídek, sleva až 30 %. Ověřeno 30. 11." + the store's own text. */
function km_seo_test_description(term: Term, rest: string): string {
  const name = kuponmat_store_query_name(term);
  const { count, max } = kuponmat_store_stats(term.id);
  const isService = kuponmat_store_is_service(term);
  let lead = `${name} ${isService ? 'nabídky' : kuponmat_store_mod_phrase('slevový kód', term.id)} (${kuponmat_cs_month_low()} ${localDate('Y')})`;
  if (count > 0) lead += `: ${count} ${kuponmat_cs_plural(count, 'nabídka', 'nabídky', 'nabídek')}`;
  if (max >= 5 && !isService) lead += `, sleva až ${max} %`;   // same threshold as the title ladder
  lead += '.';
  const over = String(get_term_meta(term.id, '_km_overeno') || '');
  const ts = over ? Date.parse(over + 'T12:00:00Z') : 0;
  if (ts && ts > Number(current_time('timestamp')) * 1000 - 60 * 86400 * 1000) {
    const d = new Date(ts);
    lead += ` Ověřeno ${d.getUTCDate()}. ${d.getUTCMonth() + 1}.`;
  }
  // drop the generic lead the stored text may already carry ("X slevový kód (prosinec 2026): 21 nabídek…")
  rest = rest.replace(/^[^.]*\((leden|únor|březen|duben|květen|červen|červenec|srpen|září|říjen|listopad|prosinec) \d{4}\)[^.]*\.\s*/u, '');
  return kuponmat_seo_trim_desc_list((lead + ' ' + rest).trim());
}
export function kuponmat_store_meta_description(term: Term): string {
  if (km_seo_test(term) && kuponmat_store_kind(term) !== 'casino') {
    let own = String(get_term_meta(term.id, 'rank_math_description') || '') || wp_strip_all_tags(term.description || '');
    own = own.trim();
    if (kuponmat_seo_desc_should_replace(own)) own = '';
    return km_seo_test_description(term, kuponmat_seo_desc_drop_stale(own));
  }
  let description = String(get_term_meta(term.id, 'rank_math_description') || '');
  if (description === '') description = wp_strip_all_tags(term.description || '');
  description = description.trim();
  if (kuponmat_seo_desc_should_replace(description)) {
    const g = kuponmat_seo_store_description(term);
    if (g !== '') return kuponmat_seo_trim_desc(g);
  }
  // PHP swaps the raw store name for the display name here, but get_queried_object() already carries the display
  // name (get_term filter), so on live the swap is a no-op — keep the stored text as it is.
  const display = kuponmat_store_display_name(term);
  description = kuponmat_seo_desc_drop_stale(description);
  if (kuponmat_seo_desc_needs_lead(description) && kuponmat_store_kind(term) !== 'casino') {
    const lead = kuponmat_seo_store_lead(term, display);
    if (lead !== '') description = lead + ' ' + description;
  }
  return kuponmat_seo_trim_desc_list(description);
}

/* ---------------------------------------------------------------- template */
function paginateLinks(base: string, total: number, current: number): string {
  if (total < 2) return '';
  const url = (n: number) => (n === 1 ? base : `${base}page/${n}/`);
  const out: string[] = [];
  let dots = false;
  const end = 2, mid = 2;
  for (let n = 1; n <= total; n++) {
    if (n === current) { out.push(`<span aria-current="page" class="page-numbers current">${n}</span>`); dots = true; }
    else if (n <= end || (n >= current - mid && n <= current + mid) || n > total - end) { out.push(`<a class="page-numbers" href="${esc_url(url(n))}">${n}</a>`); dots = true; }
    else if (dots) { out.push('<span class="page-numbers dots">&hellip;</span>'); dots = false; }
  }
  return out.join('\n');
}

/** kuponmat_v2_recently_expired_ids: expired within the last 14 days (true unix time), newest expiry first, titles deduped. */
function recentlyExpiredIds(termId: number, limit = 6): number[] {
  const now = time();
  const rows = (db().objectsByTerm.get(termId) || []).map((id) => db().postById.get(id)!).filter((p) => p && p.type === 'coupon' && p.status === 'publish' && p.cdata)
    .filter((p) => { const e = parseFloat(String(p.cdata!.expire)) || 0; return e > now - 14 * 86400 && e <= now; })
    .sort((a, b) => (parseFloat(String(b.cdata!.expire)) || 0) - (parseFloat(String(a.cdata!.expire)) || 0) || a.id - b.id).slice(0, 60);
  const ids: number[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const t = r.title.trim().toLocaleLowerCase('cs');
    if (seen.has(t)) continue;
    seen.add(t);
    ids.push(r.id);
    if (ids.length >= limit) break;
  }
  return ids;
}
function recentlyExpiredSection(term: Term, label: string): string {
  const ids = recentlyExpiredIds(term.id, 6);
  if (!ids.length) return '';
  let out = '<section class="km-expired-section">';
  out += '<h2>' + esc_html('Nedávno skončilé kupóny ' + label) + '</h2>';
  out += '<p class="km-section-sub">Tyhle nabídky už neplatí. Necháváme je tu pár dní, ať víte, co obchod nabízel.</p>';
  out += '<div class="km-coupon-list">';
  for (const id of ids) out += renderCouponListItem(db().postById.get(id)!);
  return out + '</div></section>';
}

export function renderStore(rawTerm: Term, paged = 1): { ctx: PageCtx; main: string } {
  const store = displayTerm(rawTerm)!; // get_term filter: name = display name
  const base = get_term_link(rawTerm);
  const path = paged > 1 ? `/shop/${rawTerm.slug}/page/${paged}/` : `/shop/${rawTerm.slug}/`;
  setLoopContext({ isStoreTax: true, requestUri: path });

  const storeImage = get_term_meta(store.id, 'store_image');
  const storeUrl = get_term_meta(store.id, 'store_url');
  const rich = String(get_term_meta(store.id, 'store_rich_description') || '');
  const isService = kuponmat_store_is_service(store);
  const display = kuponmat_store_display_name(store);
  let pageLabel = isService ? 'nabídky a kupóny' : 'slevový kód a kupóny';
  if (!isService) pageLabel = kuponmat_store_mod_phrase(pageLabel, store.id);
  let listLabel = isService ? 'Aktuální nabídky a kupóny' : 'Aktuální slevové kódy a kupóny';
  const isCasino = km_kasina_is_store(store);
  if (isCasino) { pageLabel = 'bonusy a free spiny'; listLabel = 'Aktuální bonusy a free spiny'; }
  const visitUrl = storeUrl ? `${SITE}/?sout=${store.id}` : '';

  const all = storeQuery(rawTerm);
  const pages = paginate(all, STORE_PER_PAGE);
  const total = all.length ? pages.length : 0;
  let posts = (pages[paged - 1] || []).slice();
  const pagination = paginateLinks(base, total, paged);

  let m = '\n<main>\n    <div class="km-container">\n\n        ';
  m += kuponmat_v2_breadcrumbs([['Domů', `${SITE}/`], ['Obchody', `${SITE}/obchody/`], [display, '']]);
  m += '\n        <div class="km-store-header">\n            <div class="km-store-header-logo">\n                ';
  if (storeImage) m += kuponmat_get_store_logo_simple(storeImage, display + ' logo', 'medium', 'km-store-logo-main');
  m += '            </div>\n            <div class="km-store-header-info">\n';
  m += '                <h1>' + esc_html((km_seo_test(store) ? kuponmat_store_query_name(store) : display) + ' ' + pageLabel) + '</h1>\n                ';
  const alias = kuponmat_store_brand_alias(store);
  if (alias !== '') m += '<p class="km-store-alias">Známé také jako <strong>' + esc_html(alias) + '</strong></p>\n                ';
  const stats = kuponmat_store_stats(store.id);
  const active = stats.count;
  m += '<div class="km-store-meta">\n                    ';
  m += '                    <span class="store-count">' + esc_html(String(active)) + ' ' + esc_html(kuponmat_cs_plural(active, 'aktivní kupón', 'aktivní kupóny', 'aktivních kupónů')) + '</span>\n                    ';
  const codes = stats.codes;
  const over = String(get_term_meta(store.id, '_km_overeno') || '');
  // strtotime("Y-m-d 12:00:00") in PHP's UTC default zone; compared with the local-shifted current_time()
  const overTs = over ? Date.parse(over + 'T12:00:00Z') / 1000 : 0;
  if (codes > 0) m += '                    <span class="store-count">' + esc_html(codes + ' ' + kuponmat_cs_plural(codes, 'slevový kód', 'slevové kódy', 'slevových kódů')) + '</span>\n                    ';
  if (overTs && overTs > Number(current_time('timestamp')) - 60 * 86400) {
    const d = new Date(overTs * 1000);
    m += '                    <span class="km-store-updated">Nabídky ověřeny na webu obchodu <time datetime="' + esc_attr(over) + '">' + esc_html(`${d.getUTCDate()}. ${d.getUTCMonth() + 1}. ${d.getUTCFullYear()}`) + '</time></span>\n                    ';
  } else {
    m += '                    <span class="km-store-updated">Aktualizováno ' + esc_html(kuponmat_cs_date()) + '</span>\n                    ';
  }
  m += '                </div>\n';
  m += '                <p class="km-store-intro">' + esc_html(kuponmat_store_intro(store)) + '</p>\n';
  m += '                ' + km_xmas_store_html(store);
  m += '                ';
  if (store.description) m += '                    <p class="km-store-header-desc">' + esc_html(store.description) + '</p>\n                ';
  m += '                ' + kuponmat_sk_twin_link_html(path, store.name);
  m += '                ' + (isCasino ? km_kasina_warn_html() : km_fin_is_store(store) ? km_fin_warn_html() : '');
  m += '            </div>\n            ';
  if (visitUrl) {
    m += `            <div class="km-store-header-actions">
                <a href="${esc_url(visitUrl)}" class="km-visit-store" rel="nofollow sponsored" target="_blank">
                    Navštívit obchod
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>
                </a>
            </div>
            `;
  }
  m += '        </div>\n\n';
  m += '        <h2 class="km-coupon-list-heading">' + esc_html(listLabel + ' ' + display) + '</h2>\n\n        ';

  posts = kuponmat_v2_sort_by_discount(posts);
  const groups = new Map<string, Post[]>();
  if (posts.length >= 6) for (const p of posts) { const g = kuponmat_v2_coupon_group(p.id); if (!groups.has(g)) groups.set(g, []); groups.get(g)!.push(p); }
  for (const k of ['newsletter', 'klub', 'vyprodej', 'splatky', 'vraceni']) {
    const g = groups.get(k);
    if (g && g.length < 2) {
      const o = groups.get('ostatni') ?? [];
      groups.delete('ostatni'); // PHP array_merge + assignment keeps the original key position only if it already existed
      groups.set('ostatni', [...o, ...g]);
      groups.delete(k);
    }
  }
  if (groups.size >= 2) {
    const labels = kuponmat_v2_coupon_group_labels(display);
    for (const k of ['kody', 'slevy', 'doprava', 'newsletter', 'klub', 'vyprodej', 'splatky', 'vraceni', 'ostatni']) {
      const g = groups.get(k);
      if (!g || !g.length) continue;
      if (k === 'doprava' && g.some((p) => /(doprava|dopravu|poštovné|dopravné)\s+zdarma/iu.test(km_get_the_title(p)))) labels.doprava = display + ' doprava zdarma a osobní odběr';
      m += '                <h2 class="km-coupon-group-heading">' + esc_html(labels[k]) + ' <span class="km-coupon-group-count">(' + g.length + ')</span></h2>\n';
      m += '                <div class="km-coupon-list">\n                    ';
      for (const p of g) m += renderCouponListItem(p);
      m += '                </div>\n                ';
    }
  } else {
    m += '        <div class="km-coupon-list">\n            ';
    if (posts.length) for (const p of posts) m += renderCouponListItem(p);
    else m += '<div class="km-coupon-list-item km-coupon-empty"><div class="km-coupon-list-content"><h3>Žádné kupóny pro tento obchod</h3></div></div>';
    m += '        </div>\n        ';
  }
  m += '\n        ';
  if (pagination) m += '            <div class="km-pagination">' + pagination + '</div>\n        ';
  m += '\n        ';
  m += '        ';
  const howto = !isCasino ? km_howto_data(store) : null;
  if (howto) {
    m += km_howto_section(howto, display);
  } else if (posts.length && !isCasino && codes > 0) {
    m += `        <div class="km-howto">
            <strong>Jak kód uplatnit:</strong>
            <ol>
                <li>klikněte na „Získejte kód“,</li>
                <li>kód se zkopíruje a otevře se ${esc_html(display)},</li>
                <li>v košíku ho vložte do pole pro slevový kód.</li>
            </ol>
        </div>
        `;
  }
  m += '\n        ' + recentlyExpiredSection(store, display);
  m += '\n        '; // km_bf_store_section(): only 1. 11. – Cyber Monday + 1 day
  m += '\n\n        ';
  const bespoke = get_term_meta(store.id, '_km_unique_desc');
  if (bespoke && rich) {
    let desc = the_content(rich);
    if (!isCasino) desc += kuponmat_store_data_sections(store);
    m += '<div class="km-store-description">' + desc + '</div>';
  } else {
    m += '<div class="km-store-description">' + kuponmat_store_rich_content(store) + '</div>';
  }
  const extra = String(get_term_meta(store.id, '_km_extra_html') || '');
  if (extra !== '' && !isCasino) m += '<div class="km-store-extra">' + extra + '</div>';
  m += '\n        ';
  const arts = kuponmat_store_articles(store, 4);
  if (arts.length) {
    m += '        <section class="km-store-articles">\n            <h2>Návody a tipy k nákupu na ' + esc_html(display) + '</h2>\n            <ul>\n                ';
    for (const a of arts) m += '                    <li><a href="' + esc_url(a.url) + '">' + esc_html(a.title) + '</a></li>\n                ';
    m += '            </ul>\n        </section>\n        ';
  }
  m += '\n        ' + kuponmat_money_alternatives_html(store);
  m += '\n\n        ';
  const faq = kuponmat_store_faq(store);
  if (faq.length) {
    m += '        <section class="km-store-faq">\n            <h2>Časté otázky o ' + (isCasino ? 'bonusech' : 'slevách') + ' ' + esc_html(display) + '</h2>\n            <div class="km-faq">\n                ';
    for (const it of faq) {
      m += `                    <details class="km-faq-item">
                        <summary>${esc_html(it.q)}</summary>
                        <div class="km-faq-answer">
                            <p>${esc_html(it.a)}</p>
                        </div>
                    </details>
                `;
    }
    m += '            </div>\n        </section>\n        ';
  }
  m += '\n        ';
  const cats = kuponmat_store_top_categories(store, 6);
  if (cats.length) {
    m += '        <p class="km-store-cat-links">\n            ';
    const links = cats.map((c) => '<a href="' + esc_url(get_term_link(c)) + '">' + esc_html(c.name) + '</a>');
    if (links.length === 1) m += (isCasino ? 'Další bonusy v kategorii ' : 'Další slevové kódy v kategorii ') + links[0] + '.';
    else { const last = links.pop(); m += 'Další slevové kódy v kategoriích ' + links.join(', ') + ' a ' + last + '.'; }
    m += '        </p>\n        ';
  }
  m += '\n        ';
  const loc = String(get_term_meta(store.id, 'store_location') || '');
  if (loc) {
    const first = loc.split('|')[0].trim();
    if (/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(first)) {
      const mapSrc = 'https://maps.google.com/maps?q=' + encodeURIComponent(first).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()) + '&z=13&output=embed';
      m += `                <div class="km-store-map-card">
                    <div class="km-store-map-head">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/></svg>
                        Sídlo provozovatele e-shopu
                    </div>
                    <div class="km-store-map">
                        <iframe src="${esc_url(mapSrc)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" title="Mapa sídla ${esc_attr(display)}"></iframe>
                    </div>
                </div>
                `;
    }
  }
  m += '\n        ';
  const lo = db().terms.filter((t) => t.tax === 'km_letak_obchod' && t.count > 0 && Number(get_term_meta(t.id, 'km_lo_shop_term') || 0) === store.id)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))[0];
  if (lo && km_letak_pro_obchod(lo.id, 'aktualni', 20).length > 0) {
    m += `        <section class="km-store-related">
            <h2>Aktuální leták ${esc_html(display)}</h2>
            <p>Hledáte i akční ceny? <a href="${esc_url(get_term_link(lo))}">Prohlédněte si aktuální leták ${esc_html(lo.name)} online &rsaquo;</a></p>
        </section>
        `;
  }
  m += '\n        ';
  const related = kuponmat_store_related(store, 24);
  if (related.length) {
    m += '        <section class="km-store-related">\n            <h2>' + (isCasino ? 'Další kasina' : 'Podobné obchody') + '</h2>\n            <div class="km-store-related-grid">\n                ';
    for (const rel of related) {
      m += '                    <a href="' + esc_url(get_term_link(rel)) + '" class="km-store-related-card">\n                        ';
      const ri = get_term_meta(rel.id, 'store_image');
      if (ri) m += kuponmat_get_store_logo_simple(ri, rel.name + ' logo', 'medium', 'km-store-logo-related');
      m += '                        <span class="km-store-related-name">' + esc_html(rel.name) + '</span>\n                    </a>\n                ';
    }
    m += '            </div>\n        </section>\n        ';
  }
  m += '\n\n\n    </div>\n</main>\n\n';

  // JSON-LD printed after </main> (JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)
  const J = (v: unknown) => JSON.stringify(v).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const crumbs = [{ '@type': 'ListItem', position: 1, name: 'Domů', item: `${SITE}/` }, { '@type': 'ListItem', position: 2, name: display, item: base }];
  m += '\n<script type="application/ld+json">' + J({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs }) + '</script>\n';
  if (faq.length) {
    const ents = faq.map((it) => ({ '@type': 'Question', name: it.q, acceptedAnswer: { '@type': 'Answer', text: it.a } }));
    m += '\n<script type="application/ld+json">' + J({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: ents }) + '</script>\n';
  }
  for (const node of kuponmat_store_schema_graph(store, getPageCoupons())) {
    m += '\n<script type="application/ld+json">' + J({ '@context': 'https://schema.org', ...node }) + '</script>\n';
  }
  m += '\n';

  /* ---------- head ---------- */
  const title = kuponmat_seo_store_title(rawTerm);
  const lastSync = String(get_option('km_expiry_last_sync', '') || '');
  const syncTs = lastSync ? Date.parse(lastSync.replace(' ', 'T') + 'Z') / 1000 : 0;
  const cp: Record<string, any> = { '@type': 'CollectionPage', '@id': `${base}#webpage`, url: base, name: title, isPartOf: { '@id': `${SITE}/#website` }, inLanguage: 'cs' };
  // dateModified = last real change of THIS store (newest coupon modified_gmt or the code-hunt check _km_overeno),
  // not the global expiry sync, which stamped every store page with the same minute (24. 12. 2026 audit)
  let ownTs = overTs;
  for (const p of all) {
    const t = p.modified_gmt ? Date.parse(String(p.modified_gmt).replace(' ', 'T') + 'Z') / 1000 : 0;
    if (t > ownTs) ownTs = t;
  }
  const modTs = ownTs ? (syncTs ? Math.min(ownTs, syncTs) : ownTs) : syncTs;
  if (modTs) cp.dateModified = new Date(modTs * 1000).toISOString().replace(/\.\d{3}Z$/, '+00:00');
  const img = Number(storeImage || 0);
  const ogImage = img ? wp_get_attachment_image_src(img, 'full')?.[0] ?? '' : '';
  const ctx: PageCtx = {
    seo: {
      title: esc_html(title),
      description: kuponmat_store_meta_description(rawTerm),
      robots: paged > 1 ? 'follow, noindex' : ROBOTS_INDEX,
      canonical: paged > 1 ? null : base,
      ogUrl: base,
      ogType: 'website',
      jsonld: graph([websiteNode(), cp]),
      rss: { title: `KupónMat &raquo; ${store.name} Store RSS`, href: `${base}feed/` },
      ogImage: ogImage || undefined,
      hreflang: paged > 1 ? [] : storeHreflang(path),
    },
    bodyClass: `archive${paged > 1 ? ' paged' : ''} tax-coupon-store term-${rawTerm.slug} term-${rawTerm.id}${paged > 1 ? ` paged-${paged}` : ''} wp-theme-couponis wp-child-theme-couponis-child`,
    pageMeta: { type: 'store', slug: rawTerm.slug },
    url: SITE + path,
  };
  void post_terms;
  return { ctx, main: m };
}

/* ---------------------------------------------------------------- "kam vložit slevový kód" (24. 12. 2026)
 * term meta km_howto (scripts/kuponmat/km-howto-upload.py): a real screenshot of the shop's cart with the code field
 * highlighted + the field's real name and the store's own conditions. Only for checked stores (never the experiment
 * control group - the build asserts it). */
interface Howto { checked: string; field_label?: string; where?: string; img?: { src: string; w: number; h: number };
  steps?: string[]; notes?: string[]; source?: string }
let _ctl: Set<string> | null = null;
export function km_howto_data(store: Term): Howto | null {
  const raw = get_term_meta(store.id, 'km_howto');
  if (!raw) return null;
  let h: Howto | null = null;
  try { h = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
  if (!h || !h.checked || !(h.steps?.length || h.img)) return null;
  _ctl ??= new Set(dataJson<{ control?: string[] }>('seo-test.json', {}).control ?? []);
  if (_ctl.has(store.slug)) throw new Error(`km_howto on a control-group store ${store.slug} (experiment until 20. 1. 2027)`);
  return h;
}
export function km_howto_section(h: Howto, display: string): string {
  const d = new Date(h.checked + 'T12:00:00Z');
  const when = `${d.getUTCDate()}. ${d.getUTCMonth() + 1}. ${d.getUTCFullYear()}`;
  const field = h.field_label ? `„${h.field_label}“` : 'pro slevový kód';
  let o = `        <section class="km-howto km-howto--shot" id="jak-uplatnit-kod">
            <h2>Jak uplatnit slevový kód ${esc_html(display)} – kam ho vložit</h2>
            <div class="km-howto-body">
`;
  if (h.img?.src) {
    o += `                <figure class="km-howto-figure">
                    <img src="${esc_url(h.img.src)}" width="${Math.round(h.img.w / 2)}" height="${Math.round(h.img.h / 2)}" loading="lazy" decoding="async"
                         alt="${esc_attr(`Kam vložit slevový kód na ${display}: pole ${field}${h.where ? ' ' + h.where : ''}`)}">
                    <figcaption>Košík ${esc_html(display)}, pole ${esc_html(field)} je zvýrazněné. Snímek pořízen ${when}.</figcaption>
                </figure>
`;
  }
  o += '                <div class="km-howto-text">\n';
  if (h.steps?.length) o += '                    <ol>\n' + h.steps.map((x) => `                        <li>${esc_html(x)}</li>\n`).join('') + '                    </ol>\n';
  if (h.notes?.length) o += '                    <ul class="km-howto-notes">\n' + h.notes.map((x) => `                        <li>${esc_html(x)}</li>\n`).join('') + '                    </ul>\n';
  o += h.img?.src
    ? `                    <p class="km-howto-checked">Postup jsme ověřili přímo v košíku ${esc_html(display)} ${when}.</p>`
    : `                    <p class="km-howto-checked">Postup podle ${h.source ? `<a href="${esc_url(h.source)}" rel="nofollow noopener" target="_blank">nápovědy ${esc_html(display)}</a>` : `nápovědy ${esc_html(display)}`}, stav k ${when}.</p>`;
  o += `
                </div>
            </div>
        </section>
        `;
  return o;
}
