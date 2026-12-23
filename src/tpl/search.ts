/**
 * page-tpl_search.php (/hledani/) as a static page + client-side search, search.php (/?s=) note, 404.php.
 *
 * /hledani/ without ?keyword is rendered at build time exactly like WP. With ?keyword=… (or ?s=…), an inline
 * script loads /km-data/hledani/index.json (store list + coupon search index) and the coupon item shards
 * /km-data/hledani/<id % SEARCH_SHARDS>.json (pre-rendered coupon-list-item.php HTML) and rebuilds the same
 * markup WP prints: stores = get_terms(search, hide_empty, number 10, orderby name) and coupons =
 * WP_Coupons_Query(s, 20, km_disc_sort) → not expired, _km_disc_rank DESC, expire ASC.
 * Matching follows MySQL LIKE under utf8mb4_unicode_ci (case + accent insensitive); WP splits `s` into words and
 * ANDs them over title / excerpt / content.
 */
import type { Post, Term } from '../wp/db';
import { db } from '../wp/db';
import type { PageCtx } from '../wp/chrome';
import { kuponmat_get_top_stores, searchForm } from '../wp/chrome';
import { SITE, esc_html, esc_url, get_permalink, get_term_link, get_post_meta, html_entity_decode, mb_substr, wp_strip_all_tags } from '../wp/wp';
import { graph, isoGmt, orgNode, websiteNode } from '../wp/seo';
import { kuponmat_cs_plural } from '../wp/theme';
import { kuponmat_get_store_image, kuponmat_store_display_name } from './store-helpers';
import { renderCouponListItem } from './coupon-item';
import { kuponmat_v2_disc_rank, notExpiredLocal } from './hub-common';
import { readingTime, rendered, rmPostTitle } from './rankmath';
import { ROBOTS_NOINDEX, THEME_CLASSES, authorPerson } from './blog-helpers';

type Rendered = { ctx: PageCtx; main: string };
export const SEARCH_SHARDS = 128;
export const REQ_PLACEHOLDER = '%%KMREQ%%';
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/* ------------------------------------------------------------------ data */
/** Coupons the search can return (published, expire >= now local); expiry is re-checked in the browser. */
let _searchable: Post[] | null = null;
function searchableCoupons(): Post[] {
  return (_searchable ??= (db().postsByType.get('coupon') || []).filter((p) => p.status === 'publish' && notExpiredLocal(p)));
}
const discRank = (p: Post) => {
  const m = get_post_meta(p.id, '_km_disc_rank');
  return m !== '' && m != null ? Math.trunc(Number(m)) || 0 : kuponmat_v2_disc_rank(p);
};

/** /km-data/hledani/index.json: s = stores [folded name, folded slug, display name, url, count, term id], c = coupons [id, rank, expire, folded text]. */
export function searchIndex(): { s: unknown[]; c: unknown[]; n: number } {
  const stores = storeTerms().map((t: Term) => [fold(html_entity_decode(t.name)), fold(t.slug), kuponmat_store_display_name(t) || t.name, get_term_link(t), t.count, t.id]);
  const coupons = searchableCoupons()
    .map((p) => ({ p, r: discRank(p), e: Number(p.cdata?.expire) || 0 }))
    .sort((a, b) => b.r - a.r || a.e - b.e || a.p.id - b.p.id)
    .map(({ p, r, e }) => [p.id, r, e, fold([html_entity_decode(p.title), wp_strip_all_tags(html_entity_decode(p.excerpt)), wp_strip_all_tags(html_entity_decode(p.content))]
      .join('\n').replace(/\s+/g, ' '))]);
  return { s: stores, c: coupons, n: SEARCH_SHARDS };
}
let _stores: Term[] | null = null;
/** get_terms(coupon-store, hide_empty) ordered by name (utf8mb4_unicode_ci ≈ folded compare). */
function storeTerms(): Term[] {
  return (_stores ??= db().terms.filter((t) => t.tax === 'coupon-store' && t.count > 0)
    .sort((a, b) => fold(a.name).localeCompare(fold(b.name)) || a.id - b.id));
}
/**
 * /km-data/hledani/<n>.json: { "<coupon id>": coupon-list-item HTML (request URI as REQ_PLACEHOLDER),
 * "s<term id>": store logo HTML } for ids ≡ n (mod SEARCH_SHARDS).
 */
export function searchShard(n: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of searchableCoupons()) if (p.id % SEARCH_SHARDS === n) out[p.id] = renderCouponListItem(p, { isStoreTax: false, requestUri: REQ_PLACEHOLDER });
  for (const t of storeTerms()) if (t.id % SEARCH_SHARDS === n) { const img = kuponmat_get_store_image(t.id, 'kuponmat-store-logo'); if (img) out[`s${t.id}`] = img; }
  return out;
}

/* ------------------------------------------------------------------ client script */
const CLIENT_JS = `(function(){
var q=new URLSearchParams(location.search),kw=(q.get('keyword')||q.get('s')||'').replace(/<[^>]*>/g,'').replace(/[\\r\\n\\t ]+/g,' ').trim();
if(!kw)return;
var box=document.querySelector('.km-search-results');if(!box)return;
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');}
function fold(s){return s.normalize('NFD').replace(/\\p{M}/gu,'').toLowerCase();}
var h1=box.querySelector('h1');if(h1)h1.innerHTML='\\n                V\\u00fdsledky hled\\u00e1n\\u00ed: &ldquo;'+esc(kw)+'&rdquo;            ';
var base='/km-data/';
fetch(base+'hledani/index.json').then(function(r){return r.json();}).then(function(d){
 var f=fold(kw),now=Date.now()/1000+${'${OFF}'};
 var stores=d.s.filter(function(s){return s[0].indexOf(f)>-1||s[1].indexOf(f)>-1;}).slice(0,10);
 var words=f.split(' ').filter(function(w){return w&&!(w.length===1&&/^[a-z-]$/.test(w));});
 var ids=d.c.filter(function(c){if(c[2]<now)return false;for(var i=0;i<words.length;i++){if(c[3].indexOf(words[i])<0)return false;}return true;}).slice(0,20).map(function(c){return c[0];});
 var need={};ids.forEach(function(id){need[id%d.n]=1;});stores.forEach(function(st){need[st[5]%d.n]=1;});
 return Promise.all(Object.keys(need).map(function(n){return fetch(base+'hledani/'+n+'.json').then(function(r){return r.json();});})).then(function(sh){
  var items={};sh.forEach(function(o){for(var k in o)items[k]=o[k];});
  var req=esc(location.pathname+location.search);
  var h='\\n\\n            ';
  if(stores.length){
   h+='\\n                            <div class="km-section-header" style="margin-top:8px;">\\n                    <h2>Obchody</h2>\\n                </div>\\n                <div class="km-store-grid" style="margin-bottom:36px;">\\n';
   stores.forEach(function(s){h+='                                        <a href="'+esc(s[3])+'" class="km-store-card">\\n                        '+(items['s'+s[5]]||'<span class="km-store-initial">'+esc(Array.from(s[2])[0]||'')+'</span>')+'                        <div>\\n                            <div class="store-name">'+esc(s[2])+'</div>\\n                            <div class="store-count">'+s[4]+' kup\\u00f3n\\u016f</div>\\n                        </div>\\n                    </a>\\n';});
   h+='                                    </div>\\n                ';
  }
  h+='\\n                ';
  if(ids.length){
   h+='                <div class="km-section-header">\\n                    <h2>Kup\\u00f3ny</h2>\\n                </div>\\n                <div class="km-coupon-list">\\n';
   ids.forEach(function(id){h+='                                            '+(items[id]||'').split('${REQ_PLACEHOLDER}').join(req);});
   h+='                                    </div>\\n                ';
  }
  h+='\\n                ';
  if(!stores.length&&!ids.length)h+='                <div class="km-coupon-list-item km-coupon-empty">\\n                    <div class="km-coupon-list-content">\\n                        <h3>Pro hledan\\u00fd v\\u00fdraz nebyly nalezeny \\u017e\\u00e1dn\\u00e9 v\\u00fdsledky.</h3>\\n                        <p>Zkuste jin\\u00fd n\\u00e1zev obchodu nebo kl\\u00ed\\u010dov\\u00e9 slovo.</p>\\n                    </div>\\n                </div>\\n                ';
  box.insertAdjacentHTML('beforeend',h+'\\n            ');
  if(location.hash){var t=location.hash;location.hash='';location.hash=t;}
 });
}).catch(function(){});
})();`;

/** Coupon expiry is stored as local wall-clock seconds (current_time('timestamp')); shift the browser clock to Prague. */
function clientJs(): string {
  const off = `(function(){try{var p=new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Prague',timeZoneName:'longOffset'}).formatToParts(new Date()).find(function(x){return x.type==='timeZoneName';}).value.match(/([+-])(\\d\\d):?(\\d\\d)?/);return p?(p[1]==='-'?-1:1)*(p[2]*3600+(p[3]||0)*60):3600;}catch(e){return 3600;}})()`;
  return CLIENT_JS.replace('${OFF}', off);
}

/* ------------------------------------------------------------------ /hledani/ */
export function renderSearchPage(page: Post): Rendered {
  const main = `<main>
    <div class="km-container">

        <div class="km-search-results">
            <h1>
                Hledání kupónů            </h1>

                    </div>

    </div>
</main>
`;
  const url = get_permalink(page);
  const title = rmPostTitle(page);
  const pub = isoGmt(page.date_gmt), mod = isoGmt(page.modified_gmt);
  const author = authorPerson(Number(page.author ?? 0));
  const ld = graph([
    orgNode(), websiteNode(),
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: title, datePublished: pub, dateModified: mod, isPartOf: { '@id': `${SITE}/#website` }, inLanguage: 'cs' },
    author.node,
    { '@type': 'Article', headline: title, datePublished: pub, dateModified: mod, author: { '@id': author.node['@id'], name: author.name }, publisher: { '@id': `${SITE}/#organization` },
      name: title, '@id': `${url}#richSnippet`, isPartOf: { '@id': `${url}#webpage` }, inLanguage: 'cs', mainEntityOfPage: { '@id': `${url}#webpage` } },
  ]);
  const ctx: PageCtx = {
    seo: {
      title: esc_html(title), robots: ROBOTS_NOINDEX, canonical: null, ogUrl: url, ogType: 'article', jsonld: ld,
      ogUpdated: mod !== pub ? mod : undefined,
      ogAfter: mod !== pub ? [['article:published_time', pub], ['article:modified_time', mod]] : [['article:published_time', pub]],
      twitter: readingTime(rendered(page.id)?.html ?? ''),
    },
    bodyClass: `wp-singular page-template page-template-page-tpl_search page-template-page-tpl_search-php page page-id-${page.id} ${THEME_CLASSES}`,
    pageMeta: { type: 'page', slug: '' }, url,
    footerExtra: `<script id="km-search-static">${clientJs()}</script>`,
  };
  return { ctx, main };
}

/* ------------------------------------------------------------------ 404.php */
export function render404(): Rendered {
  const stores = kuponmat_get_top_stores(6);
  const main = `<main>
    <div class="km-container">
        <div class="km-404">
            <div class="km-404-ticket" aria-hidden="true">404</div>
            <h1>Tenhle kupón už někdo ustřihl</h1>
            <p>Stránka, kterou hledáte, neexistuje nebo nabídka mezitím skončila. Zkuste najít obchod znovu:</p>
            ${searchForm('Jaký obchod hledáte?', 'km-q-404')}
        </div>

        ${stores.length ? `        <section class="km-section">
            <div class="km-section-header">
                <h2>Oblíbené obchody</h2>
                <a href="${esc_url(`${SITE}/obchody/`)}">Všechny obchody &rsaquo;</a>
            </div>
            <div class="km-store-grid">
                ${stores.map((s) => {
                  const img = kuponmat_get_store_image(s.id, 'kuponmat-store-logo');
                  const name = kuponmat_store_display_name(s) || s.name;
                  return `                <a href="${esc_url(get_term_link(s))}" class="km-store-card">
                    ${img || `<span class="km-store-initial">${esc_html(mb_substr(name, 0, 1))}</span>`}
                    <div>
                        <div class="store-name">${esc_html(name)}</div>
                        <div class="store-count">${s.count} ${esc_html(kuponmat_cs_plural(s.count, 'kupón', 'kupóny', 'kupónů'))}</div>
                    </div>
                </a>
                `;
                }).join('')}            </div>
        </section>
        ` : ''}
        <p style="text-align:center;margin-top:30px;">
            <a href="${esc_url(`${SITE}/`)}" class="km-btn">Zpět na úvodní stránku</a>
        </p>
    </div>
</main>
`;
  const ld = graph([
    { '@type': 'WholesaleStore', '@id': `${SITE}/#organization`, name: 'KupónMat', url: SITE, openingHours: ['Mo,Tu,We,Th,Fr,Sa,Su 09:00-17:00'] },
    websiteNode(),
    { '@type': 'WebPage', '@id': '#webpage', name: 'Stránka nenalezena | KupónMat', isPartOf: { '@id': `${SITE}/#website` }, inLanguage: 'cs' },
  ]);
  const ctx: PageCtx = {
    seo: { title: 'Stránka nenalezena | KupónMat', robots: ROBOTS_NOINDEX, canonical: null, ogType: 'article', jsonld: ld },
    bodyClass: `error404 ${THEME_CLASSES}`,
    pageMeta: { type: 'not_found', slug: '' }, url: `${SITE}/404/`,
  };
  return { ctx, main };
}
