/*!
 * km-out.js — client-side replacements of WordPress request handlers for kuponmat.cz on Cloudflare Pages.
 * Loaded only when needed (guard in renderFooterTail, src/wp/chrome.ts):
 *  1) /?cout= /?sout= /?dout= /?csout=<id>  (km-fast-out.php + kuponmat_affiliate_out): target from
 *     /km-data/o/<id % 128>.json, GA4 `affiliate_click` (only with analytics consent, like live), location.replace.
 *     Parameter precedence as the Couponis plugin: cout beats csout, then sout, then dout.
 *  2) /?store=<term_id>  (kuponmat_search_store_redirect) → /shop/<slug>/.
 *  3) /?s=<q>  (WordPress search) → /hledani/?keyword=<q>.
 *  4) 404 page (body.error404): includes/redirect404.php + legacy coupon detail rules resolved from
 *     /km-data/{stores,r}.json and /km-data/k/<hash>.json; location.replace to the nearest relevant page.
 * Data built by src/seo/affiliate.ts and src/seo/kmdata.ts. Plain ES5, no dependencies.
 */
(function () {
    'use strict';
    var SITE = 'https://kuponmat.cz';
    var O_SHARDS = 128, K_SHARDS = 32;
    var GA_ID = 'G-FCM8FJM847';

    function getJSON(url, cb) {
        var x = new XMLHttpRequest();
        x.open('GET', url, true);
        x.onreadystatechange = function () {
            if (x.readyState !== 4) { return; }
            var d = null;
            if (x.status === 200) { try { d = JSON.parse(x.responseText); } catch (e) { d = null; } }
            cb(d);
        };
        x.send();
    }
    function qparam(name) {
        var m = location.search.match(new RegExp('[?&]' + name + '=([^&#]*)'));
        if (!m) { return null; }
        try { return decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (e) { return m[1]; }
    }
    function go(url) { location.replace(url); }

    /* ---------- 1) affiliate out ---------- */
    var NETS = [['ehub', ['ehub.cz']], ['cj', ['dpbolvw.net', 'anrdoezrs.net', 'kqzyfj.com', 'jdoqocy.com', 'tkqlhce.com', 'emjcd.com', 'ftjcfx.com', 'afcyhf.com']],
        ['affiliateport', ['affiliateport.eu', 'affiliateport.com']], ['dognet', ['dognet.com', 'dognet.sk', 'dognet.cz']], ['espoluprace', ['espoluprace.cz']],
        ['affial', ['affial.com', 'a_aid=637035ea64181']], ['tradedoubler', ['tradedoubler.com', 'tradedoubler.net']], ['awin', ['awin1.com', 'zenaps.com']],
        ['admitad', ['admitad.com', 'lenkmio.com']], ['tradetracker', ['tradetracker.net']], ['affilmaster', ['affilmaster.com']], ['tipsport-partner', ['partnerredirectaction.do']]];
    function network(url) {
        var u = String(url).toLowerCase(), i, j;
        for (i = 0; i < NETS.length; i++) { for (j = 0; j < NETS[i][1].length; j++) { if (u.indexOf(NETS[i][1][j]) !== -1) { return NETS[i][0]; } } }
        if (/[?&](a_box|a_aid|a_bid)=/i.test(u)) { return 'abox'; }
        if (/[?&](idp|banner_id)=/i.test(u)) { return 'vlastni-program'; }
        if (/[?&]utm_term=q6q55khb\b/i.test(u)) { return 'slevomat-partner'; }
        if (/[?&]ap=ww19wz\b/i.test(u)) { return 'vlastni-program'; }
        return 'BEZ-ATRIBUCE';
    }
    function consent() { return /(?:^|;\s*)km_consent=1(?:;|$)/.test(document.cookie); }
    function isBot() { return /(bot|crawl|spider|slurp|headless|preview|monitor|curl|wget|python-requests)/i.test(navigator.userAgent || ''); }

    /** GA4 event like kuponmat_affiliate_track() (same parameter names = existing custom dimensions). */
    function track(url, storeSlug, couponId, hasCode, type, placement, done) {
        if (!consent() || isBot()) { done(); return; }
        var fired = false;
        function fin() { if (!fired) { fired = true; done(); } }
        var dl = window.dataLayer = window.dataLayer || [];
        // the redirect page must not count as a page view: neutralise the queued gtag('config') from the head
        for (var i = 0; i < dl.length; i++) {
            var a = dl[i];
            if (a && a[0] === 'config' && a[1] === GA_ID) { try { a[2] = { send_page_view: false }; } catch (e) { /* ignore */ } }
        }
        var g = window.gtag || function () { dl.push(arguments); };
        g('event', 'affiliate_click', {
            merchant_slug: storeSlug || '(neznamy)', network: network(url), coupon_id: String(couponId), has_code: hasCode ? 'yes' : 'no',
            placement: placement, out_type: type, link_url: String(url).slice(0, 100),
            cookie_ok: /(?:^|;\s*)_ga=/.test(document.cookie) ? 'yes' : 'missing',
            transport_type: 'beacon', event_callback: fin, event_timeout: 1200
        });
        if (window.kmLoadAnalytics) { window.kmLoadAnalytics(); }
        setTimeout(fin, 1500);
    }

    function outParams() {
        var p = { cs: qparam('csout'), c: qparam('cout'), s: qparam('sout'), d: qparam('dout') };
        var pick = null;
        if (p.cs) { pick = { type: 'csout', id: parseInt(p.cs, 10) }; }
        if (p.c) { pick = { type: 'cout', id: parseInt(p.c, 10) }; }
        else if (p.s) { pick = { type: 'sout', id: parseInt(p.s, 10) }; }
        else if (p.d) { pick = { type: 'dout', id: parseInt(p.d, 10) }; }
        return pick && pick.id > 0 ? pick : null;
    }

    function handleOut(pick, next) {
        getJSON('/km-data/o/' + (pick.id % O_SHARDS) + '.json', function (d) {
            if (!d) { next(); return; }
            var url = '', slug = '', hasCode = 0, placement = 'coupon', storeId = 0, couponId = 0;
            if (pick.type === 'sout') {
                var s = d.s && d.s[pick.id];
                if (s) { url = s[0]; slug = s[1]; }
                placement = 'store'; storeId = pick.id;
            } else {
                var c = d.c && d.c[pick.id];
                if (c) { url = pick.type === 'cout' ? c[0] : pick.type === 'dout' ? c[1] : c[2]; slug = c[3]; hasCode = c[4]; }
                couponId = pick.id;
            }
            if (!url) { next(); return; } // like live: no target → the page stays
            track(url, slug, couponId, hasCode, pick.type, storeId > 0 ? 'store' : placement, function () { go(url); });
        });
    }

    function handleStore(id, next) {
        getJSON('/km-data/o/' + (id % O_SHARDS) + '.json', function (d) {
            var s = d && d.s && d.s[id];
            if (s && s[1]) { go(SITE + '/shop/' + s[1] + '/'); } else { next(); }
        });
    }

    /* ---------- 4) 404 resolver (includes/redirect404.php) ---------- */
    function kmHash(s) {
        var h = 5381;
        for (var i = 0; i < s.length; i++) { h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; }
        return h >>> 0;
    }
    function fold(s) { return String(s).normalize ? String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() : String(s).toLowerCase(); }
    var DOMAIN = { cz: 1, sk: 1, eu: 1, com: 1, net: 1, de: 1, pl: 1, at: 1, hu: 1, io: 1 };

    function resolve404(path, S, R, kmap) {
        var stores = {}, i;
        for (i = 0; i < S.s.length; i++) { stores[S.s[i][2]] = S.s[i]; }
        var cats = {};
        for (i = 0; i < R.cats.length; i++) { cats[R.cats[i][0]] = R.cats[i]; }
        function storeUrl(s) { return stores[s] ? '/shop/' + s + '/' : ''; }
        function catUrl(s) { return cats[s] ? '/kupony/' + s + '/' : ''; }
        function nameLike(rows, idxName, idxCount, first, n) {
            var f = fold(first), out = [];
            for (var j = 0; j < rows.length; j++) { if (rows[j][idxCount] > 0 && fold(rows[j][idxName]).indexOf(f) !== -1) { out.push(rows[j]); } }
            out.sort(function (a, b) { return b[idxCount] - a[idxCount]; });
            return out.slice(0, n);
        }
        function findStore(slug) {
            var parts = slug.split('-');
            while (parts.length >= 1) {
                var u = storeUrl(parts.join('-'));
                if (u) { return u; }
                parts.pop();
                if (!parts.length) { break; }
            }
            var first = slug.split('-')[0];
            if (first.length >= 4) {
                var c = nameLike(S.s, 1, 3, first, 3);
                for (var j = 0; j < c.length; j++) { if (c[j][2].indexOf(first) === 0) { return '/shop/' + c[j][2] + '/'; } }
            }
            return '';
        }
        function findCategory(slug) {
            if (R.findcat[slug]) { var u0 = catUrl(R.findcat[slug]); if (u0) { return u0; } }
            var u = catUrl(slug);
            if (u) { return u; }
            var first = slug.split('-')[0];
            if (first.length >= 4) { var c = nameLike(R.cats, 1, 2, first, 1); if (c.length) { return '/kupony/' + c[0][0] + '/'; } }
            return '';
        }
        function legacyTarget(slug) {
            var v = R.legacy[slug];
            if (!v) { return ''; }
            return v.indexOf('shop:') === 0 ? storeUrl(v.slice(5)) : catUrl(v);
        }
        function deadCouponStore(slug) {
            var t = slug.split('-'), n = t.length;
            if (n < 2) { return ''; }
            for (var k = Math.min(6, n - 1); k >= 1; k--) {
                var tail = t.slice(n - k).join('-');
                if (tail.length < 4) { continue; }
                if (t[n - k - 1] !== 'na' && !DOMAIN[t[n - 1]]) { continue; }
                if (stores[tail]) { return '/shop/' + tail + '/'; }
            }
            return '';
        }
        function letakChain(slug) {
            if (!slug) { return ''; }
            var base = slug.replace(/-letak(-.*)?$/, '');
            var parts = (base !== '' ? base : slug).split('-');
            while (parts.length) {
                if (R.lchains.indexOf(parts.join('-')) !== -1) { return '/letaky/' + parts.join('-') + '/'; }
                parts.pop();
            }
            return '';
        }

        if (path === '' || /\.(php|js|json|yml|txt|xml|sqlite3?|env|png|jpe?g|webp|gif|svg|css|map)$/i.test(path)) { return ''; }
        path = path.replace(/^coupon-store\//, 'shop/').replace(/^coupon-category\//, 'kupony/');
        var m, g;
        for (g in R.removed) {
            if (Object.prototype.hasOwnProperty.call(R.removed, g)) {
                var q = g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                if (new RegExp('^(shop/' + q + '(/.*)?|kupon/[^/]*-na-' + q + ')$').test(path) && storeUrl(R.removed[g])) { return storeUrl(R.removed[g]); }
            }
        }
        if ((m = path.match(/^letak(?:\/([^/]+))?(?:\/.*)?$/))) { return letakChain(m[1] || '') || '/letaky/'; }
        // kuponmat-akce .htaccess (22. 12. 2026): dropped /akce/<a>/<b>/ → /akce/<a>/, /akce/<a>/ → /akce/ (files untouched)
        if (/^akce\//.test(path) && !/\.[a-z0-9]{2,5}$/i.test(path)) {
            if ((m = path.match(/^akce\/(.+)\/[^/]+$/))) { return '/akce/' + m[1] + '/'; }
            return '/akce/';
        }
        var target = '';
        if ((m = path.match(/^shop\/([^/]+)\/page\/\d+$/))) {
            if (storeUrl(m[1])) { return storeUrl(m[1]); }
            path = 'shop/' + m[1];
        }
        if ((m = path.match(/^kupony\/([^/]+)(\/page\/\d+)?$/))) { return findCategory(m[1]) || '/slevove-kupony/'; }
        if ((m = path.match(/^(?:kupon|coupon)\/([^/]+)$/))) {
            var s = m[1];
            if (kmap && kmap[s]) { return '/shop/' + kmap[s] + '/'; }      // live coupon / old slug → its store
            target = deadCouponStore(s);                                    // kuponmat_store_from_dead_coupon_slug
            if (!target && path.indexOf('kupon/') === 0) {
                var mm = s.match(/-na-([a-z0-9-]+)$/);
                if (mm) { target = legacyTarget(mm[1]) || findStore(mm[1]); }
            }
            return target || '/slevove-kupony/';
        }
        if ((m = path.match(/^shop\/([^/]+)$/))) {
            var slug = m[1];
            if (R.gone[slug]) { target = catUrl(R.gone[slug]); }
            return target || legacyTarget(slug) || findStore(slug) || '/obchody/';
        }
        if (/^(produkt|zbozi-vyprodej|pece-o-plet)(\/|$)/.test(path)) { return catUrl(path.indexOf('produkt') === 0 ? 'doplnky-hodinky-a-sperky' : 'kosmetika-zdravi-vyziva') || '/slevove-kupony/'; }
        if (/^(leto|poznavaci-zajezdy|kempy|dovolena)(\/|$)/.test(path)) { return catUrl('cestovani-a-ubytovani'); }
        return '';
    }

    function handle404() {
        var path;
        try { path = decodeURIComponent(location.pathname); } catch (e) { path = location.pathname; }
        path = path.replace(/^\/+|\/+$/g, '');
        if (!/^(shop|kupony|kupon|coupon|coupon-store|coupon-category|letak|produkt|zbozi-vyprodej|pece-o-plet|leto|poznavaci-zajezdy|kempy|dovolena)(\/|$)/.test(path)) { return; }
        var need = 2, S = null, R = null, kmap = null;
        var km = path.match(/^(?:kupon|coupon)\/([^/]+)$/);
        if (km) { need = 3; }
        function done() {
            if (--need > 0) { return; }
            if (!S || !R) { return; }
            var t = resolve404(path, S, R, kmap);
            if (t && t.replace(/\/+$/, '') !== ('/' + path).replace(/\/+$/, '')) { go(SITE + t); }
        }
        getJSON('/km-data/stores.json', function (d) { S = d; done(); });
        getJSON('/km-data/r.json', function (d) { R = d; done(); });
        if (km) { getJSON('/km-data/k/' + (kmHash(km[1]) % K_SHARDS) + '.json', function (d) { kmap = d; done(); }); }
    }

    /* ---------- dispatch (same order as live: fast-out mu-plugin → ?store → search → 404) ---------- */
    function rest() {
        var st = qparam('store');
        if (st && parseInt(st, 10) > 0) { handleStore(parseInt(st, 10), rest2); return; }
        rest2();
    }
    function rest2() {
        var s = qparam('s');
        if (s !== null && s.replace(/\s+/g, '') !== '') { go(SITE + '/hledani/?keyword=' + encodeURIComponent(s)); return; }
        if (document.body && /(^|\s)error404(\s|$)/.test(document.body.className)) { handle404(); }
    }
    var pick = outParams();
    if (pick) { handleOut(pick, rest); } else { rest(); }
})();
