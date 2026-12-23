/**
 * KuponMat UX — živý našeptávač, klientská expirace, copy fallback.
 * Vanilla JS, žádné závislosti. Konfigurace přes window.KM_UX (wp_localize_script).
 */
(function () {
    'use strict';

    var cfg = window.KM_UX || {};
    var ajaxUrl = cfg.ajax || '/wp-admin/admin-ajax.php';

    /* ============================================================
       1) ŽIVÝ NAŠEPTÁVAČ
       ============================================================ */
    // Od redesignu (11. 10. 2026) může být hledání na stránce víckrát (hlavička, hero, 404).
    function initAutocomplete() {
        var forms = document.querySelectorAll('.km-search form.main-search');
        for (var f = 0; f < forms.length; f++) { initAutocompleteForm(forms[f]); }
    }

    // Static site (Cloudflare Pages): admin-ajax km_store_search → /km-data/stores.json searched in the browser,
    // same matching as kuponmat_ajax_store_search() (prefix hits first, max 8; compact name/slug fallback).
    var kmStoresPromise = null;
    function kmFold(s) {
        s = String(s);
        if (s.normalize) { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
        return s.toLowerCase();
    }
    function kmStaticStoreSearch(q) {
        if (!kmStoresPromise) {
            kmStoresPromise = fetch(ajaxUrl + 'stores.json').then(function (r) { return r.json(); })
                .catch(function (e) { kmStoresPromise = null; throw e; });
        }
        return kmStoresPromise.then(function (d) {
            var needle = kmFold(q.trim());
            if (needle.length < 2) { return { items: [] }; }
            var nc = needle.replace(/[-. ]/g, '');
            var prefix = [], substr = [], rows = (d && d.s) || [];
            for (var i = 0; i < rows.length; i++) {
                var r = rows[i], name = kmFold(r[1]);
                var pos = name.indexOf(needle);
                if (pos === -1) {
                    pos = (name.replace(/[-. ]/g, '') + ' ' + String(r[2]).replace(/-/g, '')).indexOf(nc);
                }
                if (pos === -1) { continue; }
                if (pos === 0) {
                    prefix.push(r);
                    if (prefix.length >= 8) { break; }
                } else if (substr.length < 8) {
                    substr.push(r);
                }
            }
            var items = prefix.concat(substr).slice(0, 8).map(function (r) {
                return { name: r[1], url: 'https://kuponmat.cz/shop/' + r[2] + '/', logo: r[4] ? (/^https?:/.test(r[4]) ? r[4] : d.u + r[4]) : '', count: r[3] };
            });
            return { items: items };
        });
    }

    function initAutocompleteForm(form) {
        var input = form.querySelector('input[name="keyword"]');
        var results = form.querySelector('.store-search-results');
        var list = form.querySelector('.store-search-list');
        var spinner = form.querySelector('.store-search-spin');
        if (!input || !results || !list) { return; }

        var timer = null;
        var activeIdx = -1;
        var lastQuery = '';
        var controller = null;

        function close() {
            results.classList.remove('active');
            list.innerHTML = '';
            activeIdx = -1;
        }

        function setActive(idx) {
            var items = list.querySelectorAll('li');
            for (var i = 0; i < items.length; i++) {
                items[i].classList.toggle('is-active', i === idx);
            }
            activeIdx = idx;
        }

        function render(items) {
            list.innerHTML = '';
            if (!items.length) { close(); return; }
            items.forEach(function (item) {
                var li = document.createElement('li');
                var a = document.createElement('a');
                a.href = item.url;
                if (item.logo) {
                    var img = document.createElement('img');
                    img.src = item.logo;
                    img.alt = item.name;
                    img.loading = 'lazy';
                    a.appendChild(img);
                }
                var span = document.createElement('span');
                span.textContent = item.name;
                a.appendChild(span);
                if (item.count > 0) {
                    var cnt = document.createElement('small');
                    cnt.className = 'km-ac-count';
                    cnt.textContent = item.count + (item.count === 1 ? ' kupón' : (item.count < 5 ? ' kupóny' : ' kupónů'));
                    a.appendChild(cnt);
                }
                li.appendChild(a);
                list.appendChild(li);
            });
            results.classList.add('active');
            activeIdx = -1;
        }

        function search(q) {
            if (controller) { controller.abort(); }
            controller = ('AbortController' in window) ? new AbortController() : null;
            if (spinner) { spinner.style.display = ''; }
            var url = ajaxUrl + '?action=km_store_search&q=' + encodeURIComponent(q);
            (/\/km-data\/$/.test(ajaxUrl) ? kmStaticStoreSearch(q) : fetch(url, { signal: controller ? controller.signal : undefined })
                .then(function (r) { return r.json(); }))
                .then(function (data) {
                    if (input.value.trim() !== q) { return; } // mezitím se psalo dál
                    render((data && data.items) || []);
                })
                .catch(function () { /* abort / síť — ticho */ })
                .then(function () {
                    if (spinner) { spinner.style.display = 'none'; }
                });
        }

        // Vyrad parent taxonomy_ajax autocomplete (maze nas seznam pres $storeList.html('')).
        // km-ux.js bezi jako deferred PRED jQuery.ready, takze nas listener je prvni v poradi.
        input.addEventListener('keyup', function (e) {
            e.stopImmediatePropagation();
        });

        input.setAttribute('autocomplete', 'off');
        input.addEventListener('input', function () {
            clearTimeout(timer);
            var q = input.value.trim();
            if (q.length < 2) { lastQuery = ''; close(); return; }
            if (q === lastQuery) { return; }
            timer = setTimeout(function () {
                lastQuery = q;
                search(q);
            }, 250);
        });

        input.addEventListener('keydown', function (e) {
            var items = list.querySelectorAll('li');
            if (!results.classList.contains('active') || !items.length) { return; }
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive(activeIdx < items.length - 1 ? activeIdx + 1 : 0);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive(activeIdx > 0 ? activeIdx - 1 : items.length - 1);
            } else if (e.key === 'Enter' && activeIdx >= 0) {
                e.preventDefault();
                var link = items[activeIdx].querySelector('a');
                if (link) { window.location.href = link.href; }
            } else if (e.key === 'Escape') {
                close();
            }
        });

        document.addEventListener('click', function (e) {
            if (!form.contains(e.target)) { close(); }
        });

        input.addEventListener('focus', function () {
            if (list.children.length && input.value.trim().length >= 2) {
                results.classList.add('active');
            }
        });
    }

    /* ============================================================
       2) KONEC PLATNOSTI KLIENTSKY (řeší zastaralou page cache)
       11. 10. 2026: < 24 h tiká odpočet (jen viditelné kupóny, jeden timer),
       po doběhnutí kupón zešedne a tlačítko se zablokuje — na skončenou
       nabídku nemá vést ?cout ani modal s kódem.
       ============================================================ */
    function dm(ts) {
        var d = new Date(ts * 1000);
        return d.getDate() + '. ' + (d.getMonth() + 1) + '.';
    }

    function pad(n) { return n < 10 ? '0' + n : '' + n; }

    function killCoupon(span) {
        var card = span.closest('.km-coupon-list-item, .km-coupon-card, .km-hero-ticket');
        if (!card || card.classList.contains('km-coupon-expired')) { return; }
        card.classList.add('km-coupon-expired');
        var btns = card.querySelectorAll('.coupon-action-button');
        for (var i = 0; i < btns.length; i++) {
            var b = btns[i];
            b.setAttribute('aria-disabled', 'true');
            b.classList.add('km-cta-dead');
            b.removeAttribute('href');
            b.removeAttribute('data-affiliate');
            b.removeAttribute('target');
            b.innerHTML = '<span class="code-text-full">Skončilo</span>';
        }
        // skončený kupón sjede na konec svého výpisu (sekci „Nedávno skončilo" nechává být)
        var list = card.parentNode;
        if (list && !card.closest('.km-expired-section') && list.lastElementChild !== card &&
            (list.classList.contains('km-coupon-list') || list.classList.contains('km-coupon-grid'))) {
            list.appendChild(card);
        }
    }

    // Klik na zablokovaný kupón zastaví dřív, než ho chytí delegovaný handler parentu (jQuery na document).
    document.addEventListener('click', function (e) {
        var b = e.target && e.target.closest ? e.target.closest('.coupon-action-button[aria-disabled="true"]') : null;
        if (b) { e.preventDefault(); e.stopPropagation(); }
    }, true);

    var liveSpans = [];
    var visible = typeof WeakSet !== 'undefined' ? new WeakSet() : null;

    function render(span, nowMs) {
        var ts = parseInt(span.getAttribute('data-expire-ts'), 10);
        if (!ts || ts >= 99999999999) { return false; }
        var diff = ts * 1000 - nowMs;
        span.classList.remove('soon', 'expired', 'km-expire--live');
        if (diff <= 0) {
            span.textContent = 'Skončilo ' + dm(ts);
            span.classList.add('expired');
            killCoupon(span);
            return false;
        }
        if (diff < 24 * 3600 * 1000) {
            var s = Math.floor(diff / 1000);
            span.textContent = 'Končí za ' + pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s % 3600 / 60)) + ':' + pad(s % 60);
            span.classList.add('soon', 'km-expire--live');
            return true;
        }
        var now = new Date(nowMs);
        var exp = new Date(ts * 1000);
        var days = Math.round((new Date(exp.getFullYear(), exp.getMonth(), exp.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
        if (days <= 7) {
            span.textContent = days <= 0 ? 'Končí dnes' : (days === 1 ? 'Končí zítra' : 'Končí za ' + days + (days <= 4 ? ' dny' : ' dní'));
            span.classList.add('soon');
        } else {
            span.textContent = 'Platí do ' + dm(ts);
        }
        return false;
    }

    function initExpire() {
        var spans = document.querySelectorAll('.km-expire[data-expire-ts]');
        var now = Date.now();
        liveSpans = [];
        for (var i = 0; i < spans.length; i++) {
            if (render(spans[i], now)) { liveSpans.push(spans[i]); }
        }
        if (!liveSpans.length) { return; }
        if (visible && 'IntersectionObserver' in window) {
            var io = new IntersectionObserver(function (entries) {
                entries.forEach(function (en) {
                    if (en.isIntersecting) { visible.add(en.target); } else { visible.delete(en.target); }
                });
            });
            liveSpans.forEach(function (s) { io.observe(s); });
        }
        if (initExpire.timer) { return; }
        initExpire.timer = setInterval(function () {
            var n = Date.now();
            liveSpans = liveSpans.filter(function (s) {
                if (visible && !visible.has(s)) { return true; } // mimo obrazovku netiká, jen čeká
                return render(s, n);
            });
            if (!liveSpans.length) { clearInterval(initExpire.timer); initExpire.timer = null; }
        }, 1000);
        // kupóny mimo obrazovku přepočítat aspoň jednou za minutu (mohou mezitím skončit)
        setInterval(function () {
            var n = Date.now();
            liveSpans.forEach(function (s) { render(s, n); });
        }, 60000);
    }

    /* ============================================================
       3) COPY FALLBACK + FEEDBACK (modal parent themu)
       ============================================================ */
    function initCopy() {
        document.addEventListener('click', function (e) {
            var el = e.target;
            if (!el || !el.matches || !el.matches('input.coupon-code-modal')) { return; }
            var code = el.value || '';
            if (!code) { return; }
            // Moderní clipboard API jako záloha k execCommand parent themu
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(code).catch(function () {});
            }
            el.classList.add('km-copied');
            setTimeout(function () { el.classList.remove('km-copied'); }, 1500);
        });
    }

    /* ============================================================
       4) PROHLÍŽEČ STRÁNEK LETÁKU (11. 10. 2026)
       Odkazy na plné stránky zůstávají (bez JS fungují jako dřív, nová karta).
       S JS se stránka otevře přes celou obrazovku: šipky, swipe, Esc.
       ============================================================ */
    function initLightbox() {
        var wrap = document.querySelector('[data-km-lb]');
        if (!wrap) { return; }
        var links = wrap.querySelectorAll('a[data-km-lb-src]');
        if (!links.length) { return; }
        var idx = 0;
        var lb = document.createElement('div');
        lb.className = 'km-lb';
        lb.setAttribute('role', 'dialog');
        lb.setAttribute('aria-modal', 'true');
        lb.setAttribute('aria-label', 'Prohlížení letáku');
        lb.innerHTML = '<img alt="">' +
            '<button type="button" class="km-lb-close" aria-label="Zavřít">&times;</button>' +
            '<button type="button" class="km-lb-prev" aria-label="Předchozí strana">&lsaquo;</button>' +
            '<button type="button" class="km-lb-next" aria-label="Další strana">&rsaquo;</button>' +
            '<span class="km-lb-count"></span>';
        document.body.appendChild(lb);
        var img = lb.querySelector('img');
        var count = lb.querySelector('.km-lb-count');
        var lastFocus = null;

        function show(i) {
            idx = (i + links.length) % links.length;
            var a = links[idx];
            img.src = a.getAttribute('data-km-lb-src');
            var thumb = a.querySelector('img');
            img.alt = thumb ? thumb.alt : '';
            count.textContent = (idx + 1) + ' / ' + links.length;
            // přednačti další stranu, ať listování nečeká na síť
            var next = links[(idx + 1) % links.length];
            (new Image()).src = next.getAttribute('data-km-lb-src');
        }
        function open(i) {
            lastFocus = document.activeElement;
            show(i);
            lb.classList.add('is-open');
            document.documentElement.classList.add('km-lb-open');
            lb.querySelector('.km-lb-close').focus();
            if (history.replaceState) { history.replaceState(null, '', '#strana-' + (idx + 1)); }
        }
        function close() {
            lb.classList.remove('is-open');
            document.documentElement.classList.remove('km-lb-open');
            if (lastFocus) { lastFocus.focus(); }
        }

        Array.prototype.forEach.call(links, function (a, i) {
            a.addEventListener('click', function (e) {
                if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) { return; }
                e.preventDefault();
                open(i);
            });
        });
        lb.querySelector('.km-lb-close').addEventListener('click', close);
        lb.querySelector('.km-lb-prev').addEventListener('click', function () { show(idx - 1); });
        lb.querySelector('.km-lb-next').addEventListener('click', function () { show(idx + 1); });
        lb.addEventListener('click', function (e) { if (e.target === lb) { close(); } });
        document.addEventListener('keydown', function (e) {
            if (!lb.classList.contains('is-open')) { return; }
            if (e.key === 'Escape') { close(); }
            else if (e.key === 'ArrowRight') { show(idx + 1); }
            else if (e.key === 'ArrowLeft') { show(idx - 1); }
        });
        var x0 = null;
        lb.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
        lb.addEventListener('touchend', function (e) {
            if (x0 === null) { return; }
            var dx = e.changedTouches[0].clientX - x0;
            if (Math.abs(dx) > 40) { show(idx + (dx < 0 ? 1 : -1)); }
            x0 = null;
        });
        // přímý odkaz na stranu (#strana-5) otevře prohlížeč rovnou na ní
        var m = /^#strana-(\d+)$/.exec(location.hash);
        if (m) { open(parseInt(m[1], 10) - 1); }
    }

    /* ============================================================
       5) MODAL: VÝRAZNÉ „ZKOPÍROVAT KÓD" (11. 10. 2026)
       Parent načítá obsah modalu AJAXem; na mobilu nikdo netuší, že má ťuknout
       do políčka s kódem. Tlačítko kopíruje stejně (clipboard API + execCommand).
       ============================================================ */
    function initModalCopy() {
        var box = document.querySelector('#showCode .coupon_modal_content');
        if (!box || !('MutationObserver' in window)) { return; }
        new MutationObserver(function () {
            var input = box.querySelector('input.coupon-code-modal');
            if (!input || box.querySelector('.km-copy-btn')) { return; }
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'km-copy-btn';
            btn.textContent = 'Zkopírovat kód';
            input.insertAdjacentElement('afterend', btn);
            btn.addEventListener('click', function () {
                var code = input.value || '';
                var done = function () {
                    btn.textContent = 'Zkopírováno ✓';
                    btn.classList.add('is-done');
                    input.classList.add('km-copied');
                    setTimeout(function () { btn.textContent = 'Zkopírovat kód'; btn.classList.remove('is-done'); }, 2200);
                };
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(code).then(done, function () { input.select(); try { document.execCommand('copy'); done(); } catch (e) {} });
                } else {
                    input.select();
                    try { document.execCommand('copy'); done(); } catch (e) {}
                }
            });
        }).observe(box, { childList: true, subtree: true });
    }

    /* ============================================================
       6) MOBIL: menu se při scrollu dolů schová, nahoru vrátí
       ============================================================ */
    function initHeader() {
        var head = document.querySelector('.km-header');
        if (!head || !window.matchMedia('(max-width: 900px)').matches) { return; }
        // Sčítá ujetou dráhu v jednom směru: schová po 24 px dolů, ukáže po 48 px nahoru.
        // Porovnávání dvou snímků (±6 px) reagovalo na každé cuknutí prstem a pomalý scroll ignorovalo.
        var last = Math.max(0, window.pageYOffset), drah = 0, ticking = false;
        window.addEventListener('scroll', function () {
            if (ticking) { return; }
            ticking = true;
            requestAnimationFrame(function () {
                var y = Math.max(0, window.pageYOffset), d = y - last; // max(0): iOS odskok nad začátkem stránky
                last = y;
                ticking = false;
                if (!d) { return; }
                if ((d > 0) !== (drah > 0)) { drah = 0; }
                drah += d;
                if (y < 120 || drah < -48) { head.classList.remove('km-header--compact'); }
                else if (drah > 24) { head.classList.add('km-header--compact'); }
            });
        }, { passive: true });
    }

    /* ============================================================
       7) MĚŘENÍ (GA4): co lidi zajímá — odkrytí kódu a zkopírování kódu
          (proklik ven měří server: affiliate_click v km_clicks + GA4)
       ============================================================ */
    var lastCtx = {};
    function gaEvent(name, params) {
        try {
            window.dataLayer = window.dataLayer || [];
            var g = window.gtag || function () { window.dataLayer.push(arguments); };
            g('event', name, params);
        } catch (e) {}
    }
    function ctxOf(btn) {
        var item = btn.closest('[data-km-store]');
        var sec = btn.closest('section');
        var h = sec && sec.querySelector('h2');
        var page = (window.KM_PAGE && window.KM_PAGE.type) || 'other';
        var id = item ? item.getAttribute('data-km-id') : '';
        if (!id) { var m = (btn.getAttribute('href') || '').match(/#o-(\d+)/); id = m ? m[1] : ''; }
        return {
            coupon_id: String(id || ''),
            merchant_slug: (item && item.getAttribute('data-km-store')) || (window.KM_PAGE && window.KM_PAGE.slug) || '',
            placement: page + (item && item.classList.contains('km-coupon-card') ? '_card' : '_list'),
            list_name: h ? h.textContent.trim().toLowerCase().slice(0, 40) : '',
            has_code: btn.querySelector('.partial-code') ? 'yes' : 'no'
        };
    }
    document.addEventListener('click', function (ev) {
        var btn = ev.target.closest && ev.target.closest('a.coupon-action-button');
        if (btn && !btn.hasAttribute('aria-disabled')) {
            lastCtx = ctxOf(btn);
            gaEvent('coupon_reveal', lastCtx);
            return;
        }
        var cp = ev.target.closest && ev.target.closest('.km-copy-btn, .coupon_modal_content input');
        if (cp) { gaEvent('code_copy', lastCtx); }
    }, true);

    /* ============================================================
       8) HLASOVÁNÍ U KUPONŮ (1. 12. 2026): „Fungoval“ / „Nefungoval“ (jen kód) a „Použil jsem“.
          Blok se vkládá do modalu po odkrytí kódu (parent skript ho plní AJAXem, proto MutationObserver).
          Stav hlasu drží jen localStorage (bez cookie); server dostane pseudonymní hlas (includes/votes.php).
       ============================================================ */
    var VOTE_KEY = 'km_votes_v1';
    function loadVotes() { try { return JSON.parse(localStorage.getItem(VOTE_KEY) || '{}') || {}; } catch (e) { return {}; } }
    function saveVote(id, patch) {
        try {
            var v = loadVotes(); v[id] = v[id] || {};
            for (var k in patch) { v[id][k] = patch[k]; }
            localStorage.setItem(VOTE_KEY, JSON.stringify(v));
        } catch (e) {}
    }
    function modalCouponId() {
        if (lastCtx && lastCtx.coupon_id) { return lastCtx.coupon_id; }
        var m = (location.hash || '').match(/o-(\d+)/);
        return m ? m[1] : '';
    }
    function voteBox(id, hasCode) {
        var st = loadVotes()[id] || {};
        var box = document.createElement('div');
        box.className = 'km-vote-box';
        box.setAttribute('data-km-vote-box', id);
        var q = hasCode ? 'Fungoval vám kód?' : 'Využili jste tuto nabídku?';
        var btn = function (v, label, on) {
            return '<button type="button" class="km-vote-btn" data-vote="' + v + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + label + '</button>';
        };
        box.innerHTML = '<p class="km-vote-q" id="kmvq-' + id + '">' + q + '</p>' +
            '<div class="km-vote-btns" role="group" aria-labelledby="kmvq-' + id + '">' +
            (hasCode ? btn('worked', 'Fungoval', st.result === 'worked') + btn('failed', 'Nefungoval', st.result === 'failed') : '') +
            btn('used', 'Použil jsem', !!st.used) + '</div>' +
            '<p class="km-vote-msg" role="status" aria-live="polite"></p>';
        return box;
    }
    function injectVoteBox() {
        var modal = document.getElementById('showCode');
        var content = modal && modal.querySelector('.coupon_modal_content');
        if (!content || content.querySelector('.km-vote-box') || !content.textContent.trim()) { return; }
        var id = modalCouponId();
        if (!id) { return; }
        var hasCode = (lastCtx && lastCtx.has_code === 'yes') || !!content.querySelector('input');
        var works = content.querySelector('.coupon-works');   // původní „Fungovalo to?“ z pluginu (skrytý CSS) — naše tlačítka jdou na jeho místo
        if (works && works.parentNode) { works.parentNode.insertBefore(voteBox(id, hasCode), works); }
        else { content.appendChild(voteBox(id, hasCode)); }
    }
    function renderVoteLine(id, c) {
        var el = document.querySelector('.km-votes[data-km-votes="' + id + '"]');
        if (!el) { return; }
        var bits = [], res = c.w + c.f;
        if (c.u >= 3) { bits.push('<span class="km-vote-used">Použito ' + c.u + '×</span>'); }
        if (res >= 3) { bits.push('<span class="km-vote-ok">Fungovalo ' + Math.round(100 * c.w / res) + ' %</span>'); }
        if (c.flagged) { bits.push('<span class="km-vote-warn">Někteří uživatelé hlásí, že nefunguje</span>'); }
        el.innerHTML = bits.join('<span class="km-vote-sep" aria-hidden="true"> · </span>');
    }
    document.addEventListener('click', function (ev) {
        var b = ev.target.closest && ev.target.closest('.km-vote-btn');
        if (!b || b.disabled) { return; }
        var box = b.closest('.km-vote-box');
        var id = box && box.getAttribute('data-km-vote-box');
        if (!id) { return; }
        var msg = box.querySelector('.km-vote-msg');
        var btns = box.querySelectorAll('.km-vote-btn');
        if (!cfg.vote) {
            // Static site (no REST endpoint): the vote is kept in localStorage and sent to GA4 only, no POST.
            var vote = b.getAttribute('data-vote');
            var st = loadVotes()[id] || {};
            var mine0 = { result: vote === 'used' ? (st.result || '') : vote, used: vote === 'used' ? true : !!st.used };
            for (var s = 0; s < btns.length; s++) {
                var sv = btns[s].getAttribute('data-vote');
                btns[s].setAttribute('aria-pressed', (sv === 'used' ? mine0.used : mine0.result === sv) ? 'true' : 'false');
            }
            saveVote(id, mine0);
            msg.textContent = vote === 'failed' ? 'Děkujeme, zkontrolujeme to.' : 'Děkujeme za hlas.';
            gaEvent('coupon_vote', { coupon_id: String(id), vote: vote });
            return;
        }
        for (var i = 0; i < btns.length; i++) { btns[i].disabled = true; }
        msg.textContent = 'Odesílám…';
        fetch(cfg.vote, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ coupon_id: Number(id), vote: b.getAttribute('data-vote') })
        }).then(function (r) { return r.json().catch(function () { return { ok: false }; }); }).then(function (d) {
            for (var j = 0; j < btns.length; j++) { btns[j].disabled = false; }
            if (!d || !d.ok) { msg.textContent = 'Hlas se nepodařilo odeslat, zkuste to později.'; return; }
            var mine = d.mine || {};
            for (var k = 0; k < btns.length; k++) {
                var v = btns[k].getAttribute('data-vote');
                btns[k].setAttribute('aria-pressed', (v === 'used' ? mine.used : mine.result === v) ? 'true' : 'false');
            }
            saveVote(id, { result: mine.result || '', used: !!mine.used });
            msg.textContent = b.getAttribute('data-vote') === 'failed' ? 'Děkujeme, zkontrolujeme to.' : 'Děkujeme za hlas.';
            gaEvent('coupon_vote', { coupon_id: String(id), vote: b.getAttribute('data-vote') });
            if (d.counts) { renderVoteLine(id, d.counts); }
        }).catch(function () {
            for (var j = 0; j < btns.length; j++) { btns[j].disabled = false; }
            msg.textContent = 'Hlas se nepodařilo odeslat, zkuste to později.';
        });
    });
    function initVotes() {
        var modal = document.getElementById('showCode');
        if (!modal || !window.MutationObserver) { return; }
        new MutationObserver(injectVoteBox).observe(modal, { childList: true, subtree: true });
    }

    // verejny hook: prepocet expiraci i pro pozdeji vlozeny obsah
    window.KM_UX_refreshExpire = initExpire;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            initAutocomplete();
            initExpire();
            initCopy();
            initLightbox();
            initModalCopy();
            initHeader();
            initVotes();
        });
    } else {
        initAutocomplete();
        initExpire();
        initCopy();
        initLightbox();
        initModalCopy();
        initHeader();
        initVotes();
    }
})();
