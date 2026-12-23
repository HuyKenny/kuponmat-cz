/** WP page dispatch by _wp_page_template (template hierarchy). Each renderer returns the chrome ctx + <main> HTML. */
import { db, type Post } from '../wp/db';
import type { PageCtx } from '../wp/chrome';
import { renderLegal } from './page-legal';
import { renderStoresAlt } from './page-stores-alt';
import { renderCoupons } from './page-coupons';
import { renderBlackFriday } from './page-blackfriday';
import { renderBest, renderCategories, renderDoprava, renderNove } from './page-lists';
// letáky / blog / search family
import { renderLetakyHub } from './letak';
import { renderPost, routablePosts } from './blog';
import { renderSearchPage } from './search';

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
  'page-tpl_blackfriday.php': renderBlackFriday,
  // letáky / search family
  'page-tpl_letaky.php': renderLetakyHub,
  'page-tpl_search.php': renderSearchPage,
};
/** Published pages rendered by the [slug] route (front page and the blog index are handled elsewhere). */
export function routablePages(): Post[] {
  const front = String(db().options.page_on_front ?? '');
  const blog = String(db().options.page_for_posts ?? '');
  return (db().postsByType.get('page') || []).filter((p) => p.status === 'publish' && String(p.id) !== front && String(p.id) !== blog && p.parent === 0
    && PAGE_TEMPLATES[String(p.meta._wp_page_template || 'default')])
    .concat(routablePosts()); // blog posts (/%postname%/) share the root namespace
}
export function renderPage(p: Post): Rendered {
  if (p.type === 'post') return renderPost(p);
  return PAGE_TEMPLATES[String(p.meta._wp_page_template || 'default')](p);
}
