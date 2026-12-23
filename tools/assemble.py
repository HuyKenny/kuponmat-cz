#!/usr/bin/env python3
"""Final assembly of the Pages output: merge the static /akce/ section and run the deploy guards.

    python3 tools/assemble.py --dist dist --akce <dir containing akce/>

/akce/ is built by HuyKenny/kuponmat-akce (release asset `site/akce.tar.gz`); it is copied in as-is, minus the Apache
.htaccess (its "dropped page -> parent" rule is ported into km-out.js on the 404 page).
Guards (exit 1 = do not deploy): Pages file limit, _redirects limits, key pages present, /akce/ present.
"""
import argparse
import shutil
import sys
from pathlib import Path

MAX_FILES = 19000          # Pages Free: 20,000 files per deployment
MAX_STATIC, MAX_DYNAMIC = 2000, 100
MUST = ['index.html', 'shop/alza-cz/index.html', 'slevove-kupony/index.html', 'obchody/index.html', 'letaky/index.html',
        'kupony/elektronika-a-spotrebice/index.html', '404.html', 'robots.txt', 'sitemap_index.xml', '_redirects', '_headers',
        'km-data/stores.json', 'akce/index.html', 'akce/sitemap.xml']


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
