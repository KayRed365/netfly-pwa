/**
 * Client de l'API v2 : le catalogue vient d'IMDb, pas d'un site scrapé.
 *
 * Règle d'architecture : le navigateur ne voit jamais un identifiant IMDb ni
 * une URL de site source. Il ne manipule que des jetons Netfly opaques
 * (`nf_…`), chiffrés et signés par le serveur. Une URL de fiche ressemble donc
 * à `/t/nf_Xb3k…` et ne révèle ni la provenance des métadonnées ni celle des
 * liens de lecture.
 *
 * BFF : les appels partent vers notre propre domaine, `/api/v2/...`. Le serveur
 * (`server.mjs`) ajoute l'en-tête X-API-Key avant de relayer vers l'upstream.
 * Aucune clé n'est exposée au navigateur.
 *
 * Profil Enfant — barrière SERVEUR
 * --------------------------------
 * Avant, le filtrage se faisait ici, après réception : l'affiche d'un film
 * interdit descendait jusqu'au navigateur puis était retirée. L'enfant pouvait
 * donc l'apercevoir. Désormais, trending / charts / search ajoutent
 * `kids=1&max_age=N` quand le profil actif est un profil Enfant : le serveur
 * ne renvoie jamais les titres au-dessus de l'âge (voir modules/kids_gate.py).
 *
 * `filterForKids` reste appliqué en seconde barrière : si l'API répond depuis
 * une version plus ancienne (déploiement en cours), le client filtre quand même.
 * Deux barrières valent mieux qu'une pour un contrôle parental.
 *
 * Cache : la clé inclut les paramètres kids, donc un profil Enfant et un profil
 * adulte ne partagent jamais la même entrée.
 */

import { fixObjectEncoding } from './encoding';
import { cardsAllowedForKid, cardsAllowedForKidPool, filterForKids, kidMaxAge } from './kids-filter';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export interface PosterSet {
  thumb?: string;
  card?: string;
  full?: string;
  original?: string;
}

/** Carte de catalogue : ce qui suffit à dessiner une vignette. */
export interface TitleCard {
  id: string;
  kind: 'movie' | 'series';
  title: string;
  original_title?: string;
  year?: number;
  rank?: number;
  rating?: number;
  vote_count?: number;
  synopsis?: string;
  genres?: string[];
  runtime_minutes?: number;
  subtitle?: string;
  type_label?: string;
  poster?: PosterSet;
}

export interface Person {
  name: string;
  photo?: string | null;
  category?: string;
  role?: string | null;
}

export interface Trailer {
  name?: string;
  hls?: string | null;
  mp4?: string | null;
}

/** Fiche canonique complète. */
export interface TitleDetails extends TitleCard {
  end_year?: number;
  release_date?: string;
  certifications?: string[];
  /** Âge recommandé Common Sense Media (mission P1 : source indépendante,
   *  porté par le serveur quand le profil est restreint ; absent si fiche
   *  CSM inconnue ou amont indisponible — ne bloque jamais). */
  csm_age?: number;
  backdrops?: string[];
  trailer?: Trailer | null;
  cast?: Person[];
  crew?: Person[];
  seasons?: number[];
}

export interface Episode {
  episode: number;
  season: number;
  title?: string;
  synopsis?: string;
  still?: string | null;
  air_date?: string;
  rating?: number;
  runtime_minutes?: number;
  source?: string;
}

export interface SourceLink {
  id?: string;
  provider: string;
  hoster?: string;
  lang?: string;
  confidence?: number;
  season?: number;
}

export interface SourcesResponse {
  count: number;
  sources: SourceLink[];
  status: Record<string, string>;
}

/** Classements IMDb exposés par l'API (page Explorateur). */
export type ChartName =
  | 'popular_movies'
  | 'popular_series'
  | 'top_movies'
  | 'top_series';

/** Rangées Jeunesse : toujours filtrées par l'API, même hors profil Enfant.
 * CHANTIER 5 : ajout de « Disney » (kids_disney) pour que la page d'accueil
 * d'un profil Enfant ne soit jamais vide. */
export type KidsChartName = 'kids_animation' | 'kids_pixar' | 'kids_cartoons' | 'kids_disney';

export const KIDS_ROWS: { name: KidsChartName; label: string }[] = [
  { name: 'kids_animation', label: 'Top Dessins Animés' },
  { name: 'kids_pixar', label: 'Pixar' },
  { name: 'kids_cartoons', label: 'Cartoons' },
  { name: 'kids_disney', label: 'Disney' },
];

const CACHE_KEY = 'netfly_v2_cache_v1';
const MAX_ENTRIES = 160;

interface CacheEntry {
  data: unknown;
  timestamp: number;
}

function loadCache(): Map<string, CacheEntry> {
  try {
    const stored = localStorage.getItem(CACHE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Record<string, unknown>;
      const out: Array<[string, CacheEntry]> = [];
      for (const [k, v] of Object.entries(parsed)) {
        // P0-4 : chaque entrée doit être {data, timestamp} — une entrée
        // déformée (écriture interrompue, quota) est jetée, pas resservie.
        const e = v as { data?: unknown; timestamp?: unknown };
        if (e && typeof e === 'object' && typeof e.timestamp === 'number' && 'data' in e) {
          out.push([k, { data: e.data, timestamp: e.timestamp }]);
        }
      }
      return new Map(out);
    }
  } catch {
    // stockage indisponible ou corrompu : on repart d'un cache vide
  }
  return new Map();
}

let cache = loadCache();

function saveCache() {
  try {
    // On ne conserve que les entrées les plus récentes : le quota localStorage
    // est vite atteint avec des fiches complètes (casting + images).
    const entries = [...cache.entries()]
      .sort((a, b) => b[1].timestamp - a[1].timestamp)
      .slice(0, MAX_ENTRIES);
    cache = new Map(entries);
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // quota dépassé : le cache mémoire suffit pour la session
  }
}

export function clearCatalogCache() {
  cache = new Map();
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Suffixe `&kids=1&max_age=N` quand le profil actif est un profil Enfant.
 * Testable : `kidsParams(10)` renvoie la chaîne sans dépendre du profil.
 */
export function kidsParams(max: number | null): string {
  return max === null ? '' : `&kids=1&max_age=${max}`;
}

// P0-4 (Phase 5.3) — budgets client PAR ROUTE, TOUJOURS PLUS COURTS que le
// serveur (fiche/season 45 s, catalogues 25 s côté BFF) : le client n'attend
// plus une réponse déjà morte côté serveur. Avant : `fetch` SANS timeout —
// la fiche pouvait pendre indéfiniment (« +1 min pour charger les pages »)
// et l'écran restait en chargement sans jamais rendre la main.
function budgetFor(path: string): number {
  if (/\/v2\/title\//.test(path)) return 30_000; // fiche / saison / sources (serveur 45 s)
  return 15_000; // catalogues / recherche (serveur 25 s)
}

/** P0-4 — une entrée de cache abîmée (JSON 200 mais forme inattendue) ne doit
 * JAMAIS être resservie : c'est l'état « page blanche durable » constaté sur
 * Gravity Falls — crash au rendu, re-cache, crash identique au re-entry.
 * Validation minimale par forme attendue, sinon l'entrée est purgeée. */
function cacheLooksSane(path: string, data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  // P0-2 (Phase 5.5) : la forme attendue dépend de la ROUTE — l'ancien check
  // unique {id,title} rejetait les payloads de SAISON ({count,episodes}) →
  // « API v2 réponse invalide » → bannière « Saison annoncée » sur TOUTES les
  // séries en cache-miss (Gravity Falls : 20 épisodes HTTP 200, 0 rendu).
  if (/\/season\/\d+\/available/.test(path)) return true;
  if (/\/season\/\d+/.test(path)) {
    const d = data as { episodes?: unknown };
    return Array.isArray(d.episodes);
  }
  if (/\/v2\/title\//.test(path)) {
    const d = data as { id?: unknown; title?: unknown };
    return typeof d.id === 'string' && typeof d.title === 'string';
  }
  return true;
}

async function get<T>(path: string, ttl: number): Promise<T> {
  const url = `${API_BASE_URL}${path}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.timestamp < ttl) {
    if (cacheLooksSane(path, hit.data)) return hit.data as T;
    cache.delete(url); // entrée corrompue : jamais resservie
    saveCache();
  }

  // Pas d'en-tête X-API-Key ici : le BFF l'ajoute côté serveur.
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(budgetFor(path)) });
  } catch (err) {
    // P0-9 (Phase 5.4) — repli STALE-IF-ERROR : un boot EXE hors-ligne, un
    // Railway qui redémarre ou un réseau 3G qui coupe ne doivent JAMAIS
    // aboutir à « Aucun catalogue » : la dernière copie saine sert de repli.
    const stale = cache.get(url);
    if (stale && cacheLooksSane(path, stale.data)) return stale.data as T;
    throw new Error(`API v2 timeout (${budgetFor(path)} ms) sur ${path}`);
  }
  if (!response.ok) {
    const stale = cache.get(url);
    if (stale && cacheLooksSane(path, stale.data)) return stale.data as T;
    throw new Error(`API v2 ${response.status} sur ${path}`);
  }

  const data = fixObjectEncoding(await response.json()) as T;
  if (!cacheLooksSane(path, data)) {
    // Réponse 200 mais forme invalide : on refuse de la mettre en cache
    // (le crash au rendu ne doit pas se répéter pendant une heure).
    throw new Error(`API v2 réponse invalide sur ${path}`);
  }
  cache.set(url, { data, timestamp: Date.now() });
  saveCache();
  return data;
}

const TTL = {
  trending: 30 * 60 * 1000,
  charts: 60 * 60 * 1000,
  search: 10 * 60 * 1000,
  title: 60 * 60 * 1000,
  season: 60 * 60 * 1000,
  sources: 5 * 60 * 1000,
};

const certsOf = async (id: string) => (await getTitle(id)).certifications;

/** Certifications d'un titre pour le filtrage Enfant des listes (mission P1 :
 *  la rangée « Vous aimerez aussi » est jugée sur la règle Enfant réelle,
 *  plus aucun clic fantôme vers une fiche masquée). */
export const certificationsOf = certsOf;

async function kidSafe<R extends { items: TitleCard[]; count: number; kids?: boolean; name?: string }>(r: R): Promise<R> {
  // Phase 3.3 (QA 2026-12) : le client ne re-filtre PAS à coups d'appels
  // fiche-par-fiche quand le serveur a déjà appliqué sa barrière (echo
  // `kids: true`) : des rafales de requêtes et, au moindre échec, une liste
  // vide (« Aucun résultat ») sur les profils 12/14/16.
  //
  // CHANTIER 3 (recadrage 17/12 — « Death Note dans Les mieux notés ») :
  // l'echo N'EST PLUS CRU AVEUGLÉMENT. Preuve HTTP du 17/12 :
  // `/v2/charts?name=top_series&kids=1&max_age=12` répondait `kids: true` ET
  // contenait « Death Note » (fail-open genre-Animation côté API quand la
  // lecture de la fiche échoue). COUCHE OBLIGATOIRE fail-closed, sans aucun
  // appel réseau : chaque carte est jugée sur ses données propres.
  //
  // CHANTIER 2 (QA 2026-12-17) : le verdict dépend de la RANGÉE. Les rangées
  // CURATÉES kids_* (pool certifié + sections officielles Disney/Pixar/
  // Cartoons) suivent la directive du pool (« US:G/US:PG » + TV, PG-13/TV-14
  // rejetés, `cardsAllowedForKidPool`) : les PG sont le cœur des franchises
  // et la mission exige >= 15 titres par section. Les rangées GÉNÉRALES
  // (trending, top_movies/top_series, search) gardent le verdict strict
  // `cardsAllowedForKid` (marché primaire US→FR <= max_age).
  if (r.kids === true) {
    const max = kidMaxAge();
    const filter = r.name && r.name.startsWith('kids_') ? cardsAllowedForKidPool : cardsAllowedForKid;
    const strict = filter(r.items || [], max);
    return strict.length === (r.items || []).length
      ? r
      : { ...r, items: strict, count: strict.length };
  }
  const items = await filterForKids(r.items || [], certsOf);
  return items === r.items ? r : { ...r, items, count: items.length };
}

/** Classement « du moment » IMDb : popularité réelle, mise à jour quotidienne. */
export async function getTrending(kind: 'movie' | 'series', limit = 24) {
  const max = kidMaxAge();
  return kidSafe(
    await get<{ kind: string; count: number; items: TitleCard[]; kids?: boolean; max_age?: number }>(
      `/v2/trending?kind=${kind}&limit=${limit}${kidsParams(max)}`,
      TTL.trending
    )
  );
}

/** Classement nommé (Explorateur) : populaires ou mieux notés. */
export async function getChart(name: ChartName | KidsChartName, limit = 40) {
  const max = kidMaxAge();
  return kidSafe(
    await get<{ name: string; count: number; items: TitleCard[]; kids?: boolean; max_age?: number }>(
      `/v2/charts?name=${name}&limit=${limit}${kidsParams(max)}`,
      TTL.charts
    )
  );
}

/** Rangée Jeunesse : toujours filtrée côté API, même pour un profil adulte. */
export async function getKidsRow(name: KidsChartName, limit = 24) {
  const r = await get<{ name: string; count: number; items: TitleCard[] }>(
    `/v2/charts?name=${name}&limit=${limit}`,
    TTL.charts
  );
  // CHANTIER 3/5 + CHANTIER 2 (QA 2026-12-17) — couche client OBLIGATOIRE
  // sur les rangées Jeunesse. Verdict POOL (`cardsAllowedForKidPool`) :
  // les rangées curatées suivent la directive « US:G/US:PG + équivalents TV »
  // — PG-13/TV-14/R et codes adultes rejetés — sans exclure les PG (13) qui
  // sont le cœur des franchises Disney/Pixar/Cartoons (Cars, Ratatouille,
  // Coco, Bob l'éponge...). Filtre 100 % statique (certifications portées
  // par la carte) : aucun appel réseau, le verdict ne dépend plus d'une
  // fiche qui répondrait lentement.
  const max = kidMaxAge();
  if (max === null) return r;
  const strict = cardsAllowedForKidPool(r.items || [], max);
  return strict.length === (r.items || []).length
    ? r
    : { ...r, items: strict, count: strict.length };
}

export async function searchTitles(query: string, kind?: 'movie' | 'series') {
  const suffix = kind ? `&kind=${kind}` : '';
  const max = kidMaxAge();
  return kidSafe(
    await get<{ query: string; count: number; items: TitleCard[]; kids?: boolean; max_age?: number }>(
      `/v2/search?q=${encodeURIComponent(query)}${suffix}${kidsParams(max)}`,
      TTL.search
    )
  );
}

export async function getTitle(token: string) {
  return get<TitleDetails>(`/v2/title/${encodeURIComponent(token)}`, TTL.title);
}

export async function getSeason(token: string, season: number) {
  return get<{ season: number; count: number; episodes: Episode[] }>(
    `/v2/title/${encodeURIComponent(token)}/season/${season}`,
    TTL.season
  );
}

export async function getSources(token: string) {
  return get<SourcesResponse>(
    `/v2/title/${encodeURIComponent(token)}/sources`,
    TTL.sources
  );
}

/**
 * Résout un jeton de source en lien réel, au moment du clic uniquement.
 * Jamais mis en cache : ces liens expirent et ne doivent pas rester sur disque.
 */
export async function resolvePlayUrl(sourceToken: string) {
  const response = await fetch(`${API_BASE_URL}/v2/play/${encodeURIComponent(sourceToken)}`);
  if (!response.ok) throw new Error(`Lecture indisponible (${response.status})`);
  return (await response.json()) as { url: string; provider: string };
}

/** Lien interne vers une fiche. Aucune information externe n'y figure. */
export function titleHref(token: string) {
  return `/t/${token}`;
}

/** Meilleure affiche disponible pour une taille d'affichage donnée. */
export function posterFor(
  poster: PosterSet | undefined,
  size: 'thumb' | 'card' | 'full' = 'card'
) {
  if (!poster) return '/placeholder.svg';
  return poster[size] || poster.card || poster.full || poster.original || '/placeholder.svg';
}
