/**
 * WP-like in-memory database over data/*.jsonl (seeded from the WordPress export 23. 12. 2026,
 * kept up to date by pipeline/import_sheet.py). Loaded once per build.
 */
import fs from 'node:fs';
import path from 'node:path';

export type Meta = Record<string, any>;
export interface Term { id: number; tt: number; tax: string; name: string; slug: string; description: string; parent: number; count: number; meta: Meta }
export interface Post {
  id: number; type: string; status: string; slug: string; title: string; content: string; excerpt: string;
  date: string; date_gmt: string; modified: string; modified_gmt: string; parent?: number; menu_order?: number; author?: number;
  tt: number[]; meta: Meta;
  cdata?: { expire: string | null; ctype: string | null; exclusive: string | null; used: string | null; positive?: string; negative?: string; success?: string };
  ext_id?: string | null; import_id?: string | null;
}
export interface Attachment { id: number; parent: number; guid: string; mime: string; title: string; excerpt: string; meta: Meta }

export const DATA_DIR = process.env.KM_DATA_DIR || path.resolve(process.cwd(), 'data');

function jsonl<T>(name: string): T[] {
  const f = path.join(DATA_DIR, name);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
export function dataJson<T>(name: string, dflt: T): T { return json(name, dflt); }
function json<T>(name: string, dflt: T): T {
  const f = path.join(DATA_DIR, name);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : dflt;
}

class DB {
  terms: Term[] = [];
  termById = new Map<number, Term>();
  termByTT = new Map<number, Term>();
  termBySlug = new Map<string, Term>(); // `${tax}:${slug}`
  posts: Post[] = [];
  postById = new Map<number, Post>();
  postsByType = new Map<string, Post[]>();
  postBySlug = new Map<string, Post>(); // `${type}:${slug}`
  attachments = new Map<number, Attachment>();
  objectsByTerm = new Map<number, number[]>(); // term_id -> post ids
  options: Record<string, any> = {};
  rendered = new Map<number, { link: string; html: string; thumb: string | false; excerpt: string }>();
  menus: any = {};
  rmRedirections: any[] = [];

  constructor() {
    this.terms = jsonl<Term>('terms.jsonl');
    for (const t of this.terms) {
      this.termById.set(t.id, t); this.termByTT.set(t.tt, t); this.termBySlug.set(`${t.tax}:${t.slug}`, t);
    }
    for (const type of ['coupon', 'km_letak', 'post', 'page', 'nav_menu_item', 'wp_block']) {
      const rows = jsonl<Post>(`posts-${type}.jsonl`);
      this.postsByType.set(type, rows);
      const now = Number(process.env.KM_NOW_TS || 0) || Math.floor(Date.now() / 1000);
      for (const p of rows) {
        // WP cron publishes scheduled posts at post_date_gmt; the static build does it at the first build after that
        if (p.status === 'future' && (p as any).date_gmt && Date.parse(String((p as any).date_gmt).replace(' ', 'T') + 'Z') / 1000 <= now) p.status = 'publish';
        this.posts.push(p); this.postById.set(p.id, p);
        const k = `${type}:${p.slug}`;
        if (!this.postBySlug.has(k) || p.status === 'publish') this.postBySlug.set(k, p);
        for (const tt of p.tt) {
          const term = this.termByTT.get(tt);
          if (!term) continue;
          const arr = this.objectsByTerm.get(term.id) || [];
          arr.push(p.id); this.objectsByTerm.set(term.id, arr);
        }
      }
    }
    for (const a of jsonl<Attachment>('posts-attachment.jsonl')) this.attachments.set(a.id, a);
    // term.count = published objects (WP _update_post_term_count); recomputed because the import changes coupons
    for (const t of this.terms) {
      if (!['coupon-store', 'coupon-category', 'coupon-tag', 'km_letak_obchod', 'category', 'post_tag'].includes(t.tax)) continue;
      t.count = (this.objectsByTerm.get(t.id) || []).filter((id) => this.postById.get(id)?.status === 'publish').length;
    }
    this.options = json('options.json', {});
    for (const r of jsonl<any>('rendered.jsonl')) this.rendered.set(r.id, r);
    this.menus = json('menus.json', {});
    this.rmRedirections = json('rm-redirections.json', []);
  }
}

let _db: DB | null = null;
export function db(): DB {
  if (!_db) _db = new DB();
  return _db;
}
