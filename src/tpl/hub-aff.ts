/**
 * Port of includes/affiliate-registry.php: kuponmat_affiliate_network(), kuponmat_aff_registry(), kuponmat_aff_rewrite().
 * Used by the Black Friday status list (km_bf_status_html). The registry is built from coupon_affiliate metas of published
 * coupons, term meta store_url and option km_aff_manual, exactly like the PHP (the live copy is a 6 h transient).
 */
import { db } from '../wp/db';
import { get_option } from '../wp/wp';

export function kuponmat_affiliate_network(url: string): string {
  const u = String(url).toLowerCase();
  const map: Record<string, string[]> = {
    ehub: ['ehub.cz'],
    cj: ['dpbolvw.net', 'anrdoezrs.net', 'kqzyfj.com', 'jdoqocy.com', 'tkqlhce.com', 'emjcd.com', 'ftjcfx.com', 'afcyhf.com'],
    affiliateport: ['affiliateport.eu', 'affiliateport.com'],
    dognet: ['dognet.com', 'dognet.sk', 'dognet.cz'],
    espoluprace: ['espoluprace.cz'],
    affial: ['affial.com', 'a_aid=637035ea64181'],
    tradedoubler: ['tradedoubler.com', 'tradedoubler.net'],
    awin: ['awin1.com', 'zenaps.com'],
    admitad: ['admitad.com', 'lenkmio.com'],
    tradetracker: ['tradetracker.net'],
    affilmaster: ['affilmaster.com'],
    'tipsport-partner': ['partnerredirectaction.do'],
  };
  for (const [net, hosts] of Object.entries(map)) for (const h of hosts) if (u.includes(h)) return net;
  if (/[?&](a_box|a_aid|a_bid)=/i.test(u)) return 'abox';
  if (/[?&](idp|banner_id)=/i.test(u)) return 'vlastni-program';
  if (/[?&]utm_term=q6q55khb\b/i.test(u)) return 'slevomat-partner';
  if (/[?&]ap=WW19WZ\b/i.test(u)) return 'vlastni-program';
  return 'BEZ-ATRIBUCE';
}

/** parse_url($u, PHP_URL_HOST) without www. */
export function kuponmat_aff_host(url: string): string {
  const m = String(url).match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^:/?#]*)/i);
  return (m ? m[1].toLowerCase() : '').replace(/^www\./, '');
}
function queryOf(url: string): string {
  const m = String(url).match(/^[^?#]*\?([^#]*)/);
  return m ? m[1] : '';
}
/** parse_str() (flat keys only). */
function parse_str(q: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of q.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = decodeURIComponent((i < 0 ? part : part.slice(0, i)).replace(/\+/g, ' '));
    let v = i < 0 ? '' : part.slice(i + 1).replace(/\+/g, ' ');
    try { v = decodeURIComponent(v); } catch { /* keep raw */ }
    out[k] = v;
  }
  return out;
}
export function kuponmat_aff_destination(aff: string): string {
  const q = parse_str(queryOf(aff));
  for (const k of ['desturl', 'url', 'u']) if (q[k] && /^https?:\/\//i.test(q[k])) return q[k];
  return '';
}
/** rawurlencode() */
export const rawurlencode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

type Profile = Record<string, any> & { net: string };
let _reg: Map<string, Profile> | null = null;
export function kuponmat_aff_registry(): Map<string, Profile> {
  if (_reg) return _reg;
  const items: [string, string][] = [];
  const AFF_RE = /ehub\.cz|dognet|dpbolvw|anrdoezrs|kqzyfj|jdoqocy|tkqlhce|a_aid=|a_box=|affiliateport|espoluprace/i;
  const coupons = (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish').sort((a, b) => a.id - b.id);
  for (const p of coupons) {
    const aff = String(p.meta.coupon_affiliate ?? '');
    if (aff === '' || !AFF_RE.test(aff)) continue;
    items.push([aff, String(p.meta.coupon_url ?? '')]);
  }
  for (const t of db().terms) {
    const su = t.meta?.store_url;
    const v = Array.isArray(su) ? su[0] : su;
    if (v != null && String(v) !== '') items.push([String(v), '']);
  }
  const cand = new Map<string, Map<string, [number, Profile]>>();
  for (const [aff, url] of items) {
    const net = kuponmat_affiliate_network(aff);
    if (net === 'BEZ-ATRIBUCE' || net === 'vlastni-program') continue;
    const dest = kuponmat_aff_destination(aff);
    let host = dest !== '' ? kuponmat_aff_host(dest) : '';
    if (host === '' && (net === 'abox' || net === 'affial')) host = kuponmat_aff_host(aff);
    if (host === '' && url !== '') host = kuponmat_aff_host(url);
    if (host === '' || /(ehub\.cz|dognet|dpbolvw|anrdoezrs|kqzyfj|jdoqocy|tkqlhce|affiliateport|espoluprace|affial\.com)/.test(host)) continue;
    const q = parse_str(queryOf(aff));
    let p: Profile | null = null;
    if (net === 'ehub' && q.a_aid && q.a_bid) p = { net: 'ehub', a_aid: q.a_aid, a_bid: q.a_bid };
    else if (net === 'dognet' && q.chid) p = { net: 'dognet', chid: q.chid };
    else if (net === 'cj') {
      const base = aff.split('?')[0].replace(/^(https?:\/\/[^/]+\/click-\d+-\d+).*$/, '$1');
      if (/^https?:\/\/[^/]+\/click-\d+-\d+$/.test(base)) p = { net: 'cj', base };
    } else if (net === 'abox' || net === 'affial') {
      const keep: Record<string, string> = {};
      for (const k of ['a_aid', 'a_bid', 'a_box', 'utm_source', 'utm_medium', 'utm_campaign']) if (q[k]) keep[k] = q[k];
      if (keep.a_aid || keep.a_box) p = { net: 'params', params: keep, label: net };
    } else if (net === 'affiliateport' || net === 'espoluprace') {
      p = { net: 'base', base: aff.split('#')[0], label: net };
    }
    if (!p) continue;
    const sig = JSON.stringify(p);
    if (!cand.has(host)) cand.set(host, new Map());
    const m = cand.get(host)!;
    if (!m.has(sig)) m.set(sig, [0, p]);
    m.get(sig)![0]++;
  }
  const prio: Record<string, number> = { ehub: 5, dognet: 4, cj: 4, params: 3, base: 1 };
  const reg = new Map<string, Profile>();
  for (const [host, profiles] of cand) {
    const list = [...profiles.values()].sort((a, b) => (prio[b[1].net] ?? 0) - (prio[a[1].net] ?? 0) || b[0] - a[0]);
    reg.set(host, list[0][1]);
  }
  const manual = get_option<any>('km_aff_manual', {});
  if (manual && typeof manual === 'object') {
    for (const [h, p] of Object.entries(manual)) if (p && typeof p === 'object' && (p as any).net) reg.set(kuponmat_aff_host('https://' + h), p as Profile);
  }
  return (_reg = reg);
}

let _noaff: string[] | null = null;
export function kuponmat_aff_noaff(host: string): boolean {
  _noaff ??= [...new Set(['cedok.cz', ...((get_option<string[]>('km_aff_noaff', []) || []) as string[])])];
  return _noaff.some((h) => host === h || host.endsWith('.' + h));
}

/** kuponmat_aff_rewrite() */
export function kuponmat_aff_rewrite(url: string): string {
  url = String(url);
  if (url === '' || !/^https?:\/\//i.test(url)) return url;
  if (kuponmat_affiliate_network(url) !== 'BEZ-ATRIBUCE') {
    const dest = kuponmat_aff_destination(url);
    if (dest !== '' && kuponmat_aff_noaff(kuponmat_aff_host(dest))) return dest;
    if (/a_aid=/i.test(url) && !/a_bid=/i.test(url)) {
      const p = kuponmat_aff_registry().get(kuponmat_aff_host(url));
      const m = p && p.net === 'pap' ? String(p.base).match(/a_bid=(\w+)/) : null;
      if (m) {
        const h = url.indexOf('#');
        const frag = h >= 0 ? url.slice(h) : '';
        return (h >= 0 ? url.slice(0, h) : url) + '&a_bid=' + m[1] + frag;
      }
    }
    return url;
  }
  const host = kuponmat_aff_host(url);
  if (kuponmat_aff_noaff(host)) return url;
  const reg = kuponmat_aff_registry();
  let p = reg.get(host);
  if (!p) {
    const parts = host.split('.');
    while (!p && parts.length > 2) { parts.shift(); p = reg.get(parts.join('.')); }
  }
  if (!p) return url;
  const enc = rawurlencode(url);
  switch (p.net) {
    case 'ehub': return `https://ehub.cz/system/scripts/click.php?a_aid=${rawurlencode(p.a_aid)}&a_bid=${rawurlencode(p.a_bid)}&desturl=${enc}`;
    case 'dognet': return `https://go.dognet.com/?chid=${rawurlencode(p.chid)}&url=${enc}`;
    case 'cj': return `${p.base}?url=${enc}`;
    case 'awin': return `https://www.awin1.com/cread.php?awinmid=${rawurlencode(p.mid)}&awinaffid=${rawurlencode(p.affid)}&ued=${enc}`;
    case 'params': {
      const have = parse_str(queryOf(url));
      const add = Object.entries(p.params as Record<string, string>).filter(([k]) => !(k in have));
      if (!add.length) return url;
      const h = url.indexOf('#');
      const frag = h >= 0 ? url.slice(h) : '';
      const u = h >= 0 ? url.slice(0, h) : url;
      // http_build_query: urlencode (spaces as +)
      const qs = add.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v).replace(/%20/g, '+').replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`).join('&');
      return u + (u.includes('?') ? '&' : '?') + qs + frag;
    }
    case 'pap': return `${p.base}&desturl=${enc}`;
    case 'base': return String(p.base);
  }
  return url;
}
