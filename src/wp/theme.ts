/** Shared theme helpers (redesign.php / functions.php) used by several templates. Template-specific ports live in src/tpl/*. */
import { esc_html, esc_url, html_entity_decode } from './wp';

/** kuponmat_v2_breadcrumbs() (Rank Math breadcrumbs are off → own markup). */
export function kuponmat_v2_breadcrumbs(items: [string, string][]): string {
  const last = items.length - 1;
  const parts = items.map(([n, u], i) => {
    const name = esc_html(html_entity_decode(String(n)));
    return i < last && u ? `<a href="${esc_url(u)}">${name}</a>` : `<span aria-current="page">${name}</span>`;
  });
  return `<nav class="km-breadcrumbs" aria-label="Drobečková navigace">${parts.join('<span class="km-crumb-sep" aria-hidden="true">/</span>')}</nav>`;
}
export function kuponmat_cs_plural(n: number, one: string, few: string, many: string): string {
  n = Math.trunc(Number(n));
  if (n === 1) return one;
  if (n >= 2 && n <= 4) return few;
  return many;
}
export function kuponmat_v2_icon_scissors(): string {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.6 7.5 20 16M8.6 16.5 20 8"/></svg>';
}
