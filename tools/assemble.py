#!/usr/bin/env python3
"""Final assembly of the Pages output: merge the static /akce/ section and run the deploy guards.

    python3 tools/assemble.py --dist dist --akce <dir containing akce/>

/akce/ is built by HuyKenny/kuponmat-akce (release asset `site/akce.tar.gz`); it is copied in as-is, minus the Apache
.htaccess (its "dropped page -> parent" rule is ported into km-out.js on the 404 page, and - for the /akce/ URLs Google
knows (data/legacy-urls.json) - into real 301s appended to _redirects here, because bots only see the 404 status).
Guards (exit 1 = do not deploy): Pages file limit, _redirects limits, key pages present, /akce/ present.
"""
import argparse
import json
import shutil
import sys
from pathlib import Path

MAX_FILES = 19000          # Pages Free: 20,000 files per deployment
MAX_STATIC, MAX_DYNAMIC = 2000, 100
MUST = ['index.html', 'shop/alza-cz/index.html', 'slevove-kupony/index.html', 'obchody/index.html', 'letaky/index.html',
        'kupony/elektronika-a-spotrebice/index.html', '404.html', 'robots.txt', 'sitemap_index.xml', '_redirects', '_headers',
        'km-data/stores.json', 'akce/index.html', 'akce/sitemap.xml']


AKCE_MAX = 150   # budget for the /akce/ "dropped page -> parent" 301s (static _redirects limit 2,000)


def akce_parent(dist, path):
    """Nearest live parent of a dropped /akce/ page: /akce/vino/billa/ -> /akce/vino/, /akce/cokolada-dr-oetker/ ->
    /akce/cokolada/ (brand variant), /akce/kategorie/pivo-a-vino/penny/ -> /akce/kategorie/pivo-a-vino/, else /akce/."""
    live = lambda p: (dist / p.strip('/') / 'index.html').is_file()
    parts = [x for x in path.strip('/').split('/')][1:]   # without 'akce'
    while parts:
        parts = parts[:-1]
        if parts and live('/akce/' + '/'.join(parts) + '/'):
            return '/akce/' + '/'.join(parts) + '/'
        if len(parts) == 1 and parts[0] != 'kategorie':
            break
    first = path.strip('/').split('/')[1] if path.count('/') > 2 else ''
    words = first.split('-')
    for n in range(len(words) - 1, 0, -1):   # brand variant: drop words from the end
        cand = '/akce/' + '-'.join(words[:n]) + '/'
        if live(cand):
            return cand
    return '/akce/'


def add_akce_parent_redirects(dist):
    """301 for /akce/ pages Google knows that are gone from today's /akce/ build. Recomputed every build: when a page
    comes back, its redirect disappears (Pages applies _redirects BEFORE static files, so never redirect a live page)."""
    f = Path(__file__).resolve().parents[1] / 'data' / 'legacy-urls.json'
    red = dist / '_redirects'
    if not f.is_file() or not red.is_file():
        return
    lines = [l for l in red.read_text().splitlines() if l.strip() and not l.startswith('#')]
    have = {l.split()[0] for l in lines}
    room = min(AKCE_MAX, MAX_STATIC - 10 - sum(1 for l in lines if '*' not in l.split()[0] and ':' not in l.split()[0]))
    rows = sorted((r for r in json.loads(f.read_text()) if r[0].startswith('/akce/') and r[0].endswith('/') and r[2] == 200),
                  key=lambda r: -r[1])
    out = []
    for p, *_ in rows:
        if p in have or (dist / p.strip('/') / 'index.html').is_file():
            continue
        out.append(f'{p} {akce_parent(dist, p)} 301')
        if len(out) >= room:
            break
    if out:
        with red.open('a') as fh:
            fh.write('# /akce/ pages that dropped out of today\'s build -> nearest live parent (tools/assemble.py)\n' + '\n'.join(out) + '\n')
    print(f'akce: {len(out)} dropped-page redirects')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dist', default='dist')
    ap.add_argument('--akce', default='', help='directory that contains akce/ (skip merge when empty)')
    a = ap.parse_args()
    dist = Path(a.dist)
    if a.akce:
        src = Path(a.akce) / 'akce'
        if not (src / 'index.html').is_file():
            sys.exit(f'akce: {src}/index.html missing - refusing to deploy without /akce/')
        dst = dist / 'akce'
        if dst.exists():
            shutil.rmtree(dst)
        shutil.copytree(src, dst, ignore=shutil.ignore_patterns('.htaccess', '.*'))
        add_akce_parent_redirects(dist)
    errs = []
    files = [p for p in dist.rglob('*') if p.is_file()]
    n_html = sum(1 for p in files if p.name == 'index.html')
    if len(files) > MAX_FILES:
        errs.append(f'{len(files)} files > {MAX_FILES}')
    big = [str(p) for p in files if p.stat().st_size > 25 * 1024 * 1024]
    if big:
        errs.append(f'files over 25 MiB: {big[:5]}')
    rules = [l for l in (dist / '_redirects').read_text().splitlines() if l.strip() and not l.startswith('#')] if (dist / '_redirects').exists() else []
    dyn = sum(1 for l in rules if '*' in l.split()[0] or ':' in l.split()[0])
    if len(rules) - dyn > MAX_STATIC or dyn > MAX_DYNAMIC:
        errs.append(f'_redirects: {len(rules) - dyn} static / {dyn} dynamic')
    for m in MUST:
        if not (dist / m).is_file():
            errs.append(f'missing {m}')
    n_shop = sum(1 for _ in (dist / 'shop').glob('*/index.html')) if (dist / 'shop').exists() else 0
    if n_shop < 1500:
        errs.append(f'only {n_shop} store pages')
    print(f'files {len(files)}, html {n_html}, store pages {n_shop}, redirects {len(rules) - dyn}+{dyn}')
    if errs:
        print('GUARD FAILED:\n  ' + '\n  '.join(errs))
        sys.exit(1)
    print('guards ok')


if __name__ == '__main__':
    main()
