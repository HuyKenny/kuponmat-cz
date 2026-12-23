/**
 * Store directory index (port of kuponmat_get_store_directory_index / kuponmat_store_display_name /
 * kuponmat_store_available_letters from functions.php). Used by rozcestnik-obchodu.xml and the static
 * header search index (/km-data/stores.json). Kept inside src/seo so the SEO family builds on its own.
 */
import { db, type Term } from '../wp/db';
import { html_entity_decode, get_term_meta, mb_strlen, ucfirst, wp_get_attachment_image_src } from '../wp/wp';

const DISPLAY_MAP: Record<string, string> = {
  'shop-reckonasbavi-cz': 'Řecko nás baví',
  'shop-culinabotanica-cz': 'Culina Botanica',
  'remoska-eu-cs': 'Remoska',
  'lovemosh-eu-cz': 'LoveMosh',
  'ochranneskla-eu-cz': 'Ochranneskla.eu',
  'ekster-eu': 'Ekster',
  'oneplus-uk-emea': 'OnePlus',
  'asko-nabytek-cz': 'ASKO Nábytek',
  'brasty-cz': 'Brasty.cz',
  'decodoma-cz': 'Decodoma.cz',
  'drmax-cz': 'Dr.Max',
  'g2a-com': 'G2A.com',
  'workout-eu': 'Workout.eu',
  'nanoshop-cz': 'Nanoshop.cz',
  'e-on-cz-eon-cz': 'E.ON',
  'isexshopsk-lolipopcz-hu': 'Isexshop',
  'lunaring-hu-pl-ro': 'Lunaring',
  'condor-de': 'Condor',
  'delonghi-cz': 'DeLonghi.cz',
  'kenwood-cz': 'Kenwood.cz',
  'lacoste-cz': 'Lacoste.cz',
  'pandora-cz': 'Pandora.cz',
  'penta-cz': 'Penta.cz',
  'puccini-cz': 'Puccini.cz',
  'xiaomi-cz': 'Xiaomi.cz',
  'wearmedicine-cz': 'WearMedicine.cz',
  'lounge-by-zalando-cz': 'Zalando Lounge',
  'sky-showtime-cz': 'SkyShowtime',
  'radisson-hotels-cz': 'Radisson Hotels',
};

/** kuponmat_store_display_name() */
export function kuponmat_store_display_name(t: Term): string {
  if (!t || !t.name) return '';
  if (DISPLAY_MAP[t.slug]) return DISPLAY_MAP[t.slug];
  const name = html_entity_decode(t.name);
  let clean = name.replace(/\s*\([^()]{1,40}\)\s*$/u, '').trim();
  clean = clean.replace(/\s+(CEE|EU|UK|USA|EMEA|CZ\/SK)$/u, '').trim();
  if (/^[A-Z0-9][A-Z0-9\-]*\.(CZ|COM|EU)$/.test(clean)) clean = ucfirst(clean.toLowerCase());
  if (clean !== '' && mb_strlen(clean) >= 3) return clean;
  return name;
}

export interface StoreRow { term_id: number; name: string; slug: string; count: number; letter: string; image_id: number; bucket: string }

/** MySQL *_unicode_ci ordering of wp_terms.name (base strength; ties by term_id = index order). */
const COLL = new Intl.Collator('und', { sensitivity: 'base' });

let _index: StoreRow[] | null = null;
export function kuponmat_get_store_directory_index(): StoreRow[] {
  if (_index) return _index;
  const stores = db().terms.filter((t) => t.tax === 'coupon-store')
    .sort((a, b) => COLL.compare(a.name, b.name) || a.id - b.id);
  _index = stores.map((s) => {
    const disp = kuponmat_store_display_name(s);
    let letter = [...(disp !== '' ? disp : s.name)][0]?.toLocaleUpperCase('cs') ?? '';
    if (/^[0-9]$/.test(letter)) letter = '#';
    const bucket = String(get_term_meta(s.id, 'km_store_bucket') ?? '');
    return {
      term_id: s.id, name: disp !== '' ? disp : s.name, slug: s.slug, count: s.count, letter,
      image_id: Number(get_term_meta(s.id, 'store_image') || 0), bucket: bucket !== '' ? bucket : 'eshop',
    };
  });
  return _index;
}

export function kuponmat_store_available_letters(): string[] {
  const out: string[] = [];
  for (const r of kuponmat_get_store_directory_index()) {
    const l = r.letter !== '' ? r.letter : '#';
    if (!out.includes(l)) out.push(l);
  }
  return out;
}

export function kuponmat_store_letter_slug(letter: string): string {
  return letter === '#' ? '0-9' : letter.toLocaleLowerCase('cs');
}

/** wp_get_attachment_image_url(id, 'thumbnail') */
export function thumbUrl(id: number): string {
  if (!id) return '';
  const s = wp_get_attachment_image_src(id, 'thumbnail');
  return s ? s[0] : '';
}
