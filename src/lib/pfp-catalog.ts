/**
 * Catalogue PFP (« Icônes de profil »).
 *
 * Données : le userscript communautaire listant les icônes de profil retirées
 * (catégorie -> série -> { nom, uuid }). Il est lu à la volée et mis en cache
 * localStorage 24 h. Aucune image n'y figure : les images sont hébergées sur
 * notre bucket R2 public sous `${PFP_BASE}/<uuid>.png`.
 *
 * Aucun générateur d'avatar. Si une image manque, on affiche une icône neutre
 * locale (SVG inline, zéro requête).
 */

import { cachedPfpUrl } from './pfp-store';

export type PfpKind = 'catalog';

export interface Pfp {
  id: string; // uuid
  kind: PfpKind;
  name: string;
  show: string;
  url: string; // URL R2 (source) ; l'affichage passe par le cache IndexedDB
}

export interface PfpCategory {
  id: string;
  label: string;
  groups: { show: string; items: Pfp[] }[];
}

const SCRIPT_URL =
  'https://raw.githubusercontent.com/Angel2mp3/Bring-Back-Netflix-Icons/main/Bring-Back-Netflix-Icons.user.js';
const LS_KEY = 'nf_pfp_catalog_v2';
const LS_TTL = 24 * 3600 * 1000;

export const PFP_BASE: string = (
  (import.meta.env.VITE_PFP_BASE as string | undefined) ||
  'https://pub-3ba022b187ce417b91ce25d44f6798fd.r2.dev'
).replace(/\/$/, '');

export function pfpUrl(uuid: string): string {
  return `${PFP_BASE}/icons/${uuid}.png`;
}

/** Icône neutre : silhouette dorée sur fond sombre, inline, aucune requête. */
export const NEUTRAL_PFP =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#1a1306"/><circle cx="32" cy="25" r="11" fill="#C9993F"/><path d="M12 56c2-11 10-17 20-17s18 6 20 17z" fill="#C9993F"/></svg>',
  );

/* ---------- Classement par catégorie (pas de tags confus) ---------- */

const ANIME = [
  'aggretsuko', 'b: the beginning', 'bubble', 'castlevania', 'cowboy bebop', 'one piece', 'demon slayer',
  'jujutsu', 'naruto', 'dragon', 'pokémon', 'pokemon', 'beastars', 'yasuke', 'blood of zeus', 'kakegurui',
  'devilman', 'baki', 'ultraman', 'carole', 'violet evergarden', 'tiger', 'sakamoto', 'spriggan', 'cyberpunk',
  'arcane', 'disenchantment', 'big mouth', 'bojack', 'carmen sandiego', 'storybots', 'captain underpants',
  'gabby', 'kipo', 'she-ra', 'voltron', 'trollhunters', 'boss baby', 'spirit', 'jurassic', 'cocomelon',
  'hilda', 'the dragon prince', 'tuca', 'inside job', 'masters of the universe', 'caramelo', 'kpop demon',
];
const FILMS = [
  'bright', 'christmas chronicles', 'frankenstein', 'red notice', 'extraction', 'the old guard', 'army of the dead',
  'glass onion', 'enola', 'rebel moon', 'leave the world', 'the gray man', 'damsel', 'the adam project',
  'don\'t look up', 'bird box', 'the irishman', 'roma', 'marriage story', 'asterix', 'leo', 'nimona', 'klaus',
  'the sea beast', 'wendell', 'pinocchio', 'happy gilmore', 'kpop',
];

function categorize(show: string): 'animes' | 'films' | 'series' | 'autres' {
  const s = show.toLowerCase();
  if (ANIME.some((k) => s.includes(k))) return 'animes';
  if (FILMS.some((k) => s.includes(k))) return 'films';
  if (/blackpink|ariana|grande|stand-up|comedy special|netflix/.test(s)) return 'autres';
  return 'series';
}

const CAT_LABELS: Record<string, string> = {
  films: 'Films',
  series: 'Séries',
  animes: 'Animes',
  autres: 'Autres',
};

/* ---------- Parsing du userscript ---------- */

interface RawShow { show: string; items: { name: string; uuid: string }[] }

export function parseUserscript(src: string): RawShow[] {
  const start = src.indexOf('ICON_DATABASE');
  const body = start >= 0 ? src.slice(start) : src;
  const out: RawShow[] = [];
  const showRe = /"([^"]+)"\s*:\s*\[([\s\S]*?)\n\s*\]/g;
  const itemRe = /name:\s*"((?:[^"\\]|\\.)*)"\s*,\s*key:\s*"AVATAR\|([0-9a-f-]{36})\|/gi;
  let m: RegExpExecArray | null;
  while ((m = showRe.exec(body))) {
    const items: { name: string; uuid: string }[] = [];
    let it: RegExpExecArray | null;
    itemRe.lastIndex = 0;
    while ((it = itemRe.exec(m[2]))) items.push({ name: it[1].replace(/\\"/g, '"'), uuid: it[2].toLowerCase() });
    if (items.length) out.push({ show: m[1], items });
  }
  return out;
}

async function loadRaw(): Promise<RawShow[]> {
  try {
    const c = JSON.parse(localStorage.getItem(LS_KEY) || 'null') as { t: number; d: RawShow[] } | null;
    if (c && Date.now() - c.t < LS_TTL && c.d?.length) return c.d;
  } catch { /* ignore */ }
  try {
    const r = await fetch(SCRIPT_URL, { cache: 'no-cache' });
    if (!r.ok) throw new Error(String(r.status));
    const d = parseUserscript(await r.text());
    if (d.length) localStorage.setItem(LS_KEY, JSON.stringify({ t: Date.now(), d }));
    return d;
  } catch {
    try {
      const c = JSON.parse(localStorage.getItem(LS_KEY) || 'null') as { d: RawShow[] } | null;
      return c?.d || [];
    } catch { return []; }
  }
}

export async function loadCatalogPfps(): Promise<Pfp[]> {
  const raw = await loadRaw();
  return raw.flatMap((s) =>
    s.items.map((i) => ({ id: i.uuid, kind: 'catalog' as const, name: i.name, show: s.show, url: pfpUrl(i.uuid) })),
  );
}
/** Alias conservé pour le picker existant. */
export const loadNetflixPfps = loadCatalogPfps;

export function buildCategories(items: Pfp[], _seed?: string): PfpCategory[] {
  const byCat = new Map<string, Map<string, Pfp[]>>();
  for (const p of items) {
    const cat = categorize(p.show);
    if (!byCat.has(cat)) byCat.set(cat, new Map());
    const shows = byCat.get(cat)!;
    if (!shows.has(p.show)) shows.set(p.show, []);
    shows.get(p.show)!.push(p);
  }
  return ['films', 'series', 'animes', 'autres']
    .filter((c) => byCat.has(c))
    .map((c) => ({
      id: c,
      label: CAT_LABELS[c],
      groups: [...byCat.get(c)!.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([show, list]) => ({ show, items: list })),
    }));
}

/**
 * URL d'affichage d'un avatar enregistré.
 * FIX : avant, seules les URL DiceBear étaient acceptées, tout le reste était
 * remplacé, d'où « le changement de PFP ne marche pas ».
 */
export function avatarUrlOf(
  avatar: { kind?: string; id?: string; url?: string } | null | undefined,
  _seed?: string,
): string {
  if (!avatar) return NEUTRAL_PFP;
  if (avatar.id && /^[0-9a-f-]{36}$/i.test(avatar.id)) {
    return cachedPfpUrl(avatar.id) || pfpUrl(avatar.id);
  }
  if (typeof avatar.url === 'string' && avatar.url.startsWith(PFP_BASE)) return avatar.url;
  return NEUTRAL_PFP;
}
