#!/usr/bin/env python3
"""Check dist/_redirects against the live redirects of kuponmat.cz.

    python3 tools/check-redirects.py [--dist dist] [--show 30] [--json out.json]

Reference = live first hops (not followed) from the snapshot:
  snapshot/redirects.jsonl  (4,745 legacy URLs: GSC 16 months, CF 404 log, 22. 12. inventory)
  snapshot/meta.jsonl       (301/302 entries)
Live chains are followed through the reference itself; our side emulates Cloudflare Pages: first matching rule in
file order (static exact, then placeholders/splats), chain followed through our own rules.

Reports:
  OK        same final target (trailing slash and https://kuponmat.cz prefix normalised)
  DIFF      we redirect somewhere else
  MISS      live redirects, we do not → split into  page (dist has a file: page served),
            js (404 page + km-out.js resolver, bots see 404), none (plain 404)
  SHADOW    our rule's source path exists in dist (Pages applies _redirects BEFORE assets → page unreachable)
  LIVE200   live answered 200 for a path we redirect (only reported when the path has no dist file)
Exit code 1 when DIFF or SHADOW > 0.
"""
import argparse, json, re, sys
from pathlib import Path
from urllib.parse import unquote

SNAP = Path(__file__).resolve().parents[3] / 'tmp/km-cz-migrace/snapshot'
SITE = 'https://kuponmat.cz'
JS_PREFIX = re.compile(r'^/(shop|kupony|kupon|coupon|coupon-store|coupon-category|letak|produkt|zbozi-vyprodej|pece-o-plet|leto|poznavaci-zajezdy|kempy|dovolena)(/|$)')


def norm(u):
    if u is None:
        return None
    u = u.strip()
    if u.startswith(SITE):
        u = u[len(SITE):] or '/'
    if not u.startswith('http'):
        u = u.split('#')[0]
        if '?' not in u and not u.endswith('/'):
            u += '/'
    return u


def parse_redirects(f):
    static, dynamic = {}, []
    for line in f.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        parts = line.split()
        if len(parts) < 2:
            continue
        src, dst = parts[0], parts[1]
        code = int(parts[2]) if len(parts) > 2 else 302
        if '*' in src or re.search(r':[A-Za-z]\w*', src):
            names = []
            rx = ''
            for tok in re.split(r'(\*|:[A-Za-z]\w*)', src):
                if tok == '*':
                    rx += '(?P<splat>.*)'; names.append('splat')
                elif tok.startswith(':') and len(tok) > 1:
                    rx += f'(?P<{tok[1:]}>[^/]+)'; names.append(tok[1:])
                else:
                    rx += re.escape(tok)
            dynamic.append((re.compile('^' + rx + '$'), dst, code, src))
        elif src not in static:
            static[src] = (dst, code)
    return static, dynamic


def apply(path, static, dynamic):
    if path in static:
        return static[path]
    for rx, dst, code, _ in dynamic:
        m = rx.match(path)
        if m:
            out = dst
            for k, v in m.groupdict().items():
                out = out.replace(':' + k, v)
            return out, code
    return None


def follow(path, static, dynamic, hops=6):
    cur, first = path, None
    for _ in range(hops):
        r = apply(cur, static, dynamic)
        if not r:
            break
        first = first or r
        nxt = r[0]
        if nxt.startswith(SITE):
            nxt = nxt[len(SITE):] or '/'
        if nxt.startswith('http') or nxt == cur:
            cur = nxt
            break
        cur = nxt
    return (cur if first else None), first


def dist_has(dist, path):
    p = unquote(path.split('?')[0])
    f = dist / p.lstrip('/')
    if p.endswith('/'):
        f = f / 'index.html'
    return f.exists()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dist', default='dist')
    ap.add_argument('--snapshot', default=str(SNAP))
    ap.add_argument('--show', type=int, default=25)
    ap.add_argument('--json')
    a = ap.parse_args()
    dist = Path(a.dist)
    static, dynamic = parse_redirects(dist / '_redirects')
    snap = Path(a.snapshot)

    # /kupon/<slug>/ → store, exactly what live does for every live coupon (built by src/seo/kmdata.ts)
    kmap = {}
    for f in sorted((dist / 'km-data' / 'k').glob('*.json')):
        kmap.update(json.loads(f.read_text()))

    live = {}
    for name in ('meta.jsonl', 'redirects.jsonl'):
        f = snap / name
        if not f.exists():
            continue
        for l in f.open():
            r = json.loads(l)
            p = r.get('path')
            if p:
                live[p] = (int(r.get('status') or 0), r.get('location'))

    def live_final(p):
        cur, seen = p, set()
        for _ in range(8):
            st, loc = live.get(cur, (0, None))
            if not (300 <= st < 400 and loc) or cur in seen:
                break
            seen.add(cur)
            nxt = loc[len(SITE):] if loc.startswith(SITE) else loc
            cur = nxt or '/'
        if cur == p:
            return None
        mk = re.match(r'^/kupon/([^/]+)/$', cur)
        if mk and cur not in live and mk.group(1) in kmap:
            return '/shop/' + kmap[mk.group(1)] + '/'
        # continue through OUR rules when live stops at a URL the snapshot did not record
        if not cur.startswith('http') and cur not in live:
            ours, _ = follow(cur, static, dynamic)
            if ours:
                return ours
        return cur

    res = {'OK': [], 'DIFF': [], 'MISS-page': [], 'MISS-js': [], 'MISS-none': [], 'SHADOW': [], 'LIVE200': []}
    for p, (st, loc) in sorted(live.items()):
        ours, first = follow(p, static, dynamic)
        if 300 <= st < 400:
            lf = live_final(p)
            if ours is None:
                kind = 'page' if dist_has(dist, p) else ('js' if JS_PREFIX.match(p) or re.match(r'^/\?(c|s|d|cs)out=|^/\?store=', p) else 'none')
                res['MISS-' + kind].append({'path': p, 'live': lf})
            elif norm(ours) == norm(lf):
                res['OK'].append(p)
            else:
                res['DIFF'].append({'path': p, 'ours': ours, 'live': lf, 'live_first': loc})
        elif st == 200 and ours is not None and not dist_has(dist, p):
            res['LIVE200'].append({'path': p, 'ours': ours})
    for src in static:
        if dist_has(dist, src) and not src.endswith(('.xml', '.ico')):
            res['SHADOW'].append(src)

    n_live = sum(1 for v in live.values() if 300 <= v[0] < 400)
    print(f'_redirects: {len(static)} static, {len(dynamic)} dynamic rules')
    print(f'live redirects in reference: {n_live}')
    for k, v in res.items():
        print(f'  {k:10s} {len(v)}')
    for k in ('DIFF', 'MISS-none', 'MISS-js', 'MISS-page', 'SHADOW', 'LIVE200'):
        if res[k]:
            print(f'\n== {k} (first {a.show})')
            for r in res[k][:a.show]:
                print('  ', r)
    if a.json:
        Path(a.json).write_text(json.dumps(res, ensure_ascii=False, indent=1))
    sys.exit(1 if res['DIFF'] or res['SHADOW'] else 0)


if __name__ == '__main__':
    main()
