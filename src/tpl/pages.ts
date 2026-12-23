/** WP page dispatch by _wp_page_template (template hierarchy). Each renderer returns the chrome ctx + <main> HTML. */
import { db, type Post } from '../wp/db';
import type { PageCtx } from '../wp/chrome';
import { renderLegal } from './page-legal';
import { renderStoresAlt } from './page-stores-alt';
import { renderCoupons } from './page-coupons';
import { renderBest, renderCategories, renderDoprava, renderNove } from './page-lists';

export type Rendered = { ctx: PageCtx; main: string };
export const PAGE_TEMPLATES: Record<string, (p: Post) => Rendered> = {
  'page-tpl_legal.php': renderLegal,
  // hub family (src/tpl/page-*.ts)
  'page-tpl_stores_alt.php': (p) => renderStoresAlt(p),
  'page-tpl_coupons.php': (p) => renderCoupons(p),
  'page-tpl_categories.php': renderCategories,
  'page-tpl_nove.php': renderNove,
  'page-tpl_best.php': renderBest,
  'page-tpl_doprava.php': renderDoprava,
};
/** Published pages rendered by the [slug] route (front page and the blog index are handled elsewhere). */
export function routablePages(): Post[] {
  const front = String(db().options.page_on_front ?? '');
  const blog = String(db().options.page_for_posts ?? '');
  return (db().postsByType.get('page') || []).filter((p) => p.status === 'publish' && String(p.id) !== front && String(p.id) !== blog && p.parent === 0
    && PAGE_TEMPLATES[String(p.meta._wp_page_template || 'default')]);
}
export function renderPage(p: Post): Rendered {
  return PAGE_TEMPLATES[String(p.meta._wp_page_template || 'default')](p);
}
