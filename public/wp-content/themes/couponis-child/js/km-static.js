/*!
 * km-static.js — static replacements for WordPress admin-ajax calls (kuponmat.cz on Cloudflare Pages).
 * Loaded (defer) after jQuery and BEFORE the parent custom.js, so custom.js / km-ux.js stay unchanged:
 *  - action=show_code  → /km-data/c/<id % 256>.json (built by src/pages/km-data/c/[shard].json.ts), modal HTML
 *                        rebuilt here byte-identical to couponis_show_code() (src/tpl/coupon-modal.ts has the data side).
 *  - action=feedback   → no request; sets the couponis_feedback cookie like the plugin and returns its HTML.
 * Implemented as a jQuery ajax transport ('+*'): requests with other actions fall through to the normal XHR.
 * Plain ES5, no dependencies.
 */
(function () {
    'use strict';
    var SITE = 'https://kuponmat.cz';
    var BASE = '/km-data/c/';
    var SHARDS = 256;
    var shards = {};

    function rawurlencode(s) {
        return encodeURIComponent(String(s)).replace(/[!'()*]/g, function (c) {
            return '%' + c.charCodeAt(0).toString(16).toUpperCase();
        });
    }
    function loadShard(n, cb) {
        var s = shards[n];
        if (s && s.data) { cb(s.data); return; }
        if (s) { s.cbs.push(cb); return; }
        s = shards[n] = { data: null, cbs: [cb] };
        var x = new XMLHttpRequest();
        x.open('GET', BASE + n + '.json', true);
        x.onreadystatechange = function () {
            if (x.readyState !== 4) { return; }
            var d = null;
            if (x.status >= 200 && x.status < 300) { try { d = JSON.parse(x.responseText); } catch (e) { d = null; } }
            if (d) { s.data = d; } else { delete shards[n]; }
            var cbs = s.cbs; s.cbs = [];
            for (var i = 0; i < cbs.length; i++) { cbs[i](d); }
        };
        x.send(null);
    }
    function feedbackIds() {
        var m = document.cookie.match(/(?:^|;\s*)couponis_feedback=([^;]*)/);
        return m && m[1] ? decodeURIComponent(m[1]).split('-') : [];
    }
    function inArray(v, a) { for (var i = 0; i < a.length; i++) { if (String(a[i]) === String(v)) { return true; } } return false; }

    var FB_DISABLED = '<a href="javascript:;" class="disabled"><i class="icon-like"></i></a>\n\t\t<a href="javascript:;" class="disabled"><i class="icon-dislike"></i></a>\n';
    /* couponis_feedback_links() */
    function feedbackLinks(id) {
        if (inArray(id, feedbackIds())) { return '\t\t' + FB_DISABLED + '\t\t'; }
        return '\t\t<a href="javascript:;" class="feedback-record-action" data-value="+" data-coupon_id="' + id + '"><i class="icon-like"></i></a>\n' +
            '\t\t<a href="javascript:;" class="feedback-record-action" data-value="-" data-coupon_id="' + id + '"><i class="icon-dislike"></i></a>\n\t\t';
    }

    var TAIL = ["\t\t\t\t</p>\n\t\t\t</div>\n\t\t</div>\n\n\t\t<div class=\"modal-body modal-body-share\">\n\n\t\t\t<div class=\"flex-wrap flex-always\">\n\t\t\t\t<div class=\"flex-left\">\n\t\t\t\t\t<a href=\"javascript:;\" class=\"small-action modal-content-action\">\n\t\t\t\t\t\tZOBRAZIT INFORMACE\t\t\t\t\t</a>\n\t\t\t\t</div>\n\t\t\t\t<div class=\"flex-right\">\n\t\t\t\t\t\t<div class=\"post-share\">\r\n\t\t<a href=\"https://www.facebook.com/sharer/sharer.php?u=", "PE", "\" class=\"share facebook\" target=\"_blank\" title=\"Share on Facebook\"><i class=\"fa fa-facebook fa-fw\"></i></a>\r\n\t\t<a href=\"http://twitter.com/intent/tweet?source=Kup\u00f3nMat&amp;text=", "PE", "\" class=\"share twitter\" target=\"_blank\" title=\"Share on X\"><i class=\"fa fa-twitter-x fa-fw\"></i></a>\r\n\t\t<a href=\"http://www.linkedin.com/shareArticle?mini=true&amp;url=", "PE", "&amp;title=", "TE", "&amp;source=Kup\u00f3nMat\" class=\"share linkedin\" target=\"_blank\" title=\"Share on LinkedIn\"><i class=\"fa fa-linkedin fa-fw\"></i></a>\r\n\t\t<a href=\"http://www.tumblr.com/share/link?url=", "PE", "&amp;name=", "TE", "\" class=\"share tumblr\" target=\"_blank\" title=\"Share on Tumblr\"><i class=\"fa fa-tumblr fa-fw\"></i></a>\r\n        <a href=\"https://t.me/share/url?url=", "PE", "&amp;text=", "TE", "\" class=\"share telegram\" target=\"_blank\" title=\"Share on Telegram\"><i class=\"fa fa-telegram fa-fw\"></i></a>\r\n        <a href=\"https://api.whatsapp.com/send?text=", "PE", "\" class=\"share whatsapp\" target=\"_blank\" title=\"Share on WhatsApp\"><i class=\"fa fa-whatsapp fa-fw\"></i></a>\r\n\t</div>\r\n\t\t\t\t\t</div>\n\t\t\t</div>\n\n\t\t\t<div class=\"modal-coupon-content hidden\">\n\t\t\t\t", "H", "\t\t\t</div>\n\n\t\t</div>\n\n\t\t<div class=\"modal-footer\">\n\t\t\t<ul class=\"list-unstyled list-inline\">\n\t\t\t\t<li>\n\t\t\t\t\t<span class=\"icon-lock-open\"></span> Pou\u017eito  ", "U", "\t\t\t\t</li>\n\t\t\t\t", "FOOT", "\t\t\t</ul>\n\n\t\t</div>\n\n\t\t"];
    /** couponis_show_code() output for coupon record c (see ModalCoupon in src/tpl/coupon-modal.ts) and its store st. */
    function modalHtml(id, c, st) {
        var link = c.l === 'c' ? SITE + '/?csout=' + id : (c.l === 's' && c.s ? SITE + '/?sout=' + c.s : '');
        var h = '\t\t<div class="modal-header">\n\t\t\t<h4 class="text-center">' + c.t + '</h4>\n' +
            '\t\t\t<button type="button" class="close" data-dismiss="modal" aria-hidden="true">&times;</i></button>\n\t\t</div>\n\n' +
            '\t\t<div class="modal-body">\n\n\t\t\t';
        if (st) {
            h += '\t\t\t\t<div class="text-center">\n\t\t\t\t\t';
            if (link) { h += '\t\t\t\t\t\t<a class="store-image" href="' + link + '" rel="nofollow" target="_blank">\n\t\t\t\t\t'; }
            h += '\t\t\t\t\t\t' + (st.i || '') + '\t\t\t\t\t';
            if (link) { h += '\t\t\t\t\t\t</a>\n\t\t\t\t\t'; }
            h += '\t\t\t\t</div>\n\t\t\t';
        }
        h += '\n\t\t\t';
        if (c.y === '1') {
            h += '<input type="text" class="coupon-code-modal header-alike" readonly="readonly" value="' + (c.k || '') + '" />' +
                "<p class=\"coupon-code-copied\">Klikn\u011bte na k\u00f3d pro automatick\u00e9 zkop\u00edrov\u00e1n\u00ed</p><p class=\"coupon-code-copied after-copy\">" +
                (link ? "K\u00f3d je zkop\u00edrovan\u00fd, pou\u017eijte ho <a href=\"" + link + '" target="_blank">zde</a>' : "K\u00f3d je zkop\u00edrovan\u00fd") + '</p>';
        } else if (c.y === '2') {
            if (c.k) { h += '<a class="coupon-code-modal header-alike print" href="" src="' + c.k + '" target="_blank">' + "VYTISKNOUT K\u00d3D" + '</a>'; }
        } else if (c.y === '3') {
            h += '<a class="coupon-code-modal header-alike sale-act-btn" href="' + SITE + '/?dout=' + id + '" target="_blank">' + "P\u0158EJ\u00cdT NA SLEVU" + '</a>' +
                "<p class=\"coupon-code-copied\">Klikn\u011bte na tla\u010d\u00edtko v\u00fd\u0161e a nakupujte se slevou</p>";
        }
        h += '\n\t\t\t<div class="coupon-works">\n\t\t\t\t<span>Fungovalo to?</span>\n\t\t\t\t<p class="feedback-wrap">\n\t\t\t\t\t' + feedbackLinks(id);
        var v = {
            PE: rawurlencode(SITE + '/kupon/' + c.p + '/'),
            TE: rawurlencode(c.g != null ? c.g : c.t),
            H: c.h || '',
            U: String(c.u),
            FOOT: st ? '\t\t\t\t\t<li>\n\t\t\t\t\t\t<a href="' + st.u + '">\n\t\t\t\t\t\t\t' + "Zobrazit v\u0161echny <strong>" + st.n + "</strong> kup\u00f3ny a slevy" +
                '\t\t\t\t\t\t</a>\n\t\t\t\t\t</li>\n\t\t\t\t' : ''
        };
        for (var i = 0; i < TAIL.length; i++) { h += (i % 2) ? v[TAIL[i]] : TAIL[i]; }
        return h;
    }

    function gaEvent(name, params) {
        try {
            window.dataLayer = window.dataLayer || [];
            var g = window.gtag || function () { window.dataLayer.push(arguments); };
            g('event', name, params);
        } catch (e) {}
    }
    function parseData(d) {
        var o = {};
        if (!d) { return o; }
        if (typeof d === 'object') { return d; }
        var parts = String(d).split('&');
        for (var i = 0; i < parts.length; i++) {
            var kv = parts[i].split('=');
            try { o[decodeURIComponent(kv[0].replace(/\+/g, ' '))] = decodeURIComponent((kv[1] || '').replace(/\+/g, ' ')); } catch (e) {}
        }
        return o;
    }

    /* show_code: modal HTML for a coupon id; '' when the coupon is unknown (admin-ajax returned an empty body too). */
    function showCode(rawId, done) {
        var id = parseInt(rawId, 10);
        if (!(id > 0)) { done(200, ''); return; }
        loadShard(id % SHARDS, function (d) {
            if (!d) { done(404, ''); return; }
            var c = d.c && d.c[String(id)];
            done(200, c ? modalHtml(id, c, c.s ? (d.s || {})[String(c.s)] : null) : '');
        });
    }
    /* feedback: couponis_save_feedback() without the server (cookie + disabled links); counts are not kept. */
    function feedback(data) {
        var ids = feedbackIds();
        ids.push(String(data.coupon_id));
        var exp = new Date(Date.now() + 700 * 864e5).toUTCString();
        document.cookie = 'couponis_feedback=' + ids.join('-') + '; expires=' + exp + '; path=/';
        gaEvent('coupon_vote', { coupon_id: String(data.coupon_id), vote: data.feedback === '+' ? 'worked' : 'failed', source: 'modal_feedback' });
        return '\t' + FB_DISABLED.replace('\n\t\t', '\n\t') + '\t';
    }

    function install($) {
        $.ajaxTransport('+*', function (options, orig) {
            var data = parseData(orig && orig.data !== undefined ? orig.data : options.data);
            if (data.action !== 'show_code' && data.action !== 'feedback') { return; }
            var aborted = false;
            return {
                send: function (headers, complete) {
                    var finish = function (status, text) {
                        if (aborted) { return; }
                        complete(status, status === 200 ? 'success' : 'error', { text: text });
                    };
                    if (data.action === 'feedback') { var r = feedback(data); setTimeout(function () { finish(200, r); }, 0); return; }
                    showCode(data.coupon_id, finish);
                },
                abort: function () { aborted = true; }
            };
        });
    }

    window.KM_STATIC = { modalHtml: modalHtml, rawurlencode: rawurlencode, loadShard: loadShard, showCode: showCode };
    if (window.jQuery) {
        install(window.jQuery);
    } else {
        var tries = 0, t = setInterval(function () {
            if (window.jQuery) { clearInterval(t); install(window.jQuery); } else if (++tries > 200) { clearInterval(t); }
        }, 25);
    }
})();
