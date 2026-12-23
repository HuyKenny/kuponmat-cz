/**
 * Page chrome shared by every template: <head> (Rank Math-like SEO block + theme assets), header.php,
 * footer.php and the wp_footer() tail (modal shell, scripts, consent banner, delayed loader).
 * Markup copied from the live HTML (snapshot 23. 12. 2026); WP-only noise (REST links, generator, emoji) dropped.
 */
import fs from 'node:fs';
import path from 'node:path';
import { db, type Term } from './db';
import { SITE, esc_attr, esc_html, esc_url, get_term_by, get_term_meta, get_option, get_term_link, phpDate, get_post, wp_json_encode } from './wp';

const STATIC_DIR = path.resolve(process.cwd(), 'src/wp/static');
const readStatic = (f: string) => fs.readFileSync(path.join(STATIC_DIR, f), 'utf8');
const THEME = `${SITE}/wp-content/themes/couponis-child`;
const PARENT = `${SITE}/wp-content/themes/couponis`;
/** Bump when theme assets change (cache-busting like WP's ?ver=filemtime). */
export const ASSET_VER = process.env.KM_ASSET_VER || '20261223';

export interface Seo {
  title: string;
  description?: string;
  robots?: string; // e.g. 'follow, index, max-snippet:-1, max-video-preview:-1, max-image-preview:large'
  canonical?: string | null;
  prev?: string; next?: string;
  ogType?: string; // website | article
  ogImage?: string; // custom og:image printed by theme (stores) — printed after the static head links
  og?: [string, string][]; // extra og:* / article:* in Rank Math order (after og:site_name)
  ogUpdated?: string;
  ogAfter?: [string, string][]; // article:* printed after og:updated_time
  ogUrl?: string; // defaults to canonical (Rank Math prints og:url even when noindex drops canonical)
  twitter?: [string, string][]; // extra twitter:* after title/description
  jsonld?: string; // Rank Math graph JSON (already encoded)
  hreflang?: [string, string][];
  rss?: { title: string; href: string } | null; // e.g. store/category RSS
}
export const ROBOTS_INDEX = 'follow, index, max-snippet:-1, max-video-preview:-1, max-image-preview:large';

export interface PageCtx {
  seo: Seo;
  bodyClass: string;
  pageMeta: { type: string; slug: string };
  url: string; // canonical-ish current URL (for menu current item)
  isFront?: boolean;
  headExtra?: string; // raw html appended at end of head (template-specific JSON-LD blocks etc.)
  footerExtra?: string; // raw html before </body> (template-specific scripts)
  noFooterScripts?: boolean;
}

function rankMathBlock(s: Seo): string {
  const L: string[] = ['<!-- Optimalizace pro vyhledávače podle Rank Math - https://rankmath.com/ -->'];
  L.push(`<title>${s.title}</title>`);
  if (s.description) L.push(`<meta name="description" content="${esc_attr(s.description)}"/>`);
  L.push(`<meta name="robots" content="${s.robots ?? ROBOTS_INDEX}"/>`);
  if (s.canonical) L.push(`<link rel="canonical" href="${esc_url(s.canonical)}" />`);
  // Rank Math prints paginated rel links as <link href="…" rel="prev"> (href first, no self-closing slash)
  if (s.prev) L.push(`<link href="${esc_url(s.prev)}" rel="prev">`);
  if (s.next) L.push(`<link href="${esc_url(s.next)}" rel="next">`);
  L.push('<meta property="og:locale" content="cs_CZ" />');
  L.push(`<meta property="og:type" content="${s.ogType ?? 'website'}" />`);
  L.push(`<meta property="og:title" content="${esc_attr(s.title)}" />`);
  if (s.description) L.push(`<meta property="og:description" content="${esc_attr(s.description)}" />`);
  const ogUrl = s.ogUrl ?? s.canonical;
  if (ogUrl) L.push(`<meta property="og:url" content="${esc_url(ogUrl)}" />`);
  L.push('<meta property="og:site_name" content="KupónMat" />');
  for (const [k, v] of s.og ?? []) L.push(`<meta property="${k}" content="${esc_attr(v)}" />`);
  if (s.ogUpdated) L.push(`<meta property="og:updated_time" content="${s.ogUpdated}" />`);
  for (const [k, v] of s.ogAfter ?? []) L.push(`<meta property="${k}" content="${esc_attr(v)}" />`);
  L.push('<meta name="twitter:card" content="summary_large_image" />');
  L.push(`<meta name="twitter:title" content="${esc_attr(s.title)}" />`);
  if (s.description) L.push(`<meta name="twitter:description" content="${esc_attr(s.description)}" />`);
  for (const [k, v] of s.twitter ?? []) L.push(`<meta name="${k}" content="${esc_attr(v)}" />`);
  if (s.jsonld) L.push(`<script type="application/ld+json" class="rank-math-schema">${s.jsonld}</script>`);
  L.push('<!-- /Rank Math WordPress SEO plugin -->');
  return L.join('\n');
}

let _styles: string | null = null;
export function renderHead(c: PageCtx): string {
  _styles ??= readStatic('head-styles.html') + readStatic('head-paragraph.html');
  const s = c.seo;
  const pm = `<script id="km-page-meta">window.KM_PAGE=${wp_json_encode(c.pageMeta).replace(/\\\//g, '/')};window.dataLayer=window.dataLayer||[];window.gtag=window.gtag||function(){dataLayer.push(arguments)};gtag("set",{page_type:KM_PAGE.type,merchant_slug:KM_PAGE.slug||undefined});</script>`;
  const H: string[] = [
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    pm,
    rankMathBlock(s),
    `<link rel="alternate" type="application/rss+xml" title="KupónMat &raquo; RSS zdroj" href="${SITE}/feed/" />`,
    `<link rel="preload" href="${THEME}/fonts/bricolage-km.woff2" as="font" type="font/woff2" crossorigin>`,
    // uploads live on R2 (media.kuponmat.cz) since 23. 12. 2026: open the connection before the store logo (LCP) is discovered
    '<link rel="preconnect" href="https://media.kuponmat.cz">',
    `<link rel="icon" href="${THEME}/favicon.svg" type="image/svg+xml">`,
    `<link rel="manifest" href="${THEME}/assets/site.webmanifest">`,
    '<meta name="theme-color" content="#FFF8EE">',
  ];
  if (s.rss) H.push(`<link rel="alternate" type="application/rss+xml" title="${esc_attr(s.rss.title)}" href="${esc_url(s.rss.href)}" />`);
  if (s.ogImage) H.push(`<meta property="og:image" content="${esc_url(s.ogImage)}">`);
  // includes/hreflang-sk.php prints sister-site URLs as https&#58;// (colon entity); own URLs stay plain
  for (const [lang, href] of s.hreflang ?? []) {
    const u = esc_url(href);
    H.push(`<link rel="alternate" hreflang="${lang}" href="${u.startsWith(SITE) ? u : u.replace(/^https:\/\//, 'https&#58;//')}" />`);
  }
  H.push(_styles.trim());
  H.push(`<link rel="stylesheet" id="couponis-parent-css" href="${PARENT}/style.css?ver=${ASSET_VER}" media="print" data-km-late="1">`);
  H.push(`<link rel="stylesheet" id="bootstrap-css" href="${PARENT}/css/bootstrap.min.css?ver=${ASSET_VER}" media="print" data-km-late="1">`);
  H.push(`<link rel="stylesheet" id="fonta-awesome-css" href="${PARENT}/css/font-awesome.min.css?ver=${ASSET_VER}" media="print" data-km-late="1">`);
  H.push(`<link rel='stylesheet' id='kuponmat-style-css' href='${THEME}/style.css?ver=${ASSET_VER}' media='all' />`);
  H.push('<script data-km-consent="analytics" data-km-delay="1" data-km-src="//www.googletagmanager.com/gtag/js?id=G-FCM8FJM847" id="google_gtagjs" type="text/plain"></script>');
  H.push(`<script id="google_gtagjs-inline">\nwindow.dataLayer = window.dataLayer || [];function gtag(){dataLayer.push(arguments);}gtag('js', new Date());gtag('config', 'G-FCM8FJM847', {} );\n</script>`);
  H.push(`<link rel="icon" href="${SITE}/wp-content/uploads/2026/10/kuponmat-site-icon-40x40.png" sizes="32x32" />`.replace(`${SITE}/wp-content/uploads`, `${process.env.KM_MEDIA_BASE || 'https://media.kuponmat.cz'}/wp-content/uploads`));
  H.push(`<link rel="icon" href="${(process.env.KM_MEDIA_BASE || 'https://media.kuponmat.cz')}/wp-content/uploads/2026/10/kuponmat-site-icon-300x300.png" sizes="192x192" />`);
  H.push(`<link rel="apple-touch-icon" href="${(process.env.KM_MEDIA_BASE || 'https://media.kuponmat.cz')}/wp-content/uploads/2026/10/kuponmat-site-icon-300x300.png" />`);
  H.push(`<meta name="msapplication-TileImage" content="${(process.env.KM_MEDIA_BASE || 'https://media.kuponmat.cz')}/wp-content/uploads/2026/10/kuponmat-site-icon-300x300.png" />`);
  if (c.headExtra) H.push(c.headExtra);
  return H.join('\n');
}

/* ---------- header.php ---------- */
export function searchForm(placeholder = 'Jaký obchod hledáte?', id = ''): string {
  // kuponmat_v2_search_form()
  const fid = id || 'km-q';
  return `<div class="km-search">
            <form method="GET" class="main-search" role="search" action="${SITE}/hledani/">
                <label for="${esc_attr(fid)}" class="screen-reader-text">Hledat obchod</label>
                <input type="text" id="${esc_attr(fid)}" name="keyword" class="form-control" placeholder="${esc_attr(placeholder)}">
                <button type="submit" class="km-search-btn" aria-label="Hledat"></button>
                <div class="list-unstyled store-search-results">
                    <p>Nalezené obchody</p>
                    <ul class="list-unstyled store-search-list"></ul>
                </div>
                <span class="fa fa-spin fa-circle-o-notch store-search-spin" style="display:none;"></span>
            </form>
        </div>`;
}

interface MenuItem { ID: number; url: string; title: string; attr_title: string; object: string; object_id: string; type: string; classes: string[]; menu_item_parent: string }
function menuItems(name: string): MenuItem[] {
  const m = db().menus?.[name];
  return (m?.items ?? []) as MenuItem[];
}
function navItemsHtml(menu: string, currentUrl: string, pageCtx: PageCtx): string {
  return menuItems(menu).filter((i) => i.menu_item_parent === '0').map((i) => {
    const cls = ['menu-item', `menu-item-type-${i.type}`, `menu-item-object-${i.object}`];
    const isHome = i.url === `${SITE}/`;
    if (isHome && i.type === 'post_type') cls.push('menu-item-home');
    const isCur = i.url === currentUrl;
    if (isCur) {
      cls.push('current-menu-item');
      if (i.object === 'page') cls.push('page_item', `page-item-${i.object_id}`, 'current_page_item');
    } else if (i.url === `${SITE}/blog/` && !(pageCtx.isFront || /(^|\s)(page|page-template)(\s|$)/.test(pageCtx.bodyClass))) {
      // WP: page_for_posts menu item gets current_page_parent on every non-page query (stores, categories, posts, 404…)
      cls.push('current_page_parent');
    }
    cls.push(`menu-item-${i.ID}`);
    const extra = (i.classes || []).filter(Boolean);
    const title = i.attr_title || i.title;
    return `<li id="menu-item-${i.ID}" class="${[...extra, ...cls].join(' ')}"><a title="${esc_attr(title)}" href="${esc_url(i.url)}">${esc_html(i.title)}</a></li>`;
  }).join('\n');
}
export function renderHeader(c: PageCtx): string {
  const mainMenu = Object.keys(db().menus || {}).find((k) => /main|hlav/i.test(k)) || 'main-menu';
  return `<div class="km-header">
    <div class="km-container">
        <div class="km-header-inner">
            <a href="${SITE}/" class="km-logo" aria-label="KupónMat — úvodní stránka">
                <img src="${THEME}/assets/logo.svg" width="210" height="50" alt="KupónMat" data-no-lazy="1" class="skip-lazy">
            </a>

            ${c.isFront ? '' : searchForm('Jaký obchod hledáte?', 'km-q-header')}

            <nav class="km-nav" aria-label="Hlavní menu">
                <ul class="km-nav-list">
                    ${navItemsHtml(mainMenu, c.url, c)}
                </ul>
            </nav>
        </div>
    </div>
</div>
`;
}

/* ---------- footer.php ---------- */
export function storeHasLogo(termId: number): boolean {
  const id = Number(get_term_meta(termId, 'store_image') || 0);
  return id > 0 && db().attachments.has(id);
}
export function termCount(t: Term): number { return t.count; }
/** get_terms(orderby=count DESC) — ties by name ASC (WP default secondary order is none; MySQL returns by term_id in practice) */
export function termsByCount(tax: string, filter: (t: Term) => boolean = () => true): Term[] {
  return db().terms.filter((t) => t.tax === tax && t.count > 0 && filter(t)).sort((a, b) => b.count - a.count || a.id - b.id);
}
export function kuponmat_get_top_stores(count = 10): Term[] {
  const mf = (get_option<any>('km_money_stores', {}) || {}) as any;
  let preferred: string[][] = [['datart-cz', 'datart'], ['alza-cz', 'alza'], ['notino-cz', 'notino']];
  if (Array.isArray(mf.footer) && mf.footer.length) preferred = mf.footer.map((s: string) => [String(s)]);
  const out: Term[] = [];
  const used = new Set<number>();
  for (const cands of preferred) {
    for (const slug of cands) {
      const st = get_term_by('slug', slug, 'coupon-store');
      if (st && !used.has(st.id) && storeHasLogo(st.id)) { out.push(st); used.add(st.id); break; }
    }
    if (out.length >= count) return out.slice(0, count);
  }
  const rem = count - out.length;
  if (rem <= 0) return out;
  const excl = new Set([...used, ...['alensa-cz', 'lekarna-cz', 'kappa-sport-cz', 'krasa-cz', 'parfemy-cz', 'hodinky-cz'].map((s) => get_term_by('slug', s, 'coupon-store')?.id).filter(Boolean) as number[]]);
  const fb = termsByCount('coupon-store', (t) => !excl.has(t.id) && !!t.meta.store_image && !['', '0'].includes(String(t.meta.store_image)) && !['casino', 'finance'].includes(String(t.meta.km_store_kind ?? '')));
  return [...out, ...fb.slice(0, rem)];
}
export function kuponmat_get_popular_categories(count = 8): Term[] {
  return termsByCount('coupon-category', (t) => t.parent === 0).slice(0, count).filter((c) => !['kasina', 'pujcky-a-finance'].includes(c.slug));
}

export function renderFooter(c: PageCtx): string {
  const stores = kuponmat_get_top_stores(16);
  const cats = kuponmat_get_popular_categories(8);
  const bf = db().postBySlug.get('page:black-friday');
  const letaky = [['lidl', 'Leták Lidl'], ['kaufland', 'Leták Kaufland'], ['albert', 'Leták Albert'], ['penny', 'Leták Penny'], ['tesco', 'Leták Tesco']]
    .map(([s, l]) => { const t = get_term_by('slug', s, 'km_letak_obchod'); return t ? `                        <li><a href="${esc_url(get_term_link(t))}">${esc_html(l)}</a></li>` : ''; }).filter(Boolean).join('\n');
  const footerMenu = Object.keys(db().menus || {}).find((k) => /footer|pati/i.test(k)) || 'footer-menu';
  const fItems = menuItems(footerMenu).map((i) => `<li id="menu-item-${i.ID}" class="menu-item menu-item-type-${i.type} menu-item-object-${i.object} menu-item-${i.ID}"><a href="${esc_url(i.url)}">${esc_html(i.title)}</a></li>`).join('\n');
  return `
<footer class="km-footer">
    <div class="km-container">
        <div class="km-footer-grid">
            <div class="km-footer-brand">
                <img src="${THEME}/assets/logo.svg" width="160" height="38" alt="KupónMat" loading="lazy" decoding="async">
                <p>Slevové kódy a akce z českých e-shopů na jednom místě. Kupóny bereme přímo od obchodů a affiliate sítí a prošlé schováváme.</p>
                <a class="km-gsource" href="https://www.google.com/preferences/source?q=kuponmat.cz" target="_blank" rel="noopener">
                    <svg class="km-gsource-g" width="22" height="22" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>
                    <span class="km-gsource-txt"><strong>Přidej si nás na Google</strong><small>Zobrazovat KupónMat jako preferovaný zdroj</small></span>
                    <span class="km-gsource-arrow" aria-hidden="true">&rarr;</span>
                </a>
            </div>
${stores.length ? `
            <div>
                <h2>Oblíbené obchody</h2>
                <ul>
${stores.map((s) => `                        <li><a href="${esc_url(get_term_link(s))}">${esc_html(s.name)}</a></li>`).join('\n')}
                </ul>
            </div>` : ''}
${cats.length ? `
            <div>
                <h2>Kategorie</h2>
                <ul>
${cats.map((s) => `                        <li><a href="${esc_url(get_term_link(s))}">${esc_html(s.name)}</a></li>`).join('\n')}
                </ul>
            </div>` : ''}

            <div>
                <h2>KupónMat</h2>
                <ul>
                    <li><a href="${SITE}/slevove-kupony/">Všechny kupóny</a></li>
                    <li><a href="${SITE}/obchody/">Obchody od A do Ž</a></li>
                    <li><a href="${SITE}/nove-obchody/">Nové obchody</a></li>
                    <li><a href="${SITE}/letaky/">Akční letáky</a></li>
${letaky}
${bf && bf.status === 'publish' ? `                        <li><a href="${SITE}/black-friday/">Black Friday</a></li>` : ''}
                    <li><a href="${SITE}/vraceni-zbozi/">Vrácení zboží</a></li>
                    <li><a href="${SITE}/reklamace-zbozi/">Reklamace zboží</a></li>
                    <li><a href="${SITE}/blog/">Magazín</a></li>
                    <li><a href="${SITE}/kontakty/">Kontakty</a></li>
                </ul>
            </div>
        </div>

        <p class="km-footer-disclosure">
            Část odkazů na e-shopy je affiliate: když přes ně nakoupíte, obchod nám může zaplatit provizi.
            Vás to nic nestojí a na ceně ani na slevě se tím nic nemění.
        </p>

        <div class="km-footer-bottom">
            <div>&copy; ${phpDate('Y')} KupónMat.cz — slevové kódy a kupóny</div>
            <ul class="km-footer-links">
                ${fItems}
                <li><a href="https://kuponmat.sk/" hreflang="sk" lang="sk">Slovensko: kuponmat.sk</a></li>
                <li><a href="https://rabatmat.pl/" hreflang="pl" lang="pl">Polska: rabatmat.pl</a></li>
                <li><a href="#" data-km-cookie-settings>Nastavení cookies</a></li>
            </ul>
        </div>
    </div>
</footer>
`;
}

/** wp_footer(): modal shell + scripts + consent + delayed loader. Server endpoints replaced by static ones (km-static.js). */
export function renderFooterTail(c: PageCtx): string {
  return `
<div class="modal fade in" id="showCode" tabindex="-1" role="dialog">
<div class="modal-dialog">
    <div class="modal-content coupon_modal_content">

    </div>
</div>
</div>

<script id="jquery-core-js" defer src="${SITE}/wp-includes/js/jquery/jquery.min.js?ver=3.7.1"></script>
<script id="bootstrap-js" defer src="${PARENT}/js/bootstrap.min.js?ver=${ASSET_VER}"></script>
<script id="cookie-js" defer src="${PARENT}/js/js.cookie.js?ver=${ASSET_VER}"></script>
<script id="couponis-custom-js-extra">
var couponis_overall_data = {"url":"${PARENT}","markers_max_zoom":"14","marker_icon":"","ajaxurl":"${SITE}/km-data/","enable_sticky":"yes","locale_done":"Done","locale_now":"Now","tns_please_enter":"Please enter","tns_chars":"or more characters","tns_no_results":"No results found","tns_searching":"Searching...","nonce":""};
</script>
<script id="km-static-js" defer src="${THEME}/js/km-static.js?ver=${ASSET_VER}"></script>
<script id="couponis-custom-js" defer src="${PARENT}/js/custom.js?ver=${ASSET_VER}"></script>
<script id="km-ux-js-extra">
var KM_UX = {"ajax":"${SITE}/km-data/","vote":""};
</script>
<script id="km-ux-js" defer src="${THEME}/js/km-ux.js?ver=${ASSET_VER}"></script>
<div class="km-consent" id="km-consent" role="dialog" aria-live="polite" aria-label="Nastavení cookies" hidden>
    <div class="km-consent-text">
        <strong>Cookies a měření návštěvnosti</strong>
        <p>Nezbytné cookies web potřebuje k provozu. S vaším souhlasem zapneme i Google Analytics, abychom viděli, které stránky lidem pomáhají. <a href="${SITE}/zasady-ochrany-osobnich-udaju/">Více v zásadách ochrany údajů</a>.</p>
    </div>
    <div class="km-consent-actions">
        <button type="button" class="km-consent-btn km-consent-btn--no" data-km-consent="0">Jen nezbytné</button>
        <button type="button" class="km-consent-btn km-consent-btn--yes" data-km-consent="1">Souhlasím</button>
    </div>
</div>
<script>(function(){var b=document.getElementById('km-consent');if(!b)return;
function get(){var m=document.cookie.match(/(?:^|;\\s*)km_consent=([01])/);return m?m[1]:null;}
function set(v){document.cookie='km_consent='+v+'; max-age=31536000; path=/; SameSite=Lax'+(location.protocol==='https:'?'; Secure':'');}
function show(){b.hidden=false;}
if(get()===null)show();
b.addEventListener('click',function(e){var t=e.target.closest('[data-km-consent]');if(!t)return;var v=t.getAttribute('data-km-consent');set(v);b.hidden=true;if(v==='1'&&window.kmLoadAnalytics)window.kmLoadAnalytics();});
document.addEventListener('click',function(e){var t=e.target.closest('[data-km-cookie-settings]');if(!t)return;e.preventDefault();show();});})();</script>
<script>(function(){var c=0,d=0,a=0;
function css(){if(c)return;c=1;document.querySelectorAll('link[data-km-late]').forEach(function(l){l.media='all';});}
function load(sel){document.querySelectorAll(sel).forEach(function(o){var s=document.createElement('script');s.async=true;s.src=o.getAttribute('data-km-src');document.head.appendChild(s);});}
function consent(){return /(?:^|;\\s*)km_consent=1(?:;|$)/.test(document.cookie);}
function analytics(){if(a||!consent())return;a=1;load('script[data-km-delay][data-km-consent]');}
function go(){css();if(d)return;d=1;load('script[data-km-delay]:not([data-km-consent])');analytics();}
window.kmLoadAnalytics=analytics;
if(/o-\\d/.test(location.hash))css();
['pointerdown','keydown','touchstart','scroll'].forEach(function(e){addEventListener(e,go,{once:true,passive:true});});
addEventListener('load',function(){setTimeout(go,4000);});})();</script>
${KM_OUT_LOADER}
${c.footerExtra ?? ''}`;
}

/** SEO family: loads js/km-out.js only for ?cout/?sout/?dout/?csout/?store/?s= requests and on the 404 page (server handlers replaced client-side). */
const KM_OUT_LOADER = `<script id="km-out-loader">(function(){var b=document.body;if(/[?&](c|s|d|cs)out=|[?&]store=|[?&]s=/.test(location.search)||(b&&/(^|\\s)error404(\\s|$)/.test(b.className))){var s=document.createElement('script');s.src='${THEME}/js/km-out.js?ver=${ASSET_VER}';document.head.appendChild(s);}})();</script>`;

export function renderDocument(c: PageCtx, main: string): string {
  return `<!DOCTYPE html>
<html lang="cs" prefix="og: https://ogp.me/ns#">
<head>
${renderHead(c)}
</head>
<body data-rsssl=1 class="${esc_attr(c.bodyClass)}">

${renderHeader(c)}
${main}
${renderFooter(c)}
${renderFooterTail(c)}
</body>
</html>
`;
}
