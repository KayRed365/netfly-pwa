/**
 * Catalogue de photos de profil (PFP), 100 % DiceBear.
 *
 * Pourquoi plus de vignettes Netflix : elles ne sont accessibles qu'à travers
 * l'API GraphQL de netflix.com (session connectée) et appartiennent à
 * Netflix, Inc. (risque de retrait DMCA). Le catalogue est donc entièrement
 * généré par DiceBear (open source, gratuit, SVG).
 *
 * - La liste est construite localement, sans aucun appel réseau.
 * - Chaque avatar est déterministe : même style + même graine = même image.
 * - Les images SVG sont chargées en lazy directement depuis api.dicebear.com :
 *   aucune bande passante côté Netfly.
 */

export type PfpKind = 'character' | 'dicebear';

export interface Pfp {
  id: string;
  kind: PfpKind;
  name: string;
  show: string;
  url: string;
  real?: boolean;
}

export interface PfpCategory {
  id: string;
  label: string;
  groups: { show: string; items: Pfp[] }[];
}

export function dicebearUrl(style: string, seed: string): string {
  const s = encodeURIComponent(seed || 'netfly');
  return `https://api.dicebear.com/9.x/${style}/svg?seed=${s}&backgroundType=gradientLinear&radius=50`;
}

/** Un groupe = un style DiceBear + une liste de graines nommées. */
interface Theme {
  show: string;
  style: string;
  seeds: string[];
}

const HEROES = ['Nova', 'Orion', 'Lyra', 'Atlas', 'Vega', 'Rook', 'Zara', 'Kai', 'Mira', 'Leo', 'Iris', 'Axel'];
const VILLAINS = ['Raven', 'Viper', 'Onyx', 'Shade', 'Hex', 'Morrow', 'Vex', 'Draven', 'Nyx', 'Grim', 'Sable', 'Kane'];
const CLASSIC = ['Charlie', 'Audrey', 'Marlon', 'Grace', 'James', 'Marilyn', 'Humphrey', 'Rita', 'Cary', 'Ingrid', 'Gene', 'Lauren'];
const DRAMA = ['Eleven', 'Walter', 'Jesse', 'Beth', 'Tommy', 'Arya', 'Dustin', 'Nairobi', 'Tokyo', 'Rio', 'Lupin', 'Wednesday'];
const SITCOM = ['Ross', 'Monica', 'Chandler', 'Phoebe', 'Joey', 'Rachel', 'Sheldon', 'Penny', 'Dwight', 'Pam', 'Jim', 'Leslie'];
const DOCS = ['Explorer', 'Ranger', 'Captain', 'Pilot', 'Diver', 'Scout', 'Hunter', 'Nomad', 'Sailor', 'Guide', 'Keeper', 'Seeker'];
const SHONEN = ['Kenji', 'Haru', 'Akira', 'Ren', 'Sora', 'Yuki', 'Daiki', 'Hikaru', 'Taiga', 'Kaito', 'Ryu', 'Shin'];
const SHOJO = ['Sakura', 'Hana', 'Aiko', 'Mei', 'Rin', 'Yume', 'Nanami', 'Asuna', 'Kiko', 'Emi', 'Mika', 'Hinata'];
const MECHA = ['Unit-01', 'Zeta', 'Gundam', 'Titan', 'Omega', 'Proto', 'Strike', 'Valk', 'Core', 'Nexus', 'Aegis', 'Pulse'];
const PIXEL = ['Mario', 'Link', 'Samus', 'Kirby', 'Sonic', 'Pac', 'Zelda', 'Ryu', 'Chun', 'Steve', 'Alex', 'Pikmin'];
const GAMER = ['Ace', 'Blaze', 'Frost', 'Glitch', 'Neon', 'Pixel', 'Rogue', 'Spark', 'Turbo', 'Volt', 'Wraith', 'Zen'];

const CATALOG: { id: string; label: string; themes: Theme[] }[] = [
  {
    id: 'films',
    label: 'Films',
    themes: [
      { show: 'Héros', style: 'adventurer', seeds: HEROES },
      { show: 'Méchants', style: 'adventurer-neutral', seeds: VILLAINS },
      { show: 'Cinéma classique', style: 'notionists', seeds: CLASSIC },
    ],
  },
  {
    id: 'series',
    label: 'Séries',
    themes: [
      { show: 'Drames', style: 'personas', seeds: DRAMA },
      { show: 'Sitcoms', style: 'big-smile', seeds: SITCOM },
      { show: 'Documentaires', style: 'micah', seeds: DOCS },
    ],
  },
  {
    id: 'animes',
    label: 'Animes',
    themes: [
      { show: 'Shōnen', style: 'lorelei', seeds: SHONEN },
      { show: 'Shōjo', style: 'lorelei-neutral', seeds: SHOJO },
      { show: 'Mecha', style: 'bottts', seeds: MECHA },
    ],
  },
  {
    id: 'gaming',
    label: 'Gaming',
    themes: [
      { show: 'Rétro', style: 'pixel-art', seeds: PIXEL },
      { show: 'Esport', style: 'avataaars', seeds: GAMER },
    ],
  },
  {
    id: 'abstrait',
    label: 'Abstrait',
    themes: [
      { show: 'Formes', style: 'shapes', seeds: HEROES },
      { show: 'Anneaux', style: 'rings', seeds: VILLAINS },
      { show: 'Verre', style: 'glass', seeds: CLASSIC },
      { show: 'Emoji', style: 'fun-emoji', seeds: GAMER },
    ],
  },
];

function themeItems(t: Theme): Pfp[] {
  return t.seeds.map((seed) => ({
    id: `dicebear:${t.style}:${seed}`,
    kind: 'dicebear' as const,
    name: seed,
    show: t.show,
    url: dicebearUrl(t.style, seed),
  }));
}

const GENERATED_STYLES = [
  { id: 'adventurer', label: 'Aventurier' },
  { id: 'lorelei', label: 'Anime' },
  { id: 'pixel-art', label: 'Pixel' },
  { id: 'bottts-neutral', label: 'Robot' },
  { id: 'big-smile', label: 'Sourire' },
  { id: 'thumbs', label: 'Pouce' },
  { id: 'shapes', label: 'Formes' },
  { id: 'initials', label: 'Initiales' },
];

/** Avatars générés à partir du pseudo : 8 styles × 3 variantes. */
export function dicebearPfps(seed: string): Pfp[] {
  const base = seed || 'netfly';
  const out: Pfp[] = [];
  for (const st of GENERATED_STYLES) {
    for (const variant of ['', '-2', '-3']) {
      const s = base + variant;
      out.push({
        id: `dicebear:${st.id}:${s}`,
        kind: 'dicebear',
        name: st.label,
        show: 'À partir de ton pseudo',
        url: dicebearUrl(st.id, s),
      });
    }
  }
  return out;
}

/** Plus de catalogue distant : liste vide, gardée pour la compatibilité. */
export async function loadCharacterPfps(): Promise<Pfp[]> {
  return [];
}
export const loadNetflixPfps = loadCharacterPfps;

/** Onglets : Films, Séries, Animes, Gaming, Abstrait, Générés. */
export function buildCategories(_characters: Pfp[], seed: string): PfpCategory[] {
  const cats: PfpCategory[] = CATALOG.map((c) => ({
    id: c.id,
    label: c.label,
    groups: c.themes.map((t) => ({ show: t.show, items: themeItems(t) })),
  }));
  cats.push({
    id: 'generes',
    label: 'Générés',
    groups: [{ show: 'À partir de ton pseudo', items: dicebearPfps(seed) }],
  });
  return cats;
}

/** URL d'affichage d'un avatar enregistré. Un ancien avatar Netflix est remplacé. */
export function avatarUrlOf(
  avatar: { kind?: string; url?: string } | null | undefined,
  seed: string,
): string {
  if (avatar && typeof avatar.url === 'string' && /^https:\/\/api\.dicebear\.com\//.test(avatar.url)) {
    return avatar.url;
  }
  return dicebearUrl('bottts-neutral', seed);
}
