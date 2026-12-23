/**
 * Coupon row / card = includes/coupon-list-item.php and includes/coupon-card.php (+ helpers from functions.php,
 * redesign.php, votes.php and the Couponis parent). Output is the exact echo of the PHP include
 * (leading "\n", trailing "</div>\n").
 *
 * The PHP templates run inside a WP loop and read globals: is_tax('coupon-store'), the request URI (the CTA href is
 * add_query_arg(array()) . '#o-ID', i.e. the current path) and $GLOBALS['km_page_coupons'] (titles collected for
 * the store ItemList schema). Set them with setLoopContext() before rendering a page, or pass `ctx` per call.
 */
import type { Post } from '../wp/db';
import { esc_attr, esc_html, esc_url, get_post, get_post_meta, get_term_meta, html_entity_decode, mb_strlen, number_format, wp_strip_all_tags, time, SITE } from '../wp/wp';
import {
  couponis_is_exclusive, km_get_the_title, km_kasina_is_coupon, kuponmat_clean_coupon_title, kuponmat_coupon_is_expired, kuponmat_get_coupon_store,
  kuponmat_get_store_image, kuponmat_get_store_logo_simple, kuponmat_v2_coupon_type, kuponmat_v2_days_left, kuponmat_v2_dm, kuponmat_v2_expire_ts,
  kuponmat_v2_in_feed, kuponmat_v2_verified_dm, the_content, U,
} from './store-helpers';

export interface LoopContext {
  /** is_tax('coupon-store') */
  isStoreTax: boolean;
  /** REQUEST_URI path of the page being rendered, e.g. "/shop/alza-cz/page/2/" */
  requestUri: string;
}
let LOOP: LoopContext = { isStoreTax: false, requestUri: '/' };
let PAGE_COUPONS: string[] = [];
export function setLoopContext(c: Partial<LoopContext>): void { LOOP = { ...LOOP, ...c }; PAGE_COUPONS = []; }
/** $GLOBALS['km_page_coupons'] collected by renderCouponListItem since the last setLoopContext()/resetPageCoupons(). */
export const getPageCoupons = () => PAGE_COUPONS.slice();
export const resetPageCoupons = () => { PAGE_COUPONS = []; };

/* ---------------------------------------------------------------- value / badges / expiry */
export interface CouponValue { small: string; big: string; kind: 'pct' | 'kc' | 'text' | 'type' }
/** kuponmat_v2_coupon_value: discount shown on the stub, taken only from the title. */
export function kuponmat_v2_coupon_value(title: string, type: number = 1): CouponValue {
  const t = html_entity_decode(wp_strip_all_tags(String(title))).replace(/\u00a0/g, ' ');
  let m = t.match(/(až\s+)?(?:-|−)?\s*(\d{1,2})\s*%/iu);
  if (m) { const pct = Number(m[2]); if (pct > 0 && pct <= 95) return { small: m[1] ? 'až' : 'sleva', big: `${pct} %`, kind: 'pct' }; }
  m = t.match(/(až\s+)?(\d{1,3}(?:[ .]\d{3})*|\d+)\s*(?:Kč|,-\s*Kč|CZK)/iu);
  if (m) { const kc = Number(m[2].replace(/\D/g, '')); if (kc > 0 && kc < 100000) return { small: m[1] ? 'až' : 'sleva', big: number_format(kc, 0, ',', ' ') + ' Kč', kind: 'kc' }; }
  if (U(/doprav\w*\s+zdarma|poštovné\s+zdarma|doručení\s+zdarma/iu).test(t)) return { small: '', big: 'Doprava zdarma', kind: 'text' };
  m = t.match(U(/\b(\d)\s*\+\s*(\d)\b/u));
  if (m) return { small: 'akce', big: `${m[1]}+${m[2]}`, kind: 'pct' };
  if (/dárek|dárk/iu.test(t)) return { small: '', big: 'Dárek', kind: 'text' };
  if (U(/\bzdarma\b/iu).test(t)) return { small: '', big: 'Zdarma', kind: 'text' };
  if (Number(type) === 3) return { small: '', big: 'Akce', kind: 'type' };
  return { small: '', big: 'Kód', kind: 'type' };
}
export function kuponmat_v2_coupon_value_html(title: string, type: number = 1): string {
  const v = kuponmat_v2_coupon_value(title, type);
  const cls = 'km-coupon-value' + (v.kind === 'text' ? ' is-text' : '') + (v.kind === 'type' ? ' is-type' : '');
  return `<span class="${cls}">` + (v.small !== '' ? `<small>${esc_html(v.small)}</small>` : '') + `<strong>${esc_html(v.big)}</strong></span>`;
}
export function kuponmat_coupon_badge(type: number, postId: number): string {
  switch (Number(type)) {
    case 1: return '<span class="km-badge km-badge-code">Kód</span>';
    case 2: return '<span class="km-badge km-badge-code">Kupón</span>';
    case 3: return km_kasina_is_coupon(postId) ? '<span class="km-badge km-badge-deal">Bonus</span>' : '<span class="km-badge km-badge-deal">Sleva</span>';
    default: return '';
  }
}
export function kuponmat_expire_text(p: Post): string {
  const ts = kuponmat_v2_expire_ts(p);
  if (!ts) {
    const v = kuponmat_v2_verified_dm();
    if (v !== '' && kuponmat_v2_in_feed(p.id)) return `<span class="km-expire km-expire--ok">Ověřeno ${esc_html(v)}</span>`;
    return '<span class="km-expire km-expire--none">Platnost neuvedena</span>';
  }
  const attr = ` data-expire-ts="${ts}"`;
  const now = time();
  if (ts <= now) return `<span class="km-expire expired"${attr}>Skončilo ${esc_html(kuponmat_v2_dm(ts))}</span>`;
  if (ts - now < 86400) return `<span class="km-expire soon km-expire--live"${attr}>Končí za ${Math.ceil((ts - now) / 3600)} h</span>`;
  const days = kuponmat_v2_days_left(ts);
  if (days <= 0) return `<span class="km-expire soon"${attr}>Končí dnes</span>`;
  if (days <= 7) return `<span class="km-expire soon"${attr}>${days === 1 ? 'Končí zítra' : `Končí za ${days} ${days <= 4 ? 'dny' : 'dní'}`}</span>`;
  return `<span class="km-expire"${attr}>Platí do ${esc_html(kuponmat_v2_dm(ts))}</span>`;
}
/** couponis_get_coupon_action_link_atts() — href = current request path + #o-ID when the coupon has an affiliate link. */
export function couponis_get_coupon_action_link_atts(p: Post, requestUri = LOOP.requestUri): string {
  let href = `#o-${p.id}`;
  let dataHref = '';
  if (String(get_post_meta(p.id, 'coupon_affiliate') || '') !== '') {
    href = requestUri + href;
    dataHref = `${SITE}/?cout=${p.id}`;
  }
  return `class="coupon-action-button header-alike" href="${esc_attr(href)}" ` + (dataHref ? `data-affiliate="${esc_url(dataHref)}" target="_blank"` : '') + ' rel="nofollow"';
}
export function kuponmat_cta_button(type: number, p: Post, requestUri = LOOP.requestUri): string {
  const atts = couponis_get_coupon_action_link_atts(p, requestUri);
  let link: string;
  if (type == 3 && km_kasina_is_coupon(p.id)) link = `<a ${atts}><span class="code-text-full">Získat bonus</span>`;
  else if (type == 3) link = `<a ${atts}><span class="code-text-full">Získejte slevu</span>`;
  else if (type == 1 || type == 2) {
    const code = String(get_post_meta(p.id, 'coupon_code') ?? '');
    const partial = code !== '' && code !== '0' ? code.slice(-3) : '...';
    link = `<a ${atts}><span class="code-text">Získejte kód</span><span class="partial-code">${esc_html(partial)}</span>`;
  } else link = `<a ${atts}><span class="code-text-full">Získejte slevu</span>`;
  return link + '</a>';
}
export const kuponmat_v2_dead_button = () => '<span class="coupon-action-button km-cta-dead" aria-disabled="true"><span class="code-text-full">Skončilo</span></span>';

/* ---------------------------------------------------------------- votes.php */
export function kuponmat_vote_counts(id: number) {
  const n = (k: string) => parseInt(String(get_post_meta(id, k) || 0), 10) || 0;
  const used = n('_km_v_u') + (parseInt(String(get_post(id)?.cdata?.used ?? 0), 10) || 0);
  return { w: n('_km_v_w'), f: n('_km_v_f'), u: used, flagged: String(get_post_meta(id, '_km_flagged') ?? '') === '1' };
}
export function kuponmat_votes_line_html(id: number): string {
  const c = kuponmat_vote_counts(id);
  const res = c.w + c.f;
  const bits: string[] = [];
  if (c.u >= 3) bits.push(`<span class="km-vote-used">Použito ${c.u}×</span>`);
  if (res >= 3) bits.push(`<span class="km-vote-ok">Fungovalo ${Math.round((100 * c.w) / res)} %</span>`);
  if (c.flagged) bits.push('<span class="km-vote-warn">Někteří uživatelé hlásí, že nefunguje</span>');
  if (!bits.length) return '';
  return `<div class="km-votes" data-km-votes="${id}">` + bits.join('<span class="km-vote-sep" aria-hidden="true"> · </span>') + '</div>';
}

/* ---------------------------------------------------------------- discount sorting / grouping (redesign.php) */
const _disc = new Map<number, { pct: number; czk: number; upto: boolean }>();
export function kuponmat_v2_discount_info(postId: number): { pct: number; czk: number; upto: boolean } {
  if (_disc.has(postId)) return _disc.get(postId)!;
  const t = html_entity_decode(km_get_the_title(postId)).toLocaleLowerCase('cs');
  const out = { pct: 0, czk: 0, upto: false };
  if (!/doprav|poštovn|postovn|výdejn|vydejn|osobní odběr|osobni odber/u.test(t)) {
    const pm = [...t.matchAll(/(\d{1,2})\s?%/gu)];
    if (pm.length) {
      out.pct = Math.max(...pm.map((m) => Number(m[1])));
      out.upto = U(/\baž\b|\baz\b|\bdo\s\d{1,2}\s?%/u).test(t);
    }
    if (/slev|dolů|dolu|zpět|zpet|kredit|ušetř|usetr/u.test(t)) {
      // PHP works on bytes: offsets for the „nad/za/od…“ look-behind are taken on the prefix substring
      for (const m of t.matchAll(U(/(?<!\d)(\d{1,3}(?:[ \u00a0]\d{3})+|\d+)\s?(?:kč|kc\b|,-)/gu))) {
        if (U(/(?:\bnad|\bza|\bod|\bdo|\bpři nákupu|\bpri nakupu|\bcena|\bjen)\s*$/u).test(t.slice(0, m.index))) continue;
        const v = Number(m[1].replace(/\D/g, ''));
        if (v < 20) continue;
        out.czk = v;
        break;
      }
    }
  }
  _disc.set(postId, out);
  return out;
}
const hasCode = (id: number) => String(get_post_meta(id, 'coupon_code') ?? '').trim() !== '';
/** kuponmat_v2_sort_by_discount: codes → concrete discount → rest; Kč → fixed % → „až %“, highest first, stable. */
export function kuponmat_v2_sort_by_discount(posts: Post[]): Post[] {
  const keyed = posts.map((p, i) => {
    const d = kuponmat_v2_discount_info(p.id);
    const hc = hasCode(p.id) ? 1 : 0, hd = d.pct > 0 || d.czk > 0 ? 1 : 0;
    const tier = d.czk > 0 ? 0 : d.pct > 0 && !d.upto ? 1 : d.pct > 0 ? 2 : 3;
    return { k: [-hc, -hd, tier, -d.czk, -d.pct, i], p };
  });
  keyed.sort((a, b) => { for (let i = 0; i < a.k.length; i++) if (a.k[i] !== b.k[i]) return a.k[i] - b.k[i]; return 0; });
  return keyed.map((x) => x.p);
}
export function kuponmat_v2_coupon_group(postId: number): string {
  if (hasCode(postId)) return 'kody';
  const d = kuponmat_v2_discount_info(postId);
  if (d.pct > 0 || d.czk > 0) return 'slevy';
  const t = km_get_the_title(postId).toLocaleLowerCase('cs');
  if (/doprav|poštovn|postovn|výdejn|vydejn|osobní odběr|osobni odber/u.test(t)) return 'doprava';
  if (/newsletter|odběr novinek|odber novinek|první nákup|prvni nakup|registrac|uvítac|uvitac/u.test(t)) return 'newsletter';
  if (U(/klub|věrnost|vernost|bonus|body\b|program|cashback|karta|členstv|clenstv/u).test(t)) return 'klub';
  if (/vrácení|vraceni|vrátit|reklamac|záruk|zaruk|výměn|vymen/u.test(t)) return 'vraceni';
  if (/splátk|splatk|na splátky|platb|poukaz|dárkov|darkov/u.test(t)) return 'splatky';
  if (/výprodej|vyprodej|outlet|doprodej|akce|sleva|slevy|bazar|rozbalen/u.test(t)) return 'vyprodej';
  return 'ostatni';
}
export function kuponmat_v2_coupon_group_labels(shop: string): Record<string, string> {
  return {
    kody: 'Slevové kódy ' + shop, slevy: 'Slevy bez kódu ' + shop, doprava: 'Doprava a osobní odběr ' + shop,
    newsletter: 'Sleva za registraci a newsletter ' + shop, klub: 'Věrnostní program a bonusy ' + shop, vyprodej: 'Akce, výprodej a outlet ' + shop,
    splatky: 'Splátky, poukazy a platba ' + shop, vraceni: 'Vrácení zboží a záruka ' + shop, ostatni: 'Další nabídky ' + shop,
  };
}

/* ---------------------------------------------------------------- templates */
const norm = (s: string) => html_entity_decode(wp_strip_all_tags(html_entity_decode(String(s)))).replace(/\s+/gu, ' ').trim().toLocaleLowerCase('cs');
/** get_the_excerpt(): manual excerpt as stored; else wp_trim_excerpt (the_content filters, strip tags, 55 words, more = '...'). */
export function coupon_excerpt(p: Post): string {
  if (p.excerpt && p.excerpt !== '') return p.excerpt;
  const txt = wp_strip_all_tags(the_content(String(p.content || '').replace(/<!--[\s\S]*?-->/g, '')));
  const words = txt.split(/[\n\r\t ]+/).filter((w) => w !== '');
  return words.length > 55 ? words.slice(0, 55).join(' ') + '...' : words.join(' ');
}

/** includes/coupon-list-item.php — exact echo output. */
export function renderCouponListItem(p: Post, ctx: Partial<LoopContext> = {}): string {
  const isStoreTax = ctx.isStoreTax ?? LOOP.isStoreTax;
  const requestUri = ctx.requestUri ?? LOOP.requestUri;
  const store = kuponmat_get_coupon_store(p.id);
  const type = kuponmat_v2_coupon_type(p);
  const isExclusive = couponis_is_exclusive(p);
  const title = km_get_the_title(p);
  let ct = kuponmat_clean_coupon_title(title);
  if (store && isStoreTax) {
    const sn = html_entity_decode(store.name).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'); // preg_quote (u-mode safe subset)
    const t2 = ct.replace(new RegExp(`\\s+(?:na|v|ve|u|od|z|pro)\\s+${sn}\\s*$`, 'iu'), '');
    if (mb_strlen(t2) >= 12) ct = t2;
  }
  const expTs = kuponmat_v2_expire_ts(p);
  const isExpired = expTs ? expTs <= time() : kuponmat_coupon_is_expired(p);
  if (!isExpired) PAGE_COUPONS.push(ct);
  let excerpt = coupon_excerpt(p).trim();
  if (excerpt !== '') {
    const e = norm(excerpt), h = norm(ct), h2 = norm(title);
    if (e === h || e === h2 || h2.startsWith(e) || (e.startsWith(h) && mb_strlen(e) - mb_strlen(h) < 20)) excerpt = '';
  }
  const showStore = !!store && !isStoreTax;
  let icon = '';
  if (store) {
    const imgId = get_term_meta(store.id, 'store_image');
    icon = kuponmat_get_store_logo_simple(imgId, store.name + ' logo', 'medium', 'km-store-logo-coupon');
  }
  return `
<div class="km-coupon-list-item${isExpired ? ' km-coupon-expired' : ''}" data-km-id="${p.id}" data-km-store="${store ? esc_attr(store.slug) : ''}">
    <div class="km-coupon-list-icon">
        ${icon}    </div>
    <div class="km-coupon-list-content">
        ${showStore ? `            <span class="km-coupon-list-store">${esc_html(store!.name)}</span>
        ` : ''}        <h3>${esc_html(ct)}</h3>
        ${excerpt !== '' ? `        <p>${esc_html(excerpt)}</p>
        ` : ''}        <div class="km-coupon-list-meta">
            ${kuponmat_coupon_badge(type, p.id)}            ${isExclusive ? `                <span class="km-badge km-badge-exclusive">Exkluzivní</span>
            ` : ''}            ${kuponmat_expire_text(p)}        </div>
        ${kuponmat_votes_line_html(p.id)}    </div>
    <div class="km-coupon-list-action km-cut km-cut--v">
        ${kuponmat_v2_coupon_value_html(ct, type)}        ${isExpired ? kuponmat_v2_dead_button() : kuponmat_cta_button(type, p, requestUri)}    </div>
</div>
`;
}

/** includes/coupon-card.php — exact echo output (homepage grid). */
export function renderCouponCard(p: Post, ctx: Partial<LoopContext> = {}): string {
  const requestUri = ctx.requestUri ?? LOOP.requestUri;
  const store = kuponmat_get_coupon_store(p.id);
  const type = kuponmat_v2_coupon_type(p);
  const isExclusive = couponis_is_exclusive(p);
  const title = km_get_the_title(p);
  const storeBlock = store ? `<div class="km-coupon-card-store">
            ${kuponmat_get_store_image(store.id, 'kuponmat-store-logo')}            <span>${esc_html(store.name)}</span>
        </div>
        ` : '';
  return `
<div class="km-coupon-card" data-km-id="${p.id}" data-km-store="${store ? esc_attr(store.slug) : ''}">
    <div class="km-coupon-card-top">
        ${storeBlock}
        <h3>${title}</h3>

        <div class="km-coupon-card-badges">
            ${kuponmat_coupon_badge(type, p.id)}            ${isExclusive ? `                <span class="km-badge km-badge-exclusive">Exkluzivní</span>
            ` : ''}            ${kuponmat_expire_text(p)}        </div>
        ${kuponmat_votes_line_html(p.id)}    </div>
    <div class="km-coupon-card-bottom km-cut km-cut--h">
        ${kuponmat_v2_coupon_value_html(title, type)}        ${kuponmat_cta_button(type, p, requestUri)}    </div>
</div>
`;
}
