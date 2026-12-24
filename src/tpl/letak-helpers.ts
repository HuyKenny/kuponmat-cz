/**
 * Port of includes/letaky.php (section "Letáky"): CPT km_letak (/letak/<slug>/), taxonomy km_letak_obchod
 * (/letaky/<chain>/), helpers, SEO title/description/robots filters, SaleEvent schema, FAQ, "next week" block,
 * the product table from the static /akce/ section (index.json) and the rozcestnik-letaku.xml sitemap.
 *
 * Dates: km_letak_od / km_letak_do are 'Y-m-d' strings. PHP formats them via strtotime()+date() in UTC, which is
 * the same calendar day, so they are formatted straight from the string here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { db, type Post, type Term } from '../wp/db';
import {
  SITE, current_time, esc_attr, esc_html, esc_url, get_post_meta, get_term_meta, get_the_title, get_permalink, get_term_link,
  number_format_i18n, sanitize_title, uploadUrl, wp_get_post_terms, remove_accents,
} from '../wp/wp';
import { kuponmat_cs_plural } from '../wp/theme';

export const KM_LETAK_CPT = 'km_letak';
export const KM_LETAK_TAX = 'km_letak_obchod';
export const KM_LETAK_UPLOAD = 'letaky';
/** get_option('posts_per_page') — main query of the taxonomy archive, only decides how many /page/N/ exist. */
export const LETAK_TAX_PER_PAGE = 9;

/* ---------------------------------------------------------------- helpers (section 2) */
export const km_letak_obchod_vypnuty = (termId: number) => String(get_term_meta(termId, 'km_lo_vypnuto') ?? '') === '1';
export const km_letak_od = (id: number) => String(get_post_meta(id, 'km_letak_od') ?? '');
export const km_letak_do = (id: number) => String(get_post_meta(id, 'km_letak_do') ?? '');
export const km_letak_dnes = () => String(current_time('Y-m-d'));

export function km_letak_je_aktualni(id: number): boolean {
  const od = km_letak_od(id), d = km_letak_do(id);
  if (od === '' || d === '') return false;
  const dnes = km_letak_dnes();
  return od <= dnes && dnes <= d;
}
export function km_letak_stav(id: number): 'budouci' | 'aktualni' | 'prosly' {
  const od = km_letak_od(id), d = km_letak_do(id);
  if (od === '' || d === '') return 'prosly';
  const dnes = km_letak_dnes();
  if (d < dnes) return 'prosly';
  return od > dnes ? 'budouci' : 'aktualni';
}
/** URL of the folder with the flyer images (no trailing slash), on the media host. */
export function km_letak_dir_url(id: number): string {
  const cesta = String(get_post_meta(id, 'km_letak_cesta') ?? '');
  if (cesta === '') return '';
  return uploadUrl(`${KM_LETAK_UPLOAD}/${cesta.replace(/^\/+/, '')}`);
}
export function km_letak_stranky(id: number): string[] {
  const raw = get_post_meta(id, 'km_letak_stranky');
  let arr: unknown = raw;
  if (typeof raw === 'string') { try { arr = JSON.parse(raw); } catch { arr = null; } }
  return Array.isArray(arr) ? arr.map(String) : [];
}
export const km_letak_sirka = (id: number) => Math.trunc(Number(get_post_meta(id, 'km_letak_sirka')) || 0) || 1200;
export const km_letak_vyska = (id: number) => Math.trunc(Number(get_post_meta(id, 'km_letak_vyska')) || 0) || 1700;

/** `2026-09-30` → `30. 9.` */
export function km_letak_dm(ymd: string): string {
  const m = String(ymd).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  return m ? `${Number(m[3])}. ${Number(m[2])}.` : ymd;
}
/** date_i18n(fmt, strtotime(ymd)) for the formats used here ('j. n.', 'j. n. Y'). */
export function ymdFmt(ymd: string, withYear: boolean): string {
  const m = String(ymd).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return '';
  return `${Number(m[3])}. ${Number(m[2])}.` + (withYear ? ` ${m[1]}` : '');
}
const ymdUtc = (ymd: string) => { const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})/)!; return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000; };
/** date('N', strtotime(ymd)) — ISO weekday 1..7 */
const isoDow = (ymd: string) => { const w = new Date(ymdUtc(ymd) * 1000).getUTCDay(); return w === 0 ? 7 : w; };

/** MySQL utf8mb4_unicode_ci-like ordering (case and accent insensitive) for get_terms(orderby=name). */
export function ciCollate(a: string, b: string): number {
  const ka = remove_accents(a).toLowerCase(), kb = remove_accents(b).toLowerCase();
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

let _letaky: Post[] | null = null;
/** Published flyers. */
export function letakyPublished(): Post[] {
  return (_letaky ??= (db().postsByType.get(KM_LETAK_CPT) || []).filter((p) => p.status === 'publish'));
}
/** Chain (first km_letak_obchod term) of a flyer. */
export function letakObchod(id: number): Term | null {
  return wp_get_post_terms(id, KM_LETAK_TAX)[0] ?? null;
}

/**
 * km_letak_pro_obchod($term_id, $rezim, $limit): WP_Query ordered by meta km_letak_od (ASC, DESC for 'starsi').
 * MySQL returns rows with the same km_letak_od in post ID order (checked against the live hub and chain pages).
 */
const _pro = new Map<string, Post[]>();
export function km_letak_pro_obchod(termId: number, rezim: 'aktualni' | 'starsi' | 'vse' = 'aktualni', limit = 50): Post[] {
  const key = `${termId}|${rezim}|${limit}|${km_letak_dnes()}`;
  const hit = _pro.get(key);
  if (hit) return hit;
  const dnes = km_letak_dnes();
  const ids = new Set(db().objectsByTerm.get(termId) || []);
  let rows = letakyPublished().filter((p) => ids.has(p.id) && km_letak_od(p.id) !== '');
  if (rezim === 'aktualni') rows = rows.filter((p) => km_letak_do(p.id) !== '' && km_letak_do(p.id) >= dnes);
  else if (rezim === 'starsi') rows = rows.filter((p) => km_letak_do(p.id) !== '' && km_letak_do(p.id) < dnes);
  const dir = rezim === 'starsi' ? -1 : 1;
  rows = rows.slice().sort((a, b) => {
    const oa = km_letak_od(a.id), ob = km_letak_od(b.id);
    if (oa !== ob) return oa < ob ? -dir : dir;
    return a.id - b.id;
  }).slice(0, limit);
  _pro.set(key, rows);
  return rows;
}

/** Chains with at least one flyer that are not switched off (get_terms hide_empty, orderby name). */
export function km_letak_obchody(): Term[] {
  return db().terms.filter((t) => t.tax === KM_LETAK_TAX && t.count > 0 && !km_letak_obchod_vypnuty(t.id))
    .sort((a, b) => ciCollate(a.name, b.name) || a.id - b.id);
}

/** Tile of one flyer (km_letak_dlazdice). */
export function km_letak_dlazdice(p: Post, eager = false): string {
  const id = p.id;
  const stranky = km_letak_stranky(id);
  const dir = km_letak_dir_url(id);
  const od = km_letak_od(id), d = km_letak_do(id);
  const sirka = km_letak_sirka(id), vyska = km_letak_vyska(id);
  const stav = km_letak_stav(id);
  const title = get_the_title(id);
  return `
            <a class="km-letak-dlazdice${stav === 'prosly' ? ' km-letak-dlazdice--stary' : ''}"
       href="${esc_url(get_permalink(id))}">
        ${stav === 'budouci' && od ? `            <span class="km-letak-stitek">od ${esc_html(km_letak_dm(od))}</span>
        ` : ''}${dir && stranky.length ? `            <img src="${esc_url(dir + '/nahled/' + stranky[0])}"
                 width="${sirka}" height="${vyska}"
                 alt="${esc_attr(title)}"
                 ${eager ? 'fetchpriority="high" decoding="async" data-no-lazy="1" class="skip-lazy"' : 'loading="lazy" decoding="async"'}>
        ` : ''}        <span class="km-letak-dlazdice-titul">${esc_html(title)}</span>
        ${od && d ? `            <span class="km-letak-dlazdice-platnost">${esc_html(km_letak_dm(od) + ' – ' + km_letak_dm(d))}</span>
        ` : ''}    </a>
    `;
}

/* ---------------------------------------------------------------- SEO (section 4) */
/** Main valid flyer of a chain for the title: valid today (not future), regular weekly flyer first, newest start. */
export function km_letak_hlavni(termId: number): Post | null {
  const dnes = km_letak_dnes();
  let best: Post | null = null, bestKey: [number, string] | null = null;
  for (const p of km_letak_pro_obchod(termId, 'aktualni', 20)) {
    const od = km_letak_od(p.id);
    if (!od || od > dnes) continue;
    const vedlejsi = /katalog|magaz|journal|spotřebn|klub|premium|menu/iu.test(get_the_title(p)) ? 1 : 0;
    const key: [number, string] = [-vedlejsi, od];
    // PHP array comparison: element by element
    if (best === null || key[0] > bestKey![0] || (key[0] === bestKey![0] && key[1] > bestKey![1])) { best = p; bestKey = key; }
  }
  return best;
}
const mbLen = (s: string) => [...s].length;

export function km_letak_title_hub(): string {
  return 'Akční letáky tento týden — Lidl, Kaufland, Albert online | KupónMat';
}
/** Second flyer of a chain starting the same day (slug `…-1-12-2026-2`: a catalogue next to the weekly flyer) — the
 *  page count tells the two apart in title/description, which were identical (24. 12. 2026 audit). */
function km_letak_rozliseni(p: Post): string {
  if (!/-\d{4}-\d+$/.test(p.slug)) return '';
  const stran = Math.trunc(Number(get_post_meta(p.id, 'km_letak_stran')) || 0);
  return stran ? ` (${stran} ${kuponmat_cs_plural(stran, 'strana', 'strany', 'stran')})` : ' (další leták)';
}
export function km_letak_title_single(p: Post): string {
  const od = km_letak_od(p.id), d = km_letak_do(p.id);
  const nazev = get_the_title(p) + km_letak_rozliseni(p);
  if (od && d) return `${nazev} od ${km_letak_dm(od)} do ${km_letak_dm(d)} | KupónMat`;
  return `${nazev} | KupónMat`;
}
export function km_letak_title_tax(t: Term): string {
  const hlavni = km_letak_hlavni(t.id);
  if (hlavni) {
    const od = km_letak_dm(km_letak_od(hlavni.id)), d = km_letak_dm(km_letak_do(hlavni.id));
    for (const v of [
      `${t.name} leták na tento týden od ${od} do ${d} | KupónMat`,
      `${t.name} leták na tento týden od ${od} do ${d}`,
      `${t.name} leták od ${od} do ${d} | KupónMat`,
    ]) if (mbLen(v) <= 60) return v;
    return `${t.name} leták od ${od} do ${d}`;
  }
  return `${t.name} leták — aktuální akční leták online | KupónMat`;
}
export function km_letak_description_hub(): string {
  const n = km_letak_obchody().length;
  return n
    ? `Aktuální akční letáky ${n} ${kuponmat_cs_plural(n, 'obchodu', 'obchodů', 'obchodů')} online na jednom místě. Prohlédněte si je bez stahování — u každého obchodu najdete i archiv starších letáků.`
    : 'Aktuální akční letáky českých obchodů online na jednom místě, bez stahování.';
}
export function km_letak_description_single(p: Post): string {
  const od = km_letak_od(p.id), d = km_letak_do(p.id);
  const stran = Math.trunc(Number(get_post_meta(p.id, 'km_letak_stran')) || 0);
  if (od && d) {
    return `Prohlédněte si ${get_the_title(p)}${km_letak_rozliseni(p)} s platností ${km_letak_dm(od)} – ${km_letak_dm(d)} online. `
      + `${stran ? `${stran} ${kuponmat_cs_plural(stran, 'list', 'listy', 'listů')} akčních nabídek` : 'Všechny akční nabídky'} přehledně na jednom místě.`;
  }
  return '';
}
export function km_letak_description_tax(t: Term): string {
  const h = km_letak_hlavni(t.id);
  return `Aktuální leták ${t.name}${h ? ` na tento týden (${km_letak_dm(km_letak_od(h.id))} – ${km_letak_dm(km_letak_do(h.id))})` : ''} online, bez stahování. Další platné letáky i archiv starších letáků na jednom místě.`;
}

/* ---------------------------------------------------------------- schema (section 5) */
export function km_letak_schema(p: Post): Record<string, any> | null {
  const od = km_letak_od(p.id), d = km_letak_do(p.id);
  if (!od || !d) return null;
  const t = letakObchod(p.id);
  const obchod = t ? t.name : '';
  const dir = km_letak_dir_url(p.id);
  const stranky = km_letak_stranky(p.id);
  const url = get_permalink(p);
  const node: Record<string, any> = {
    '@type': 'SaleEvent', '@id': url + '#letak', name: get_the_title(p), startDate: od, endDate: d, url,
    description: `Akční leták ${obchod} platný od ${km_letak_dm(od)} do ${km_letak_dm(d).replace(/\.+$/, '')}.`,
    location: { '@type': 'Place', name: obchod, address: { '@type': 'PostalAddress', addressCountry: 'CZ' } },
  };
  if (dir && stranky.length) node.image = dir + '/' + stranky[0];
  return node;
}

/* ---------------------------------------------------------------- release rhythm, next week, FAQ */
export function km_letak_den_vydani(letaky: Post[]): { den: number; nazev: string; akuz: string } | null {
  const seen = new Set<string>();
  for (const p of letaky) { const o = km_letak_od(p.id); if (o) seen.add(o); }
  const od = [...seen].sort().reverse().slice(0, 8);
  if (od.length < 4) return null;
  const c = new Map<number, number>();
  for (const o of od) { const w = isoDow(o); c.set(w, (c.get(w) ?? 0) + 1); }
  // arsort() is stable in PHP 8: equal counts keep insertion order
  const sorted = [...c.entries()].map((e, i) => [...e, i] as [number, number, number]).sort((a, b) => b[1] - a[1] || a[2] - b[2]);
  const den = sorted[0][0];
  if (sorted[0][1] < od.length / 2) return null;
  const nazvy: Record<number, [string, string]> = { 1: ['pondělí', 'v pondělí'], 2: ['úterý', 'v úterý'], 3: ['středa', 've středu'],
    4: ['čtvrtek', 've čtvrtek'], 5: ['pátek', 'v pátek'], 6: ['sobota', 'v sobotu'], 7: ['neděle', 'v neděli'] };
  return { den, nazev: nazvy[den][0], akuz: nazvy[den][1] };
}

export function km_letak_pristi_html(obchod: Term, aktualni: Post[], starsi: Post[]): string {
  const dnes = km_letak_dnes();
  const budouci = aktualni.filter((p) => km_letak_od(p.id) > dnes);
  const nazev = obchod.name;
  let h = `<section class="km-section km-letak-pristi"><div class="km-section-header"><h2>${esc_html(nazev + ' leták na příští týden')}</h2></div>`;
  if (budouci.length) {
    h += `<p>${esc_html('Nový leták ' + nazev + ' už je venku:')}</p><ul>`;
    for (const p of budouci) {
      h += `<li><a href="${esc_url(get_permalink(p))}">${esc_html(get_the_title(p))}</a> — platí od `
        + esc_html(ymdFmt(km_letak_od(p.id), false)) + ' do ' + esc_html(ymdFmt(km_letak_do(p.id), true)) + '</li>';
    }
    return h + '</ul></section>';
  }
  const d = km_letak_den_vydani([...aktualni, ...starsi]);
  if (!d) return '';
  // strtotime('next <weekday>', strtotime($dnes)): first such weekday strictly after today
  const base = ymdUtc(dnes);
  const dow = isoDow(dnes);
  const add = ((d.den - dow + 7) % 7) || 7;
  const next = new Date((base + add * 86400) * 1000);
  const dalsi = `${next.getUTCDate()}. ${next.getUTCMonth() + 1}. ${next.getUTCFullYear()}`;
  h += '<p>' + esc_html('Leták ' + nazev + ' na příští týden zatím řetězec nezveřejnil. Podle našeho archivu začínají nové letáky ' + nazev
    + ' platit obvykle ' + d.akuz + ', další by tedy měl platit od ' + dalsi
    + '. Řetězec ho většinou zveřejní den až dva předem — jakmile vyjde, objeví se tady jako první.') + '</p>';
  return h + '</section>';
}

export function km_letak_faq(obchod: Term, aktualni: Post[], starsi: Post[], web = ''): [string, string][] {
  const nazev = obchod.name;
  const fmt = (ymd: string) => (ymd ? ymdFmt(ymd, true) : '');
  const faq: [string, string][] = [];
  if (aktualni.length) {
    const dd: string[] = [], stran: number[] = [];
    for (const p of aktualni) {
      if (km_letak_do(p.id)) dd.push(km_letak_do(p.id));
      const s = Math.trunc(Number(get_post_meta(p.id, 'km_letak_stran')) || 0);
      if (s > 0) stran.push(s);
    }
    if (dd.length) {
      dd.sort();
      const a = aktualni.length === 1
        ? `Aktuální leták ${nazev} platí do ${fmt(dd[0])}.`
        : `Nejdřív končí leták s platností do ${fmt(dd[0])}, nejdéle platný je do ${fmt(dd[dd.length - 1])}. U každého letáku je datum uvedeno u jeho náhledu.`;
      faq.push([`Do kdy platí aktuální leták ${nazev}?`, a]);
    }
    if (stran.length) {
      const min = Math.min(...stran), max = Math.max(...stran);
      faq.push([`Kolik stran má leták ${nazev}?`, min === max
        ? `Aktuální leták má ${min} ${kuponmat_cs_plural(min, 'stranu', 'strany', 'stran')}.`
        : `Aktuální letáky mají od ${min} do ${max} stran podle typu letáku.`]);
    }
  }
  const all = [...aktualni, ...starsi];
  const odSet = new Set<string>();
  for (const p of all) if (km_letak_od(p.id)) odSet.add(km_letak_od(p.id));
  const od = [...odSet].sort();
  if (od.length >= 4) {
    const rozdily: number[] = [];
    for (let i = 1; i < od.length; i++) rozdily.push(Math.round((ymdUtc(od[i]) - ymdUtc(od[i - 1])) / 86400));
    rozdily.sort((a, b) => a - b);
    const med = rozdily[Math.floor(rozdily.length / 2)];
    if (med >= 1 && med <= 35) {
      faq.push([`Jak často vychází nový leták ${nazev}?`,
        `Podle našeho archivu vychází nový leták přibližně každých ${med} ${kuponmat_cs_plural(med, 'den', 'dny', 'dnů')}. Nové letáky sem přidáváme automaticky každý den ráno.`]);
    }
  }
  const d = km_letak_den_vydani(all);
  if (d) {
    faq.push([`Kdy vychází nový leták ${nazev}?`,
      `Podle našeho archivu začíná nový leták ${nazev} platit obvykle ${d.akuz}. Řetězec ho zpravidla zveřejní den až dva předem; leták na příští týden najdete na této stránce hned, jak vyjde.`]);
  }
  if (akceHasPage(`obchod/${obchod.slug}`)) {
    faq.push([`Jak najdu v letáku ${nazev} konkrétní zboží?`,
      `Kromě listování letákem můžete projít všechny akce ${nazev} rozdělené podle produktů (pivo, káva, máslo…) na stránce Akce ${nazev} — u každé položky je cena, sleva a platnost.`]);
  }
  faq.push([`Kde najdu starší letáky ${nazev}?`, 'Neplatné letáky necháváme v archivu níže na této stránce. Ceny v nich už nemusí platit.']);
  if (web) {
    faq.push([`Platí ceny z letáku ${nazev} ve všech prodejnách?`,
      `Letáky přebíráme z oficiálních stránek řetězce a ceny ani dostupnost nezaručujeme. Konkrétní nabídku vždy ověřte u prodejny nebo na oficiálním webu ${web.replace(/\/+$/, '').replace(/^https?:\/\/(www\.)?/, '')}.`]);
  }
  return faq;
}

/** json_encode(JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) */
const jsonUnescaped = (v: unknown) => JSON.stringify(v).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
export function km_letak_faq_html(faq: [string, string][]): string {
  if (!faq.length) return '';
  const ld = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [] as any[] };
  let html = '<section class="km-store-faq km-letak-faq"><h2>Časté otázky k letákům</h2><div class="km-faq">';
  for (const [q, a] of faq) {
    ld.mainEntity.push({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } });
    html += `<details class="km-faq-item"><summary>${esc_html(q)}</summary><div class="km-faq-answer"><p>${esc_html(a)}</p></div></details>`;
  }
  return html + `</div><script type="application/ld+json">${jsonUnescaped(ld)}</script></section>`;
}

/* ---------------------------------------------------------------- products from /akce/ (section 7b) */
/**
 * The static /akce/ section (repo kuponmat-akce) is built separately. The flyer templates read its index.json
 * (offers) and check which /akce/ pages exist (PHP: file_exists(ABSPATH . 'akce/<path>/index.html')).
 * Here both come from KM_AKCE_DIR (default data/akce): index.json + sitemap.xml (or pages.txt, one path per line).
 * Missing files = no akce content (the PHP behaves the same when index.json is not readable).
 */
const AKCE_DIR = process.env.KM_AKCE_DIR || path.resolve(process.cwd(), 'data/akce');
interface AkceItem { n: string; chain: string; p: number; old: number; u: string; from: string; to: string; type: string; letak: string }
let _akceIdx: AkceItem[] | null = null;
let _akcePages: Set<string> | null = null;
export function km_letak_akce_index(): AkceItem[] {
  if (_akceIdx) return _akceIdx;
  _akceIdx = [];
  const f = path.join(AKCE_DIR, 'index.json');
  if (!fs.existsSync(f)) return _akceIdx;
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const o of d?.o ?? []) {
    if (!Array.isArray(o) || o.length < 12) continue;
    const l = String(o[11] ?? '').replace(/^#+/, '');
    _akceIdx.push({ n: String(o[1] ?? ''), chain: String(o[2] ?? ''), p: Number(o[3]) || 0, old: Number(o[4]) || 0, u: String(o[5] ?? ''),
      from: String(o[6] ?? ''), to: String(o[7] ?? ''), type: String(o[9] ?? ''), letak: l.split('#')[0] });
  }
  return _akceIdx;
}
/** file_exists(ABSPATH . 'akce/' . $rel . '/index.html') */
export function akceHasPage(rel: string): boolean {
  if (!_akcePages) {
    _akcePages = new Set();
    const sm = path.join(AKCE_DIR, 'sitemap.xml'), txt = path.join(AKCE_DIR, 'pages.txt');
    if (fs.existsSync(sm)) for (const m of fs.readFileSync(sm, 'utf8').matchAll(/<loc>https?:\/\/[^/<]+\/akce\/([^<]*?)\/?<\/loc>/g)) _akcePages.add(m[1]);
    if (fs.existsSync(txt)) for (const l of fs.readFileSync(txt, 'utf8').split('\n')) { const s = l.trim().replace(/^\/?(akce\/)?|\/$/g, ''); if (s) _akcePages.add(s); }
  }
  return _akcePages.has(rel.replace(/^\/|\/$/g, ''));
}
const untrailingslashit = (s: string) => s.replace(/[/\\]+$/, '');
export function km_letak_akce_polozky(letakUrls: string[], chainSlug = '', limit = 60): AkceItem[] {
  const urls = new Set(letakUrls.map(untrailingslashit));
  const dnes = km_letak_dnes();
  const out: AkceItem[] = [];
  const seen = new Set<string>();
  for (const o of km_letak_akce_index()) {
    if (o.to !== '' && o.to < dnes) continue;
    let hit = o.letak !== '' && urls.has(untrailingslashit(o.letak));
    if (!hit && chainSlug !== '' && !o.letak.includes('kuponmat.cz/letak/')) {
      const cs = sanitize_title(o.chain);
      if (cs !== '' && (cs.startsWith(chainSlug) || chainSlug.startsWith(cs))) hit = true;
    }
    if (!hit) continue;
    const k = o.n.toLowerCase() + '|' + phpNum(o.p);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(o);
  }
  const disc = (o: AkceItem) => (o.old > o.p ? 1 - o.p / o.old : 0);
  out.sort((a, b) => disc(b) - disc(a)); // usort is stable in PHP 8
  return out.slice(0, limit);
}
/** PHP float → string as used in the dedup key ("89.9", "19"). */
const phpNum = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(14))));

export function km_letak_akce_html(items: AkceItem[], nadpis: string, uvod = ''): string {
  if (items.length < 3) return '';
  const kc = (v: number) => number_format_i18n(v, 2) + ' Kč';
  const dm = (ymd: string) => (ymd ? ymdFmt(ymd, false) : '');
  let h = `<section class="km-section km-letak-akce"><div class="km-section-header"><h2>${esc_html(nadpis)}</h2></div>`;
  if (uvod !== '') h += `<p>${esc_html(uvod)}</p>`;
  h += '<div class="km-table-wrap"><table class="km-letak-akce-tab"><thead><tr><th>Produkt</th><th>Akční cena</th><th>Běžná cena</th><th>Sleva</th><th>Platí</th></tr></thead><tbody>';
  for (const o of items) {
    const sleva = o.old > o.p ? Math.round((1 - o.p / o.old) * 100) + ' %' : '';
    const small = o.u !== '' ? ` <small>${esc_html(o.u)}</small>` : '';
    let nazev = esc_html(o.n) + small;
    if (o.type !== '' && akceHasPage(o.type)) nazev = `<a href="${esc_url(`${SITE}/akce/${o.type}/`)}">${esc_html(o.n)}</a>` + small;
    const plati = `${dm(o.from)} – ${dm(o.to)}`.replace(/^[ –]+|[ –]+$/g, '');
    h += `<tr><td>${nazev}</td><td><strong>${kc(o.p)}</strong></td><td>${o.old > o.p ? `<s>${kc(o.old)}</s>` : ''}</td><td>${sleva}</td><td>${esc_html(plati)}</td></tr>`;
  }
  return h + '</tbody></table></div><p class="km-letak-akce-pozn">Ceny jsme přečetli z letáku obchodu; platí v době a za podmínek uvedených v letáku (některé jen s věrnostní kartou nebo aplikací).</p></section>';
}

/* ---------------------------------------------------------------- sitemap /rozcestnik-letaku.xml (section 6) */
export function km_letak_sitemap_xml(): string | null {
  const obchody = km_letak_obchody();
  if (!obchody.length) return null;
  let x = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  const hub = db().postBySlug.get('page:letaky');
  if (hub) x += `  <url><loc>${esc_url(get_permalink(hub))}</loc><changefreq>daily</changefreq></url>\n`;
  for (const t of obchody) {
    x += `  <url><loc>${esc_url(get_term_link(t))}</loc><changefreq>daily</changefreq></url>\n`;
    for (const p of km_letak_pro_obchod(t.id, 'aktualni', 20)) {
      x += `  <url><loc>${esc_url(get_permalink(p))}</loc><lastmod>${esc_html(p.modified_gmt.replace(' ', 'T') + '+00:00')}</lastmod><changefreq>weekly</changefreq></url>\n`;
    }
  }
  // /akce/ WP page is a draft since the section went static (18. 11. 2026) → the PHP prints nothing for it.
  for (const slug of ['nejlepsi-slevy', 'doprava-zdarma']) {
    const p = db().postBySlug.get(`page:${slug}`);
    if (p) x += `  <url><loc>${esc_url(get_permalink(p))}</loc><changefreq>daily</changefreq></url>\n`;
  }
  return x + '</urlset>';
}

/* ---------------------------------------------------------------- redirects (redirect404.php km_redirect_letak_chain) */
/** Chain page for a missing / deleted flyer slug, else ''. */
export function km_redirect_letak_chain(slug: string): string {
  if (slug === '') return '';
  const base = slug.replace(/-letak(-.*)?$/, '');
  const parts = (base !== '' ? base : slug).split('-');
  while (parts.length) {
    const t = db().termBySlug.get(`${KM_LETAK_TAX}:${parts.join('-')}`);
    if (t && !km_letak_obchod_vypnuty(t.id)) return get_term_link(t);
    parts.pop();
  }
  return '';
}
