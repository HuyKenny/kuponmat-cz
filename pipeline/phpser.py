"""Minimal PHP unserialize (maybe_unserialize semantics) for WP meta/option values."""
import re

_SER = re.compile(r'^(a:\d+:\{|s:\d+:"|i:-?\d+;|b:[01];|d:[-0-9.eE]+;|N;|O:\d+:")', re.S)


def is_serialized(v):
    return isinstance(v, str) and bool(_SER.match(v.strip())) and v.strip()[-1] in ';}'


def unserialize(s):
    b = s.encode('utf-8')
    val, pos = _parse(b, 0)
    return val


def _parse(b, i):
    t = chr(b[i])
    if t == 'N':
        return None, i + 2
    if t in 'ibd':
        j = b.index(b';', i)
        raw = b[i + 2:j].decode()
        if t == 'i':
            return int(raw), j + 1
        if t == 'b':
            return raw == '1', j + 1
        return float(raw), j + 1
    if t == 's':
        j = b.index(b':', i + 2)
        n = int(b[i + 2:j])
        start = j + 2
        return b[start:start + n].decode('utf-8', 'replace'), start + n + 2
    if t in 'aO':
        if t == 'O':
            j = b.index(b':', i + 2); n = int(b[i + 2:j]); i = j + 2 + n + 2 - 1  # skip class name, land on ':'
            i = i - 1
            j = b.index(b':', i + 2)
        else:
            j = b.index(b':', i + 2)
        cnt = int(b[(i + 2):j])
        k = j + 2
        out = {}
        for _ in range(cnt):
            key, k = _parse(b, k)
            val, k = _parse(b, k)
            out[key] = val
        k += 1  # '}'
        if t == 'a' and all(isinstance(x, int) for x in out) and list(out) == list(range(len(out))):
            return list(out.values()), k
        return {str(x): y for x, y in out.items()}, k
    raise ValueError(f'bad serialized type {t!r} at {i}')


def maybe_unserialize(v):
    if is_serialized(v):
        try:
            return unserialize(v.strip())
        except Exception:
            return v
    return v
