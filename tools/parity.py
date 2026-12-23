#!/usr/bin/env python3
"""Parity check: dist/ (Astro build) vs. snapshot of the live WordPress site.

    python3 tools/parity.py [--snapshot DIR] [--dist dist] [--prefix /shop/] [--show N] [--diff PATH]

Per page compares SEO head (title, description, robots, canonical, prev/next, hreflang, og:*, JSON-LD @types)
and the visible main content (text + link targets + element/class skeleton, normalised). Writes
tools/parity-report.json and prints a summary per section. --diff PATH prints a unified diff of one page.
Known volatile bits are normalised: media host, ?ver=, WP Rocket lazyload attributes, nonces, CF scripts.
"""
import argparse, collections, difflib, gzip, html, json, re, sys
from pathlib import Path

SNAP = Path(__file__).resolve().parents[3] / 'tmp/km-cz-migrace/snapshot'


def load_snapshot(d):
    out = {}
    for l in open(d / 'meta.jsonl'):
        r = json.loads(l)
        out[r['path']] = r
    return out


def dist_file(dist, path):
    from urllib.parse import unquote
    p = dist / unquote(path).lstrip('/')
    if path.endswith('/'):
        p = p / 'index.html'
    return p if p.exists() else None


def head_meta(h):
    head = h.split('</head>', 1)[0]
    def one(rx):
        m = re.search(rx, head, re.I | re.S)
        return html.unescape(m.group(1)).strip() if m else None
    ld = []
    for blk in re.findall(r'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>', h, re.S):
        try:
            j = json.loads(blk)
            g = j.get('@graph', [j]) if isinstance(j, dict) else j
            ld.append('+'.join(sorted(str(x.get('@type')) for x in g if isinstance(x, dict))))
        except Exception:
            ld.append('UNPARSED')
    return {
        'title': one(r'<title[^>]*>(.*?)</title>'),
        'description': one(r'<meta\s+name="description"\s+content="([^"]*)"'),
        'robots': one(r'<meta\s+name="robots"\s+content="([^"]*)"'),
        'canonical': one(r'<link\s+rel="canonical"\s+href="([^"]*)"'),
        'prev': one(r'<link\s+rel="prev"\s+href="([^"]*)"'),
        'next': one(r'<link\s+rel="next"\s+href="([^"]*)"'),
        'og:image': one(r'<meta\s+property="og:image"\s+content="([^"]*)"'),
        'og:type': one(r'<meta\s+property="og:type"\s+content="([^"]*)"'),
        'hreflang': sorted(re.findall(r'<link\s+rel="alternate"\s+hreflang="([^"]+)"\s+href="([^"]+)"', head)),
        'ld': sorted(ld),
        'h1': [re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', '', x))).strip() for x in re.findall(r'<h1[^>]*>(.*?)</h1>', h, re.I | re.S)],
    }


def norm_url(u):
    u = html.unescape(u or '')
    u = u.replace('https://media.kuponmat.cz/', 'https://kuponmat.cz/')
    u = re.sub(r'[?&]ver=[^&"\']*', '', u)
    u = re.sub(r'/wp-content/cache/min/1/', '/', u)
    return u


def body_of(h):
    b = h.split('<body', 1)[-1]
    b = b.split('>', 1)[-1]
    # Cloudflare email obfuscation (live) == plain mailto (new; CF re-applies it after cutover)
    b = re.sub(r'<a href="/cdn-cgi/l/email-protection#[0-9a-f]+">.*?</a>', '<a href="mailto:EMAIL">EMAIL</a>', b, flags=re.S)
    b = re.sub(r'<a href="mailto:[^"]+">[^<]*</a>', '<a href="mailto:EMAIL">EMAIL</a>', b)
    b = re.sub(r'<a href="/cdn-cgi/l/email-protection"[^>]*>.*?</a>', '<a href="mailto:EMAIL">EMAIL</a>', b, flags=re.S)
    b = re.sub(r'<span class="__cf_email__"[^>]*>.*?</span>', 'EMAIL', b, flags=re.S)
    b = re.sub(r'<a href="mailto:[^"]+"[^>]*>([^<]*)</a>', '<a href="mailto:EMAIL">EMAIL</a>', b)
    # WP Rocket iframe lazyload (live) == native lazy iframe (new)
    b = re.sub(r'<iframe([^>]*?) src="about:blank"([^>]*?) data-lazy-src="([^"]*)"', r'<iframe\1 src="\3"\2', b)
    b = b.split('<footer class="km-footer"', 1)[0]  # header + main (footer compared separately)
    b = re.sub(r'<script\b.*?</script>', '', b, flags=re.S)
    b = re.sub(r'<noscript>.*?</noscript>', '', b, flags=re.S)
    b = re.sub(r'<!--.*?-->', '', b, flags=re.S)
    return b


def text_lines(b):
    """Normalised content stream: visible text + link targets + img src, one token per line."""
    out = []
    for m in re.finditer(r'<(a|img|h[1-6]|section|li|p|div|span|button|input|form)\b([^>]*)>|([^<]+)', b):
        if m.group(3):
            t = re.sub(r'\s+', ' ', html.unescape(m.group(3))).strip()
            if t:
                out.append('T ' + t)
            continue
        tag, attrs = m.group(1), m.group(2)
        if tag == 'a':
            hm = re.search(r'href="([^"]*)"', attrs)
            if hm:
                out.append('A ' + norm_url(hm.group(1)))
        elif tag == 'img':
            sm = re.search(r'data-lazy-src="([^"]*)"', attrs) or re.search(r'\bsrc="([^"]*)"', attrs)
            if sm and not sm.group(1).startswith('data:'):
                out.append('I ' + norm_url(sm.group(1)))
        elif tag in ('section', 'h1', 'h2', 'h3'):
            cm = re.search(r'class="([^"]*)"', attrs)
            out.append(f'<{tag} ' + (cm.group(1) if cm else ''))
    return out


def compare(snap_html, new_html):
    a, b = head_meta(snap_html), head_meta(new_html)
    head_diff = {k: (a[k], b[k]) for k in a if norm_url(json.dumps(a[k], ensure_ascii=False)) != norm_url(json.dumps(b[k], ensure_ascii=False))}
    la, lb = text_lines(body_of(snap_html)), text_lines(body_of(new_html))
    sm = difflib.SequenceMatcher(None, la, lb, autojunk=False)
    return head_diff, sm.ratio(), la, lb


def section(path):
    m = re.match(r'^/([^/]+)/', path)
    if not m:
        return 'home'
    s = m.group(1)
    if '/page/' in path:
        s += '/page'
    return s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--snapshot', default=str(SNAP)); ap.add_argument('--dist', default='dist')
    ap.add_argument('--prefix', default=''); ap.add_argument('--show', type=int, default=8)
    ap.add_argument('--diff'); ap.add_argument('--min', type=float, default=0.97)
    a = ap.parse_args()
    snap, dist = Path(a.snapshot), Path(a.dist)
    S = load_snapshot(snap)
    if a.diff:
        r = S[a.diff]
        sh = gzip.open(snap / 'html' / f"{r['html']}.html.gz").read().decode()
        f = dist_file(dist, a.diff)
        nh = f.read_text() if f else ''
        hd, ratio, la, lb = compare(sh, nh)
        print('ratio', round(ratio, 4))
        for k, (x, y) in hd.items():
            print(f'HEAD {k}:\n  live: {x}\n  new : {y}')
        for l in difflib.unified_diff(la, lb, 'live', 'new', n=1, lineterm=''):
            print(l)
        return
    rep = {}
    secs = collections.defaultdict(lambda: collections.Counter())
    for path, r in sorted(S.items()):
        if not path.startswith(a.prefix) or path.startswith('/akce/'):
            continue
        sec = section(path)
        if r.get('status') != 200 or not r.get('html'):
            continue
        f = dist_file(dist, path)
        if not f:
            secs[sec]['missing'] += 1; rep[path] = {'missing': True}; continue
        sh = gzip.open(snap / 'html' / f"{r['html']}.html.gz").read().decode()
        hd, ratio, _, _ = compare(sh, f.read_text())
        rep[path] = {'head': hd, 'ratio': round(ratio, 4)}
        secs[sec]['pages'] += 1
        secs[sec]['head_ok'] += 0 if hd else 1
        secs[sec]['body_ok'] += 1 if ratio >= a.min else 0
    Path('tools/parity-report.json').write_text(json.dumps(rep, ensure_ascii=False, indent=1))
    print(f"{'section':28} pages missing head_ok body_ok(>={a.min})")
    for s, c in sorted(secs.items(), key=lambda x: -sum(x[1].values())):
        print(f"{s:28} {c['pages']:5} {c['missing']:7} {c['head_ok']:7} {c['body_ok']:7}")
    worst = sorted(((p, v) for p, v in rep.items() if not v.get('missing')), key=lambda x: x[1]['ratio'])[:a.show]
    for p, v in worst:
        print(f"  {v['ratio']:.3f} {p}  head-diff: {list(v['head'])}")
    heads = collections.Counter(k for v in rep.values() for k in v.get('head', {}))
    print('head field mismatches:', dict(heads))


if __name__ == '__main__':
    main()
