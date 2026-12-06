/**
 * Catalogue de photos de profil (PFP).
 *
 * Deux sources, aucune image hebergee chez nous :
 *
 * 1. Les 985 icones Netflix retirees, lues A LA VOLEE depuis le userscript
 *    `Angel2mp3/Bring-Back-Netflix-Icons`. On ne telecharge que le fichier .js
 *    (texte), jamais les images : chaque vignette est chargee directement par
 *    le navigateur depuis le CDN Netflix. Bande passante serveur : zero.
 *
 *    Format d'une entree du userscript :
 *      { name: "Jinx", key: "AVATAR|b3fa5441-dc7e-11ec-9ee4-0abe5493b5e9|en|NZ|81435684" }
 *    soit AVATAR|<uuid>|<locale>|<pays>|<showId>.
 *
 * 2. DiceBear (API publique, open source) pour des avatars generes a partir du
 *    pseudo. Toujours disponible, meme hors ligne du cote du catalogue Netflix.
 *
 * Le resultat est mis en cache 24 h dans localStorage : une seule requete
 * reseau par jour et par navigateur.
 */

export type PfpKind = 'netflix' | 'dicebear';

export interface Pfp {
  /** Identifiant stable, sert de cle React et de valeur stockee en base. */
  id: string;
  kind: PfpKind;
  /** Nom du personnage, ou nom du style DiceBear. */
  name: string;
  /** Nom de l'oeuvre (Arcane, One Piece...) ou categorie. */
  show: string;
  /** URL de l'image, chargee directement par le navigateur. */
  url: string;
}

export interface PfpCategory {
  id: string;
  label: string;
  groups: { show: string; items: Pfp[] }[];
}

const USERSCRIPT_URL =
  'https://raw.githubusercontent.com/Angel2mp3/Bring-Back-Netflix-Icons/main/Bring-Back-Netflix-Icons.user.js';

/** Le CDN Netflix sert l'image d'un avatar a partir de son UUID. */
function netflixAvatarUrl(uuid: string): string {
  return `https://occ-0-1723-2774.1.nflxso.net/dnm/api/v6/K6hjPJd6cR6FpVELC5Pd6ovHRSk/AAAABY5cwIbM7shRfcXmfQg2mL6cJqbdOrzdcxZ6jcN1-OIPJRcLGLGh_RDKvQnMsBVAg5SMM_DUQD9jAnRGjKi9OWcVLsGWJ8vScXS-${uuid}.png`;
}

/** Le CDN Netflix a plusieurs formes d'URL. Celle-ci est la plus stable. */
function netflixAvatarUrlV2(uuid: string): string {
  return `https://occ-0-1723-2774.1.nflxso.net/dnm/api/v6/vN7bi_My87NPKvsBoib006Llxzg/AAAABc${uuid}.png`;
}

/** Styles DiceBear retenus : lisibles en petit et coherents avec la DA sombre. */
const DICEBEAR_STYLES = [
  { id: 'bottts-neutral', label: 'Robots' },
  { id: 'thumbs', label: 'Pouces' },
  { id: 'shapes', label: 'Formes' },
  { id: 'identicon', label: 'Identicon' },
  { id: 'rings', label: 'Anneaux' },
  { id: 'glass', label: 'Verre' },
  { id: 'fun-emoji', label: 'Emoji' },
  { id: 'initials', label: 'Initiales' },
];

export function dicebearUrl(style: string, seed: string): string {
  const s = encodeURIComponent(seed || 'netfly');
  return `https://api.dicebear.com/9.x/${style}/svg?seed=${s}&backgroundType=gradientLinear&radius=50`;
}

/** Avatars generes a partir du pseudo : disponibles meme sans reseau Netflix. */
export function dicebearPfps(seed: string): Pfp[] {
  const base = seed || 'netfly';
  const out: Pfp[] = [];
  for (const st of DICEBEAR_STYLES) {
    for (const variant of ['', '-2', '-3', '-4']) {
      const s = base + variant;
      out.push({
        id: `dicebear:${st.id}:${s}`,
        kind: 'dicebear',
        name: st.label,
        show: st.label,
        url: dicebearUrl(st.id, s),
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Classement par categorie                                            */
/* ------------------------------------------------------------------ */

const ANIME_HINTS = [
  'one piece', 'aggretsuko', 'bubble', 'b: the beginning', 'cowboy bebop',
  'castlevania', 'pokémon', 'pokemon', 'sonic', 'voltron', 'she-ra',
  'dragon prince', 'my little pony', 'transformers', 'kpop demon hunters',
  'maya and the three', 'super monsters', 'shaun the sheep', 'carmen sandiego',
  'disenchantment', 'bojack', 'big mouth', 'captain underpants',
  'gabby', 'storybots', 'spirit riding', 'true and the rainbow',
  'jurassic world: chaos theory', 'asterix', 'arcane',
];

const MOVIE_HINTS = [
  'bright', 'vivo', 'leo', 'over the moon', 'the sea beast', 'frankenstein',
  'christmas chronicles', 'spy kids', 'caramelo', 'bubble',
];

function categorize(show: string): string {
  const s = show.toLowerCase();
  if (ANIME_HINTS.some((h) => s.includes(h))) return 'animes';
  if (MOVIE_HINTS.some((h) => s.includes(h))) return 'films';
  if (s.includes('classic') || s.includes('icon')) return 'autres';
  return 'series';
}

const CATEGORY_LABELS: Record<string, string> = {
  animes: 'Animes',
  series: 'Séries',
  films: 'Films',
  autres: 'Autres',
};

/* ------------------------------------------------------------------ */
/* Lecture du userscript                                               */
/* ------------------------------------------------------------------ */

/**
 * Extrait la base de donnees du userscript sans jamais l'executer.
 * On lit le texte et on applique deux expressions regulieres :
 * d'abord les en-tetes de section ("Nom du show": [), puis les entrees.
 */
export function parseUserscript(text: string): Pfp[] {
  const out: Pfp[] = [];
  const seen = new Set<string>();

  // Chaque entree : { name: "...", key: "AVATAR|uuid|locale|pays|showId" }
  const entryRe =
    /\{\s*name:\s*"((?:[^"\\]|\\.)*)"\s*,\s*key:\s*"AVATAR\|([0-9a-f-]{36})\|([a-z-]{2,5})\|([A-Z]{2})\|(\d+)"\s*\}/g;
  // Chaque section : "Nom du show": [
  const sectionRe = /"((?:[^"\\]|\\.)*)"\s*:\s*\[/g;

  // On repere les bornes de section pour attribuer chaque entree a son show.
  const sections: { show: string; at: number }[] = [];
  let sm: RegExpExecArray | null;
  while ((sm = sectionRe.exec(text))) {
    sections.push({ show: sm[1].replace(/\\"/g, '"'), at: sm.index });
  }

  const showAt = (idx: number): string => {
    let found = 'Netflix';
    for (const s of sections) {
      if (s.at <= idx) found = s.show;
      else break;
    }
    return found;
  };

  let m: RegExpExecArray | null;
  while ((m = entryRe.exec(text))) {
    const [, rawName, uuid] = m;
    if (seen.has(uuid)) continue;
    seen.add(uuid);
    const show = showAt(m.index);
    out.push({
      id: `netflix:${uuid}`,
      kind: 'netflix',
      name: rawName.replace(/\\"/g, '"'),
      show,
      url: netflixAvatarUrlV2(uuid),
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Cache + chargement                                                  */
/* ------------------------------------------------------------------ */

const CACHE_KEY = 'netfly.pfp.catalog.v1';
const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 h

interface CacheShape {
  t: number;
  items: Pfp[];
}

function readCache(): Pfp[] | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as CacheShape;
    if (!c || !Array.isArray(c.items) || Date.now() - c.t > CACHE_TTL) return null;
    return c.items;
  } catch {
    return null;
  }
}

function writeCache(items: Pfp[]) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), items } satisfies CacheShape));
  } catch {
    /* quota plein : on se passe du cache */
  }
}

let inFlight: Promise<Pfp[]> | null = null;

/** Charge le catalogue Netflix (cache, puis reseau). Jamais d'exception. */
export async function loadNetflixPfps(): Promise<Pfp[]> {
  const cached = readCache();
  if (cached && cached.length) return cached;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const r = await fetch(USERSCRIPT_URL, {
        cache: 'force-cache',
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) return [];
      const items = parseUserscript(await r.text());
      if (items.length) writeCache(items);
      return items;
    } catch {
      return [];
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

/** Regroupe le catalogue en onglets : Animes, Séries, Films, Autres, Générés. */
export function buildCategories(netflix: Pfp[], seed: string): PfpCategory[] {
  const byCat = new Map<string, Map<string, Pfp[]>>();

  for (const p of netflix) {
    const cat = categorize(p.show);
    if (!byCat.has(cat)) byCat.set(cat, new Map());
    const shows = byCat.get(cat)!;
    if (!shows.has(p.show)) shows.set(p.show, []);
    shows.get(p.show)!.push(p);
  }

  const cats: PfpCategory[] = [];
  for (const key of ['animes', 'series', 'films', 'autres']) {
    const shows = byCat.get(key);
    if (!shows || !shows.size) continue;
    cats.push({
      id: key,
      label: CATEGORY_LABELS[key],
      groups: [...shows.entries()]
        .sort((a, b) => a[0].localeCompare(b[0], 'fr'))
        .map(([show, items]) => ({ show, items })),
    });
  }

  // DiceBear en dernier : toujours present, meme si Netflix n'a rien donne.
  cats.push({
    id: 'generes',
    label: 'Générés',
    groups: [{ show: 'À partir de ton pseudo', items: dicebearPfps(seed) }],
  });

  return cats;
}

/** URL d'affichage d'un avatar enregistre sur un compte. */
export function avatarUrlOf(avatar: { kind?: string; url?: string } | null | undefined, seed: string): string {
  if (avatar && typeof avatar.url === 'string' && /^https:\/\//.test(avatar.url)) return avatar.url;
  return dicebearUrl('bottts-neutral', seed);
}
