/** /feed/ — WordPress RSS2 feed (wp-includes/feed-rss2.php) of the 10 newest posts, whitespace as WP prints it. */
import { get_option, get_permalink, html_entity_decode, uploadUrl, SITE, esc_html } from '../wp/wp';
import { km_get_the_title } from './store-helpers';
import { rendered } from './rankmath';
import { authorPerson, postCategory, publishedPosts, rmLinkAttributes } from './blog-helpers';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** mysql2date('D, d M Y H:i:s +0000', $gmt) */
function rfc822(gmt: string): string {
  const d = new Date(gmt.replace(' ', 'T') + 'Z');
  const p = (n: number) => String(n).padStart(2, '0');
  return `${DOW[d.getUTCDay()]}, ${p(d.getUTCDate())} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}
const cdata = (s: string) => `<![CDATA[${s.split(']]>').join(']]&gt;')}]]>`;

export function rssFeed(): string {
  const n = Number(get_option('posts_per_rss', 10)) || 10;
  const posts = publishedPosts().slice(0, n);
  const lastBuild = posts.reduce((m, p) => (p.modified_gmt > m ? p.modified_gmt : m), '');
  let x = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"
	xmlns:content="http://purl.org/rss/1.0/modules/content/"
	xmlns:wfw="http://wellformedweb.org/CommentAPI/"
	xmlns:dc="http://purl.org/dc/elements/1.1/"
	xmlns:atom="http://www.w3.org/2005/Atom"
	xmlns:sy="http://purl.org/rss/1.0/modules/syndication/"
	xmlns:slash="http://purl.org/rss/1.0/modules/slash/"
	>

<channel>
	<title>KupónMat</title>
	<atom:link href="${SITE}/feed/" rel="self" type="application/rss+xml" />
	<link>${SITE}</link>
	<description>${esc_html(String(get_option('blogdescription', '')))}</description>
	<lastBuildDate>${lastBuild ? rfc822(lastBuild) : ''}</lastBuildDate>
	<language>cs</language>
	<sy:updatePeriod>
	hourly	</sy:updatePeriod>
	<sy:updateFrequency>
	1	</sy:updateFrequency>
	

<image>
	<url>${uploadUrl('2026/10/kuponmat-site-icon-40x40.png')}</url>
	<title>KupónMat</title>
	<link>${SITE}</link>
	<width>32</width>
	<height>32</height>
</image> 
`;
  for (const p of posts) {
    const url = get_permalink(p);
    const cat = postCategory(p);
    const r = rendered(p.id);
    x += `	<item>
		<title>${km_get_the_title(p)}</title>
		<link>${url}</link>
					<comments>${url}#respond</comments>
		
		<dc:creator>${cdata(authorPerson(Number(p.author ?? 0)).name)}</dc:creator>
		<pubDate>${rfc822(p.date_gmt)}</pubDate>
				${cat ? `<category>${cdata(html_entity_decode(cat.name))}</category>` : ''}
		<guid isPermaLink="false">${url}</guid>

					<description>${cdata(r?.excerpt ?? '')}</description>
										<content:encoded>${cdata(rmLinkAttributes(r?.html ?? ''))}</content:encoded>
					
					<wfw:commentRss>${url}feed/</wfw:commentRss>
			<slash:comments>0</slash:comments>
		
		
			</item>
	`;
  }
  return x + `</channel>
</rss>
`;
}
