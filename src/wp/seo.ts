/**
 * Rank Math JSON-LD graph builders (+ theme filters kuponmat_seo_filter_json_ld / kuponmat_seo_founder_json_ld).
 * Node shapes copied from live output (snapshot 23. 12. 2026). Output via jsonEncode() = PHP json_encode flags
 * Rank Math uses (JSON_UNESCAPED_SLASHES, unicode escaped).
 */
import { SITE } from './wp';

export function jsonEncode(v: unknown): string {
  return JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
export const ORG_FOUNDER = { '@type': 'Person', '@id': 'https://huy.cz/#kenny', name: 'Ha Duy Huy', alternateName: 'Kenny', url: 'https://huy.cz/', jobTitle: 'SEO konzultant' };
/** Site Organization node (WholesaleStore+Organization), founder + sameAs added by kuponmat_seo_founder_json_ld. */
export function orgNode(): Record<string, any> {
  return {
    '@type': ['WholesaleStore', 'Organization'], '@id': `${SITE}/#organization`, name: 'KupónMat', url: SITE,
    openingHours: ['Mo,Tu,We,Th,Fr,Sa,Su 09:00-17:00'], founder: ORG_FOUNDER, sameAs: ['https://kuponmat.sk/', 'https://rabatmat.pl/'],
  };
}
export function websiteNode(): Record<string, any> {
  return { '@type': 'WebSite', '@id': `${SITE}/#website`, url: SITE, name: 'KupónMat', publisher: { '@id': `${SITE}/#organization` }, inLanguage: 'cs' };
}
export const ADMIN_AVATAR = 'https://secure.gravatar.com/avatar/c769d28198af66c52cefb8ffc0d2c4ad7ba22999202e278b2f939f06a3e2df81?s=96&amp;d=mm&amp;r=g';
export function adminPerson(): Record<string, any> {
  return {
    '@type': 'Person', '@id': `${SITE}/author/admin/`, name: 'admin', url: `${SITE}/author/admin/`,
    image: { '@type': 'ImageObject', '@id': ADMIN_AVATAR, url: ADMIN_AVATAR, caption: 'admin', inLanguage: 'cs' },
    sameAs: [SITE], worksFor: { '@id': `${SITE}/#organization` },
  };
}
/** ISO date as Rank Math prints it: GMT with +00:00 (from post_date_gmt / post_modified_gmt). */
export function isoGmt(mysqlGmt: string): string {
  return mysqlGmt.replace(' ', 'T') + '+00:00';
}
export function graph(nodes: Record<string, any>[]): string {
  return jsonEncode({ '@context': 'https://schema.org', '@graph': nodes });
}
