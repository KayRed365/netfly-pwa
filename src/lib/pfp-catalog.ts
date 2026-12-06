/**
 * Catalogue de photos de profil (PFP).
 *
 * D'ou viennent les avatars :
 *
 * 1. La LISTE vient du userscript `Angel2mp3/Bring-Back-Netflix-Icons` :
 *    985 personnages repartis sur 103 series et categories. On ne telecharge
 *    que le fichier .js (du texte), jamais d'image, et on ne l'execute jamais.
 *
 *    Format d'une entree :
 *      { name: "Jinx", key: "AVATAR|b3fa5441-dc7e-11ec-9ee4-0abe5493b5e9|en|NZ|81435684" }
 *    soit AVATAR|<uuid>|<locale>|<pays>|<showId>.
 *
 * 2. Le VISUEL vient de DiceBear, une API open source gratuite.
 *
 *    Pourquoi pas les vraies vignettes Netflix : leurs URL de CDN sont signees
 *    et liees a une session Netflix. Depuis un site tiers elles repondent 403,
 *    ce qui donnerait une grille de carres casses. On garde donc le nom du
 *    personnage et sa serie, et on genere un visuel stable a partir du nom :
 *    "Jinx" aura toujours le meme avatar, sur tous les appareils.
 *
 * Aucune image n'est hebergee ni relayee par nos serveurs : le navigateur
 * appelle DiceBear directement. Bande passante Netfly : zero.
 *
 * La liste est mise en cache 24 h dans localStorage.
 */

export type PfpKind = 'character' | 'dicebear';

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

/** Styles utilises pour les personnages : ils evoquent un visage ou une figure. */
const CHARACTER_STYLES = ['bottts-neutral', 'fun-emoji', 'thumbs', 'shapes', 'rings'];

export function dicebearUrl(style: string, seed: string): string {
  const s = encodeURIComponent(seed || 'netfly');
  return `https://api.dicebear.com/9.x/${style}/svg?seed=${s}&backgroundType=gradientLinear&radius=50`;
}

/** Hash stable (FNV-1a) : le meme nom donne toujours le meme style. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Avatar d'un personnage : deterministe, identique sur tous les appareils. */
function characterUrl(name: string, show: string): string {
  const seed = `${show}:${name}`;
  const style = CHARACTER_STYLES[hash(seed) % CHARACTER_STYLES.length];
  return dicebearUrl(style, seed);
}

/** Avatars generes a partir du pseudo : toujours disponibles. */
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
  'one piece', 'aggretsuko', 'b: the beginning', 'cowboy bebop',
  'castlevania', 'pokémon', 'pokemon', 'sonic', 'voltron', 'she-ra',
  'dragon prince', 'my little pony', 'transformers', 'kpop demon hunters',
  'maya and the three', 'super monsters', 'shaun the sheep', 'carmen sandiego',
  'disenchantment', 'bojack', 'big mouth', 'captain underpants',
  'gabby', 'storybots', 'spirit riding', 'true and the rainbow',
  'jurassic world: chaos theory', 'asterix', 'arcane', 'avatar: the last airbender',
  'dark crystal', 'bubble',
];

const MOVIE_HINTS = [
  'bright', 'vivo', 'leo', 'over the moon', 'the sea beast', 'frankenstein',
  'christmas chronicles', 'spy kids', 'caramelo',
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
 * Extrait la liste du userscript SANS jamais l'executer : on lit le texte et
 * on applique deux expressions regulieres, d'abord les en-tetes de section
 * ("Nom du show": [), puis les entrees.
 */
export function parseUserscript(text: string): Pfp[] {
  const out: Pfp[] = [];
  const seen = new Set<string>();

  // Chaque entree : { name: "...", key: "AVATAR|uuid|locale|pays|showId" }
  const entryRe =
    /\{\s*name:\s*"((?:[^"\\]|\\.)*)"\s*,\s*key:\s*"AVATAR\|([0-9a-f-]{36})\|([a-zA-Z-]{2,5})\|([A-Z]{2})\|(\d+)"\s*\}/g;
  // Chaque section : "Nom du show": [
  const sectionRe = /"((?:[^"\\]|\\.)*)"\s*:\s*\[/g;

  // Bornes de section, pour rattacher chaque entree a son show.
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
    const name = rawName.replace(/\\"/g, '"');
    out.push({
      // L'UUID d'origine reste dans l'id : si un proxy d'images devient
      // possible un jour, on pourra afficher la vraie vignette sans migration.
      id: `character:${uuid}`,
      kind: 'character',
      name,
      show,
      url: characterUrl(name, show),
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Cache + chargement                                                  */
/* ------------------------------------------------------------------ */

const CACHE_KEY = 'netfly.pfp.catalog.v2';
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

/** Charge la liste des personnages (cache, puis reseau). Jamais d'exception. */
export async function loadCharacterPfps(): Promise<Pfp[]> {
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
export function buildCategories(characters: Pfp[], seed: string): PfpCategory[] {
  const byCat = new Map<string, Map<string, Pfp[]>>();

  for (const p of characters) {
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

  // DiceBear en dernier : toujours present, meme si la liste n'a rien donne.
  cats.push({
    id: 'generes',
    label: 'Générés',
    groups: [{ show: 'À partir de ton pseudo', items: dicebearPfps(seed) }],
  });

  return cats;
}

/** URL d'affichage d'un avatar enregistre sur un compte. */
export function avatarUrlOf(
  avatar: { kind?: string; url?: string } | null | undefined,
  seed: string,
): string {
  if (avatar && typeof avatar.url === 'string' && /^https:\/\//.test(avatar.url)) return avatar.url;
  return dicebearUrl('bottts-neutral', seed);
}
