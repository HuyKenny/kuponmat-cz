/**
 * Outgoing affiliate clicks at build time — port of kuponmat_affiliate_out() (functions.php), the mu-plugin
 * km-fast-out.php and includes/affiliate-registry.php (kuponmat_aff_registry / kuponmat_aff_rewrite /
 * kuponmat_aff_out_fix / kuponmat_aff_noaff). Live answers `/?cout=|sout=|dout=|csout=<id>` with a 302 to the
 * resolved URL; the static site ships the resolved URLs in sharded JSON (/km-data/o/<id % 128>.json) and
 * km-out.js does location.replace().
 */
import { db, type Post, type Term } from '../wp/db';
import { get_option } from '../wp/wp';

export const OUT_SHARDS = 128;
const COLL = new Intl.Collator('und', { sensitivity: 'base' });

/* ---------- PHP helpers ---------- */
/** rawurlencode (RFC 3986). */
export function rawurlencode(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}
/** urlencode (http_build_query, RFC 1738: space → +). */
function urlencode(s: string): string {
  return rawurlencode(s).replace(/%20/g, '+').replace(/%7E/g, '~').replace(/~/g, '%7E');
}
function urldecode(s: string): string {
  try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; }
}
/** parse_url($u, PHP_URL_HOST) */
function urlHost(u: string): string {
  const m = String(u).match(/^[a-z][a-z0-9+.\-]*:\/\/([^/?#]*)/i);
  if (!m) return '';
  return m[1].replace(/^.*@/, '').replace(/:\d*$/, '');
}
/** parse_url($u, PHP_URL_QUERY) */
function urlQuery(u: string): string {
  const s = String(u).split('#')[0];
  const i = s.indexOf('?');
  return i < 0 ? '' : s.slice(i + 1);
}
/** parse_str() — flat keys only (enough for tracking params). */
function parse_str(q: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of q.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    let k = urldecode(i < 0 ? part : part.slice(0, i));
    const v = i < 0 ? '' : urldecode(part.slice(i + 1));
    k = k.replace(/[ .]/g, '_');
    if (k.includes('[')) continue;
    out[k] = v;
  }
  return out;
}
function http_build_query(o: Record<string, string>): string {
  return Object.entries(o).map(([k, v]) => `${urlencode(k)}=${urlencode(String(v))}`).join('&');
}

/* ---------- affiliate-registry.php ---------- */
const NET_MAP: [string, string[]][] = [
  ['ehub', ['ehub.cz']],
  ['cj', ['dpbolvw.net', 'anrdoezrs.net', 'kqzyfj.com', 'jdoqocy.com', 'tkqlhce.com', 'emjcd.com', 'ftjcfx.com', 'afcyhf.com']],
  ['affiliateport', ['affiliateport.eu', 'affiliateport.com']],
  ['dognet', ['dognet.com', 'dognet.sk', 'dognet.cz']],
  ['espoluprace', ['espoluprace.cz']],
  ['affial', ['affial.com', 'a_aid=637035ea64181']],
  ['tradedoubler', ['tradedoubler.com', 'tradedoubler.net']],
  ['awin', ['awin1.com', 'zenaps.com']],
  ['admitad', ['admitad.com', 'lenkmio.com']],
  ['tradetracker', ['tradetracker.net']],
  ['affilmaster', ['affilmaster.com']],
  ['tipsport-partner', ['partnerredirectaction.do']],
];
export function kuponmat_affiliate_network(url: string): string {
  const u = String(url).toLowerCase();
  for (const [net, hosts] of NET_MAP) for (const h of hosts) if (u.includes(h)) return net;
  if (/[?&](a_box|a_aid|a_bid)=/i.test(u)) return 'abox';
  if (/[?&](idp|banner_id)=/i.test(u)) return 'vlastni-program';
  if (/[?&]utm_term=q6q55khb\b/i.test(u)) return 'slevomat-partner';
  if (/[?&]ap=WW19WZ\b/i.test(u)) return 'vlastni-program';
  return 'BEZ-ATRIBUCE';
}
export function kuponmat_aff_host(url: string): string {
  return urlHost(String(url)).toLowerCase().replace(/^www\./, '');
}
function kuponmat_aff_destination(aff: string): string {
  const q = parse_str(urlQuery(aff));
  for (const k of ['desturl', 'url', 'u']) if (q[k] && /^https?:\/\//i.test(q[k])) return q[k];
  return '';
}

type Profile = Record<string, any> & { net: string };
let _reg: Record<string, Profile> | null = null;
function kuponmat_aff_registry(): Record<string, Profile> {
  if (_reg) return _reg;
  const items: [string, string][] = [];
  const LIKE = /(ehub\.cz|dognet|dpbolvw|anrdoezrs|kqzyfj|jdoqocy|tkqlhce|a_aid=|a_box=|affiliateport|espoluprace)/;
  const coupons = (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish').sort((a, b) => a.id - b.id);
  for (const p of coupons) {
    const aff = String(p.meta.coupon_affiliate ?? '');
    if (aff === '' || !LIKE.test(aff)) continue;
    items.push([aff, String(p.meta.coupon_url ?? '')]);
  }
  for (const t of [...db().terms].sort((a, b) => a.id - b.id)) {
    const su = t.meta?.store_url;
    if (su !== undefined && su !== null && String(su) !== '') items.push([String(su), '']);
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
    const q = parse_str(urlQuery(aff));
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
    const sig = p.net + '|' + JSON.stringify(p);
    if (!cand.has(host)) cand.set(host, new Map());
    const m = cand.get(host)!;
    if (!m.has(sig)) m.set(sig, [0, p]);
    m.get(sig)![0]++;
  }
  const prio: Record<string, number> = { ehub: 5, dognet: 4, cj: 4, params: 3, base: 1 };
  const reg: Record<string, Profile> = {};
  for (const [host, profiles] of cand) {
    const arr = [...profiles.values()]; // insertion order; JS sort is stable like PHP 8 uasort
    arr.sort((a, b) => (prio[b[1].net] ?? 0) - (prio[a[1].net] ?? 0) || b[0] - a[0]);
    reg[host] = arr[0][1];
  }
  const manual = get_option<Record<string, any>>('km_aff_manual', {}) || {};
  for (const [h, p] of Object.entries(manual)) if (p && typeof p === 'object' && p.net) reg[kuponmat_aff_host('https://' + h)] = p as Profile;
  _reg = reg;
  return reg;
}
let _noaff: string[] | null = null;
function kuponmat_aff_noaff(host: string): boolean {
  if (!_noaff) _noaff = [...new Set(['cedok.cz', ...((get_option<string[]>('km_aff_noaff', []) || []) as string[])])];
  return _noaff.some((h) => host === h || host.endsWith('.' + h));
}
export function kuponmat_aff_rewrite(url0: string): string {
  let url = String(url0);
  if (url === '' || !/^https?:\/\//i.test(url)) return url;
  if (kuponmat_affiliate_network(url) !== 'BEZ-ATRIBUCE') {
    const dest = kuponmat_aff_destination(url);
    if (dest !== '' && kuponmat_aff_noaff(kuponmat_aff_host(dest))) return dest;
    if (/a_aid=/i.test(url) && !/a_bid=/i.test(url)) {
      const p = kuponmat_aff_registry()[kuponmat_aff_host(url)];
      const m = p && p.net === 'pap' ? String(p.base).match(/a_bid=(\w+)/) : null;
      if (m) {
        let frag = '';
        const h = url.indexOf('#');
        if (h >= 0) { frag = url.slice(h); url = url.slice(0, h); }
        return url + '&a_bid=' + m[1] + frag;
      }
    }
    return url;
  }
  const host = kuponmat_aff_host(url);
  if (kuponmat_aff_noaff(host)) return url;
  const reg = kuponmat_aff_registry();
  let p = reg[host];
  if (!p) {
    const parts = host.split('.');
    while (!p && parts.length > 2) { parts.shift(); p = reg[parts.join('.')]; }
  }
  if (!p) return url;
  const enc = rawurlencode(url);
  switch (p.net) {
    case 'ehub': return `https://ehub.cz/system/scripts/click.php?a_aid=${rawurlencode(p.a_aid)}&a_bid=${rawurlencode(p.a_bid)}&desturl=${enc}`;
    case 'dognet': return `https://go.dognet.com/?chid=${rawurlencode(p.chid)}&url=${enc}`;
    case 'cj': return `${p.base}?url=${enc}`;
    case 'awin': return `https://www.awin1.com/cread.php?awinmid=${rawurlencode(String(p.mid))}&awinaffid=${rawurlencode(String(p.affid))}&ued=${enc}`;
    case 'params': {
      const have = parse_str(urlQuery(url));
      const add: Record<string, string> = {};
      for (const [k, v] of Object.entries(p.params || {})) if (!(k in have)) add[k] = String(v);
      if (!Object.keys(add).length) return url;
      let frag = '';
      const h = url.indexOf('#');
      if (h >= 0) { frag = url.slice(h); url = url.slice(0, h); }
      return url + (url.includes('?') ? '&' : '?') + http_build_query(add) + frag;
    }
    case 'pap': return `${p.base}&desturl=${enc}`;
    case 'base': return String(p.base);
  }
  return url;
}
function isTracking(url: string): boolean {
  return url !== '' && /^https?:\/\//i.test(url) && kuponmat_affiliate_network(url) !== 'BEZ-ATRIBUCE';
}
function kuponmat_aff_out_fix(external: string, type: string, id: number): string {
  if (!isTracking(external)) return external;
  if (type === 'sout') {
    const clean = String(db().termById.get(id)?.meta?._km_clean_url ?? '');
    return clean !== '' ? clean : external;
  }
  if (type === 'cout') {
    const clean = String(db().postById.get(id)?.meta?.coupon_url ?? '');
    if (clean !== '' && !isTracking(clean) && kuponmat_aff_noaff(kuponmat_aff_host(clean))) return clean;
  }
  return external;
}
/** Full out pipeline (km-fast-out.php): fix → rewrite → strip CR/LF/NUL → must be http(s). '' = no redirect. */
export function outUrl(external: string, type: string, id: number): string {
  if (!external || id <= 0) return '';
  let x = kuponmat_aff_out_fix(String(external), type, id);
  x = kuponmat_aff_rewrite(x);
  x = x.replace(/[\r\n\0]/g, '').trim();
  return /^https?:\/\//i.test(x) ? x : '';
}

/* ---------- shards ---------- */
function firstStore(p: Post): Term | null {
  const ts: Term[] = [];
  for (const tt of p.tt) { const t = db().termByTT.get(tt); if (t && t.tax === 'coupon-store') ts.push(t); }
  ts.sort((a, b) => COLL.compare(a.name, b.name) || a.id - b.id);
  return ts[0] ?? null;
}
const meta = (p: Post, k: string): string => { const v = p.meta?.[k]; return v === undefined || v === null ? '' : typeof v === 'object' ? String((v as any).__multi__?.[0] ?? '') : String(v); };

/**
 * Shard n: { s: { termId: [sout url|'' , slug] }, c: { postId: [cout, dout, csout, storeSlug, hasCode 0|1] } }
 * (term ids and post ids are separate number spaces, hence two maps). Only entries with something to do.
 */
let _shards: any[] | null = null;
export function outShards(): any[] {
  if (_shards) return _shards;
  const shards = Array.from({ length: OUT_SHARDS }, () => ({ s: {} as Record<string, any>, c: {} as Record<string, any> }));
  for (const t of db().terms) {
    if (t.tax !== 'coupon-store') continue;
    shards[t.id % OUT_SHARDS].s[t.id] = [outUrl(String(t.meta?.store_url ?? ''), 'sout', t.id), t.slug];
  }
  for (const p of db().postsByType.get('coupon') || []) {
    const cout = outUrl(meta(p, 'coupon_affiliate'), 'cout', p.id);
    const dout = outUrl(meta(p, 'coupon_url'), 'dout', p.id);
    const csout = outUrl(meta(p, 'coupon_spec_link'), 'csout', p.id);
    if (!cout && !dout && !csout) continue;
    const st = firstStore(p);
    shards[p.id % OUT_SHARDS].c[p.id] = [cout, dout, csout, st ? st.slug : '', meta(p, 'coupon_code').trim() !== '' ? 1 : 0];
  }
  _shards = shards;
  return shards;
}
