/** Rank Math title/description defaults (rank-math-options-titles) + helpers shared by templates. */
import { db, type Post } from '../wp/db';
import { get_option, html_entity_decode, wp_strip_all_tags, date_i18n, time, mb_strlen, mb_substr } from '../wp/wp';
import { kuponmat_cs_plural } from '../wp/theme';

export function rmOpt(key: string, dflt: any = ''): any {
  const o = (get_option<any>('rank-math-options-titles', {}) || {}) as any;
  return key in o ? o[key] : dflt;
}
export const SEP = () => String(rmOpt('title_separator', '|'));
/** Rank Math variable replacement (subset). */
export function rmReplace(tpl: string, vars: Record<string, string> = {}): string {
  const now = time();
  const base: Record<string, string> = {
    sep: SEP(), sitename: 'KupónMat', sitedesc: String(get_option('blogdescription', '')),
    currentmonth: ((m) => m.charAt(0).toUpperCase() + m.slice(1))(date_i18n('F', now)), // WP cs_CZ $wp_locale month names are capitalised ("Prosinec")
    currentyear: date_i18n('Y', now), currentday: date_i18n('j', now), currentdate: date_i18n('j. F Y', now),
    ...vars,
  };
  return tpl.replace(/%([a-z_]+)%/g, (m, k) => (k in base ? base[k] : m)).replace(/\s+/g, ' ').trim();
}
/** Rank Math post title: meta rank_math_title or post-type default (pt_<type>_title). */
export function rmPostTitle(p: Post): string {
  const t = String(p.meta.rank_math_title ?? '').trim() || String(rmOpt(`pt_${p.type}_title`, '%title% %sep% %sitename%'));
  const out = rmReplace(t, { title: html_entity_decode(p.title), excerpt: rmExcerpt(p) });
  // long article titles: drop the brand tail so Google shows the whole headline (24. 12. 2026 audit, 42 titles > 65 chars)
  const tail = ` ${SEP()} KupónMat`;
  return mb_strlen(out) > 65 && out.endsWith(tail) ? out.slice(0, -tail.length) : out;
}
/** %excerpt% = post excerpt or auto-trimmed content (≈ Rank Math Paper::get_excerpt, 160 chars). */
export function rmExcerpt(p: Post): string {
  if (p.excerpt?.trim()) return wp_strip_all_tags(p.excerpt).trim();
  let c = String(p.content || '').replace(/<!--.*?-->/gs, '');
  c = c.replace(/\[\[[^\]]*\]\]/g, ']').replace(/\[[^\]]*\]/g, '');
  c = wp_strip_all_tags(html_entity_decode(c), true);
  if (mb_strlen(c) <= 160) return c;
  const cut = mb_substr(c, 0, 160);
  return cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : cut.length);
}
export function rmPostDescription(p: Post): string {
  const d = String(p.meta.rank_math_description ?? '').trim() || String(rmOpt(`pt_${p.type}_description`, '%excerpt%'));
  return rmReplace(d, { title: html_entity_decode(p.title), excerpt: rmExcerpt(p) });
}
/** Rank Math robots for posts/pages: meta rank_math_robots or defaults (index). Returns live string form. */
export function rmPostRobots(p: Post): string {
  const r = p.meta.rank_math_robots;
  const arr: string[] = Array.isArray(r) ? r : r ? [String(r)] : [];
  if (arr.includes('noindex')) return 'follow, noindex';
  return 'follow, index, max-snippet:-1, max-video-preview:-1, max-image-preview:large';
}
/** twitter:label1 Doba čtení (Rank Math: words / 200, min 1 → "%d minuta/minuty/minut", < 1 → "Méně než minuta"). */
export function readingTime(html: string): [string, string][] {
  const words = wp_strip_all_tags(html).split(/\s+/).filter(Boolean).length;
  const min = Math.ceil(words / 200);
  const txt = min < 1 ? 'Méně než minuta' : `${min} ${kuponmat_cs_plural(min, 'minuta', 'minuty', 'minut')}`;
  return [['twitter:label1', 'Doba čtení'], ['twitter:data1', txt]];
}
export function rendered(id: number) { return db().rendered.get(id); }
