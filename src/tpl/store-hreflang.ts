/**
 * hreflang cluster of a path (includes/hreflang-sk.php + hreflang-sk-map.php). The map JSON is shared with the hub
 * family (src/tpl/hub-hreflang-map.json, generated from the PHP map); this module only reads it.
 */
import MAP from './hub-hreflang-map.json';
import { SITE } from '../wp/wp';

export function kuponmat_hreflang_alts(path: string): { sk?: string; pl?: string } {
  const v = (MAP as Record<string, any>)[path];
  if (!v) return {};
  return typeof v === 'string' ? { sk: v } : v;
}
/** <link rel="alternate" hreflang> pairs: cs-CZ self, sk-SK, pl-PL, x-default (not on paged URLs). */
export function storeHreflang(path: string): [string, string][] {
  const alts = kuponmat_hreflang_alts(path);
  if (!alts.sk && !alts.pl) return [];
  const self = SITE + path;
  const out: [string, string][] = [['cs-CZ', self]];
  if (alts.sk) out.push(['sk-SK', alts.sk]);
  if (alts.pl) out.push(['pl-PL', alts.pl]);
  out.push(['x-default', self]);
  return out;
}
