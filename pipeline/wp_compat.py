"""Ports of the WordPress core and kuponmat theme helpers the coupon import depends on.

Each function keeps the PHP name and follows the PHP code line by line, so the port can be diffed:
  - wp-includes/formatting.php (WP 6.9): remove_accents, utf8_uri_encode, sanitize_title(_with_dashes),
    _sanitize_text_fields, wp_kses_normalize_entities (simplified), _wp_specialchars (ENT_NOQUOTES)
  - wp-includes/post.php: wp_unique_post_slug, _truncate_post_slug
  - wp-includes/taxonomy.php: wp_unique_term_slug
  - couponis-child/includes/textfix.php: km_fix_mojibake
  - couponis-child/functions.php: kuponmat_store_name_key, kuponmat_expiry_parse_date
Stdlib only.
"""
import functools
import html.entities
import re
import unicodedata
from datetime import datetime
from zoneinfo import ZoneInfo

PRAGUE = ZoneInfo("Europe/Prague")

# remove_accents() $chars (WP 6.9, locale cs_CZ = no locale-specific additions). Generated from formatting.php.
_ACCENTS = {
    'ª': 'a', 'º': 'o', 'À': 'A', 'Á': 'A', 'Â': 'A', 'Ã': 'A', 'Ä': 'A', 'Å': 'A',
    'Æ': 'AE', 'Ç': 'C', 'È': 'E', 'É': 'E', 'Ê': 'E', 'Ë': 'E', 'Ì': 'I', 'Í': 'I',
    'Î': 'I', 'Ï': 'I', 'Ð': 'D', 'Ñ': 'N', 'Ò': 'O', 'Ó': 'O', 'Ô': 'O', 'Õ': 'O',
    'Ö': 'O', 'Ù': 'U', 'Ú': 'U', 'Û': 'U', 'Ü': 'U', 'Ý': 'Y', 'Þ': 'TH', 'ß': 's',
    'à': 'a', 'á': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a', 'å': 'a', 'æ': 'ae', 'ç': 'c',
    'è': 'e', 'é': 'e', 'ê': 'e', 'ë': 'e', 'ì': 'i', 'í': 'i', 'î': 'i', 'ï': 'i',
    'ð': 'd', 'ñ': 'n', 'ò': 'o', 'ó': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o', 'ø': 'o',
    'ù': 'u', 'ú': 'u', 'û': 'u', 'ü': 'u', 'ý': 'y', 'þ': 'th', 'ÿ': 'y', 'Ø': 'O',
    'Ā': 'A', 'ā': 'a', 'Ă': 'A', 'ă': 'a', 'Ą': 'A', 'ą': 'a', 'Ć': 'C', 'ć': 'c',
    'Ĉ': 'C', 'ĉ': 'c', 'Ċ': 'C', 'ċ': 'c', 'Č': 'C', 'č': 'c', 'Ď': 'D', 'ď': 'd',
    'Đ': 'D', 'đ': 'd', 'Ē': 'E', 'ē': 'e', 'Ĕ': 'E', 'ĕ': 'e', 'Ė': 'E', 'ė': 'e',
    'Ę': 'E', 'ę': 'e', 'Ě': 'E', 'ě': 'e', 'Ĝ': 'G', 'ĝ': 'g', 'Ğ': 'G', 'ğ': 'g',
    'Ġ': 'G', 'ġ': 'g', 'Ģ': 'G', 'ģ': 'g', 'Ĥ': 'H', 'ĥ': 'h', 'Ħ': 'H', 'ħ': 'h',
    'Ĩ': 'I', 'ĩ': 'i', 'Ī': 'I', 'ī': 'i', 'Ĭ': 'I', 'ĭ': 'i', 'Į': 'I', 'į': 'i',
    'İ': 'I', 'ı': 'i', 'Ĳ': 'IJ', 'ĳ': 'ij', 'Ĵ': 'J', 'ĵ': 'j', 'Ķ': 'K', 'ķ': 'k',
    'ĸ': 'k', 'Ĺ': 'L', 'ĺ': 'l', 'Ļ': 'L', 'ļ': 'l', 'Ľ': 'L', 'ľ': 'l', 'Ŀ': 'L',
    'ŀ': 'l', 'Ł': 'L', 'ł': 'l', 'Ń': 'N', 'ń': 'n', 'Ņ': 'N', 'ņ': 'n', 'Ň': 'N',
    'ň': 'n', 'ŉ': 'n', 'Ŋ': 'N', 'ŋ': 'n', 'Ō': 'O', 'ō': 'o', 'Ŏ': 'O', 'ŏ': 'o',
    'Ő': 'O', 'ő': 'o', 'Œ': 'OE', 'œ': 'oe', 'Ŕ': 'R', 'ŕ': 'r', 'Ŗ': 'R', 'ŗ': 'r',
    'Ř': 'R', 'ř': 'r', 'Ś': 'S', 'ś': 's', 'Ŝ': 'S', 'ŝ': 's', 'Ş': 'S', 'ş': 's',
    'Š': 'S', 'š': 's', 'Ţ': 'T', 'ţ': 't', 'Ť': 'T', 'ť': 't', 'Ŧ': 'T', 'ŧ': 't',
    'Ũ': 'U', 'ũ': 'u', 'Ū': 'U', 'ū': 'u', 'Ŭ': 'U', 'ŭ': 'u', 'Ů': 'U', 'ů': 'u',
    'Ű': 'U', 'ű': 'u', 'Ų': 'U', 'ų': 'u', 'Ŵ': 'W', 'ŵ': 'w', 'Ŷ': 'Y', 'ŷ': 'y',
    'Ÿ': 'Y', 'Ź': 'Z', 'ź': 'z', 'Ż': 'Z', 'ż': 'z', 'Ž': 'Z', 'ž': 'z', 'ſ': 's',
    'Ə': 'E', 'ǝ': 'e', 'Ș': 'S', 'ș': 's', 'Ț': 'T', 'ț': 't', '€': 'E', '£': '',
    'Ơ': 'O', 'ơ': 'o', 'Ư': 'U', 'ư': 'u', 'Ầ': 'A', 'ầ': 'a', 'Ằ': 'A', 'ằ': 'a',
    'Ề': 'E', 'ề': 'e', 'Ồ': 'O', 'ồ': 'o', 'Ờ': 'O', 'ờ': 'o', 'Ừ': 'U', 'ừ': 'u',
    'Ỳ': 'Y', 'ỳ': 'y', 'Ả': 'A', 'ả': 'a', 'Ẩ': 'A', 'ẩ': 'a', 'Ẳ': 'A', 'ẳ': 'a',
    'Ẻ': 'E', 'ẻ': 'e', 'Ể': 'E', 'ể': 'e', 'Ỉ': 'I', 'ỉ': 'i', 'Ỏ': 'O', 'ỏ': 'o',
    'Ổ': 'O', 'ổ': 'o', 'Ở': 'O', 'ở': 'o', 'Ủ': 'U', 'ủ': 'u', 'Ử': 'U', 'ử': 'u',
    'Ỷ': 'Y', 'ỷ': 'y', 'Ẫ': 'A', 'ẫ': 'a', 'Ẵ': 'A', 'ẵ': 'a', 'Ẽ': 'E', 'ẽ': 'e',
    'Ễ': 'E', 'ễ': 'e', 'Ỗ': 'O', 'ỗ': 'o', 'Ỡ': 'O', 'ỡ': 'o', 'Ữ': 'U', 'ữ': 'u',
    'Ỹ': 'Y', 'ỹ': 'y', 'Ấ': 'A', 'ấ': 'a', 'Ắ': 'A', 'ắ': 'a', 'Ế': 'E', 'ế': 'e',
    'Ố': 'O', 'ố': 'o', 'Ớ': 'O', 'ớ': 'o', 'Ứ': 'U', 'ứ': 'u', 'Ạ': 'A', 'ạ': 'a',
    'Ậ': 'A', 'ậ': 'a', 'Ặ': 'A', 'ặ': 'a', 'Ẹ': 'E', 'ẹ': 'e', 'Ệ': 'E', 'ệ': 'e',
    'Ị': 'I', 'ị': 'i', 'Ọ': 'O', 'ọ': 'o', 'Ộ': 'O', 'ộ': 'o', 'Ợ': 'O', 'ợ': 'o',
    'Ụ': 'U', 'ụ': 'u', 'Ự': 'U', 'ự': 'u', 'Ỵ': 'Y', 'ỵ': 'y', 'ɑ': 'a', 'Ǖ': 'U',
    'ǖ': 'u', 'Ǘ': 'U', 'ǘ': 'u', 'Ǎ': 'A', 'ǎ': 'a', 'Ǐ': 'I', 'ǐ': 'i', 'Ǒ': 'O',
    'ǒ': 'o', 'Ǔ': 'U', 'ǔ': 'u', 'Ǚ': 'U', 'ǚ': 'u', 'Ǜ': 'U', 'ǜ': 'u',
}


def remove_accents(text):
    if not re.search(r"[^\x00-\x7f]", text):
        return text
    # normalizer_normalize() to NFC (intl is available on the host)
    text = unicodedata.normalize("NFC", text)
    return "".join(_ACCENTS.get(c, c) for c in text)


def utf8_uri_encode(utf8_string, length=0):
    out = []
    values = []
    num_octets = 1
    unicode_length = 0
    for value in utf8_string.encode("utf-8"):
        if value < 128:
            if length and unicode_length + 1 > length:
                break
            out.append(chr(value))
            unicode_length += 1
        else:
            if not values:
                num_octets = 2 if value < 224 else (3 if value < 240 else 4)
            values.append(value)
            if length and unicode_length + num_octets * 3 > length:
                break
            if len(values) == num_octets:
                out.append("".join("%" + format(v, "x") for v in values))
                unicode_length += num_octets * 3
                values = []
                num_octets = 1
    return "".join(out)


def strip_tags(s):
    """PHP strip_tags() for the inputs we see (titles, store names): drops <tag ...> and comments."""
    s = re.sub(r"<!--.*?(-->|$)", "", s, flags=re.S)
    return re.sub(r"<(?=[A-Za-z/!?])[^>]*(>|$)", "", s)


_SAVE_DASH = ["%c2%a0", "%e2%80%91", "%e2%80%93", "%e2%80%94"]
_SAVE_DASH_ENT = ["&nbsp;", "&#8209;", "&#160;", "&ndash;", "&#8211;", "&mdash;", "&#8212;"]
_SAVE_STRIP = ["%c2%ad", "%c2%a1", "%c2%bf", "%c2%ab", "%c2%bb", "%e2%80%b9", "%e2%80%ba", "%e2%80%98", "%e2%80%99",
               "%e2%80%9c", "%e2%80%9d", "%e2%80%9a", "%e2%80%9b", "%e2%80%9e", "%e2%80%9f", "%e2%80%a2", "%c2%a9",
               "%c2%ae", "%c2%b0", "%e2%80%a6", "%e2%84%a2", "%c2%b4", "%cb%8a", "%cc%81", "%cd%81", "%cc%80",
               "%cc%84", "%cc%8c", "%e2%80%8b", "%e2%80%8c", "%e2%80%8d", "%e2%80%8e", "%e2%80%8f", "%e2%80%aa",
               "%e2%80%ab", "%e2%80%ac", "%e2%80%ad", "%e2%80%ae", "%ef%bb%bf", "%ef%bf%bc"]
_SAVE_WIDTH = ["%e2%80%80", "%e2%80%81", "%e2%80%82", "%e2%80%83", "%e2%80%84", "%e2%80%85", "%e2%80%86", "%e2%80%87",
               "%e2%80%88", "%e2%80%89", "%e2%80%8a", "%e2%80%a8", "%e2%80%a9", "%e2%80%af"]


def _str_replace(search, repl, s):
    for x in search:
        s = s.replace(x, repl)
    return s


def sanitize_title_with_dashes(title, context="display"):
    title = strip_tags(title)
    title = re.sub(r"%([a-fA-F0-9][a-fA-F0-9])", r"---\1---", title)
    title = title.replace("%", "")
    title = re.sub(r"---([a-fA-F0-9][a-fA-F0-9])---", r"%\1", title)
    title = title.lower()                      # mb_strtolower
    title = utf8_uri_encode(title, 200)
    title = title.lower()                      # strtolower
    if context == "save":
        title = _str_replace(_SAVE_DASH, "-", title)
        title = _str_replace(_SAVE_DASH_ENT, "-", title)
        title = title.replace("/", "-")
        title = _str_replace(_SAVE_STRIP, "", title)
        title = _str_replace(_SAVE_WIDTH, "-", title)
        title = title.replace("%c3%97", "x")
    title = re.sub(r"&.+?;", "", title)
    title = title.replace(".", "-")
    title = re.sub(r"[^%a-z0-9 _-]", "", title)
    title = re.sub(r"[ \t\n\r\x0b\x0c]+", "-", title)
    title = re.sub(r"-+", "-", title)
    return title.strip("-")


@functools.lru_cache(maxsize=None)
def sanitize_title(title, fallback_title="", context="save"):
    """sanitize_title(): remove_accents (save) + the 'sanitize_title' filter = sanitize_title_with_dashes."""
    if context == "save":
        title = remove_accents(title)
    title = sanitize_title_with_dashes(title, context)
    return title if title != "" else fallback_title


def _truncate_post_slug(slug, length=200):
    if len(slug.encode("utf-8")) > length:
        from urllib.parse import unquote
        decoded = unquote(slug)
        if decoded == slug:
            slug = slug.encode("utf-8")[:length].decode("utf-8", "ignore")
        else:
            slug = utf8_uri_encode(decoded, length)  # encode_ascii_characters=true: slugs are [a-z0-9-%] anyway
    return slug.rstrip("-")


_FEEDS = {"feed", "rdf", "rss", "rss2", "atom"}


def wp_unique_post_slug(slug, post_id, post_status, taken):
    """Non-hierarchical post type branch. `taken(slug, post_id)` -> True when another post of the type uses it."""
    if post_status in ("draft", "pending", "auto-draft"):
        return slug
    if taken(slug, post_id) or slug in _FEEDS or slug == "embed":
        suffix = 2
        while True:
            alt = _truncate_post_slug(slug, 200 - (len(str(suffix)) + 1)) + "-%d" % suffix
            suffix += 1
            if not taken(alt, post_id):
                break
        slug = alt
    return slug


def wp_unique_term_slug(slug, taxonomy, slug_in_tax, slug_anywhere):
    """No parent suffix (coupon taxonomies are flat). slug_in_tax(slug, tax) / slug_anywhere(slug) -> bool."""
    if not slug_anywhere(slug) or not slug_in_tax(slug, taxonomy):
        return slug
    if slug_anywhere(slug):
        num = 2
        while True:
            alt = "%s-%d" % (slug, num)
            num += 1
            if not slug_anywhere(alt):
                break
        slug = alt
    return slug


def _sanitize_text_fields(s):
    """sanitize_text_field() (keep_newlines = false)."""
    filtered = s
    if "<" in filtered:
        filtered = re.sub(r"<(?![A-Za-z/!?])", "&lt;", filtered)      # wp_pre_kses_less_than (approx.)
        filtered = re.sub(r"<(script|style)[^>]*?>.*?</\1>", "", filtered, flags=re.S | re.I)
        filtered = strip_tags(filtered).strip()
        filtered = filtered.replace("<\n", "&lt;\n")
    filtered = re.sub(r"[\r\n\t ]+", " ", filtered)
    filtered = filtered.strip(" \t\n\r\0\x0b")
    found = False
    while True:
        m = re.search(r"%[a-f0-9]{2}", filtered, re.I)
        if not m:
            break
        filtered = filtered.replace(m.group(0), "")
        found = True
    if found:
        filtered = re.sub(r" +", " ", filtered).strip(" \t\n\r\0\x0b")
    return filtered


_ENT_NAMES = {k[:-1] for k in html.entities.html5 if k.endswith(";")}


def wp_kses_normalize_entities(s):
    s = s.replace("&", "&amp;")
    s = re.sub(r"&amp;([A-Za-z]{2,8}[0-9]{0,2});", lambda m: "&%s;" % m.group(1) if m.group(1) in _ENT_NAMES else m.group(0), s)
    s = re.sub(r"&amp;#(0*[0-9]{1,7});", r"&#\1;", s)
    s = re.sub(r"&amp;#[Xx](0*[0-9A-Fa-f]{1,6});", r"&#x\1;", s)
    return s


@functools.lru_cache(maxsize=None)
def sanitize_term_name(name):
    """sanitize_term_field('name', ..., 'db'): pre_term_name = sanitize_text_field, wp_filter_kses, _wp_specialchars."""
    s = _sanitize_text_fields(name)
    s = wp_kses_normalize_entities(s)            # wp_filter_kses (no tags survive sanitize_text_field)
    s = s.replace("<", "&lt;").replace(">", "&gt;")  # _wp_specialchars(ENT_NOQUOTES, double_encode=false)
    return s


@functools.lru_cache(maxsize=None)
def mysql_ci(s):
    """Comparison key approximating utf8mb4_unicode_ci (case + accent insensitive, PAD SPACE)."""
    s = unicodedata.normalize("NFD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    return s.casefold().rstrip(" ")


# ---- couponis-child/includes/textfix.php
_MOJI_CONT = ("[\u0080-\u00BF\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018"
              "\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178]")
_MOJI_RE = re.compile("(?:[\u00C2-\u00DF]" + _MOJI_CONT + "|[\u00E0-\u00EF]" + _MOJI_CONT + "{2})+")
_MOJI_PRE = re.compile("[\u00C2-\u00DF\u00E0-\u00EF]")


def km_fix_mojibake(s):
    if not isinstance(s, str) or s == "" or not _MOJI_PRE.search(s):
        return s

    def fix(m):
        for enc in ("cp1252", "latin-1"):
            try:
                b = m.group(0).encode(enc)
            except UnicodeEncodeError:
                continue                      # mb_convert_encoding would put '?' there -> rejected
            try:
                return b.decode("utf-8")
            except UnicodeDecodeError:
                continue
        return m.group(0)
    return _MOJI_RE.sub(fix, s)


# ---- couponis-child/functions.php
_KEY_MAP = str.maketrans({"ž": "z", "š": "s", "č": "c", "ř": "r", "ů": "u", "ú": "u", "í": "i", "é": "e", "á": "a",
                          "ý": "y", "ě": "e", "ó": "o", "ť": "t", "ď": "d", "ň": "n"})


@functools.lru_cache(maxsize=None)
def kuponmat_store_name_key(name):
    n = (name or "").strip().lower().translate(_KEY_MAP)
    n = re.sub(r"\.(cz|com|sk|eu|net|org|shop|store|io|online)\b", "", n)
    key = re.sub(r"[^a-z0-9]", "", n)
    n2 = re.sub(r"\([^)]*\)", " ", n)
    n2 = re.sub(r"(?<![a-z0-9])(cz|cs|sk|eu|europe|usa|cee|global|official|eshop|shop|store|online)(?![a-z0-9])", " ", n2)
    key2 = re.sub(r"[^a-z0-9]", "", n2)
    return key2 if key2 != "" else key


def _ts_ok(ts):
    return ts if 1577836800 < ts < 2051222400 else 0


def kuponmat_expiry_parse_date(raw):
    """Feed date -> Unix ts (end of day Europe/Prague when no time); 0 = unusable."""
    raw = (raw or "").strip()
    if raw == "":
        return 0
    t = (23, 59, 59)
    if re.match(r"^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$", raw):
        try:
            iso = raw.replace("Z", "+00:00")
            iso = re.sub(r"([+-]\d{2})(\d{2})$", r"\1:\2", iso)
            return _ts_ok(int(datetime.fromisoformat(iso).timestamp()))
        except ValueError:
            return 0
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$", raw)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if m.group(4):
            t = (int(m.group(4)), int(m.group(5)), int(m.group(6) or 0))
    else:
        m = re.match(r"^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$", raw)
        if not m:
            return 0
        y, mo, d = int(m.group(3)), int(m.group(2)), int(m.group(1))
        if m.group(4):
            t = (int(m.group(4)), int(m.group(5)), int(m.group(6) or 0))
    try:
        dt = datetime(y, mo, d, *t, tzinfo=PRAGUE)
    except ValueError:
        # PHP DateTime rolls over invalid dates (2026-02-31 -> 2026-03-03); feeds do not send those.
        return 0
    return _ts_ok(int(dt.timestamp()))
