/**
 * Client de l'API v2 : le catalogue vient d'IMDb, pas d'un site scrapé.
 *
 * Règle d'architecture : le navigateur ne voit jamais un identifiant IMDb ni
 * une URL de site source. Il ne manipule que des jetons Netfly opaques
 * (`nf_…`), chiffrés et signés par le serveur. Une URL de fiche ressemble donc
 * à `/t/nf_Xb3k…` et ne révèle ni la provenance des métadonnées ni celle des
 * liens de lecture.
 */

import { fixObjectEncoding } from './encoding';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const API_KEY = import.meta.env.VITE_API_KEY || '';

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

const CACHE_KEY = 'netfly_v2_cache_v1';
const MAX_ENTRIES = 160;

interface CacheEntry {
  data: unknown;
  timestamp: number;
}

function loadCache(): Map<string, CacheEntry> {
  try {
    const stored = localStorage.getItem(CACHE_KEY);
    if (stored) return new Map(Object.entries(JSON.parse(stored)));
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

async function get<T>(path: string, ttl: number): Promise<T> {
  if (!API_BASE_URL || !API_KEY) {
    throw new Error('API non configurée (VITE_API_BASE_URL / VITE_API_KEY)');
  }

  const url = `${API_BASE_URL}${path}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.timestamp < ttl) return hit.data as T;

  const response = await fetch(url, { headers: { 'X-API-Key': API_KEY } });
  if (!response.ok) {
    throw new Error(`API v2 ${response.status} sur ${path}`);
  }

  const data = fixObjectEncoding(await response.json()) as T;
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

/** Classement « du moment » IMDb : popularité réelle, mise à jour quotidienne. */
export async function getTrending(kind: 'movie' | 'series', limit = 24) {
  return get<{ kind: string; count: number; items: TitleCard[] }>(
    `/v2/trending?kind=${kind}&limit=${limit}`,
    TTL.trending
  );
}

/** Classement nommé (Explorateur) : populaires ou mieux notés. */
export async function getChart(name: ChartName, limit = 40) {
  return get<{ name: string; count: number; items: TitleCard[] }>(
    `/v2/charts?name=${name}&limit=${limit}`,
    TTL.charts
  );
}

export async function searchTitles(query: string, kind?: 'movie' | 'series') {
  const suffix = kind ? `&kind=${kind}` : '';
  return get<{ query: string; count: number; items: TitleCard[] }>(
    `/v2/search?q=${encodeURIComponent(query)}${suffix}`,
    TTL.search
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
  if (!API_BASE_URL || !API_KEY) throw new Error('API non configurée');
  const response = await fetch(
    `${API_BASE_URL}/v2/play/${encodeURIComponent(sourceToken)}`,
    { headers: { 'X-API-Key': API_KEY } }
  );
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
