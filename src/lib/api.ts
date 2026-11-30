import { fixObjectEncoding } from './encoding';
import { security } from './security';

// Configuration build-time (Vite). ATTENTION : toute variable VITE_* finit dans le JavaScript livré
// au navigateur, elle n'est donc PAS secrète. Sprint 1 remplacera cet appel direct par un BFF
// (backend-for-frontend) qui détiendra la clé côté serveur. En attendant, plus aucune valeur
// n'est écrite en dur ici : sans configuration, l'application signale l'erreur au lieu d'utiliser
// une clé connue de tous.
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const API_KEY = import.meta.env.VITE_API_KEY || '';

if (!API_BASE_URL || !API_KEY) {
  console.error('[netfly] VITE_API_BASE_URL ou VITE_API_KEY manquante au build : les appels API échoueront.');
}

const CACHE_KEY = 'netfly_api_cache_v5';
const CACHE_TTL = {
  movies: 5 * 60 * 1000,
  series: 5 * 60 * 1000,
  live: 30 * 60 * 1000,
  details: 10 * 60 * 1000,
  search: 2 * 60 * 1000,
};

interface CacheEntry {
  data: unknown;
  timestamp: number;
}

function getStorageCache(): Map<string, CacheEntry> {
  try {
    const stored = localStorage.getItem(CACHE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      return new Map(Object.entries(parsed));
    }
  } catch {
    // ignore
  }
  return new Map();
}

function saveStorageCache(cache: Map<string, CacheEntry>) {
  try {
    const obj: Record<string, CacheEntry> = {};
    cache.forEach((value, key) => {
      obj[key] = value;
    });
    localStorage.setItem(CACHE_KEY, JSON.stringify(obj));
  } catch {
    // ignore
  }
}

function cleanExpiredCache(cache: Map<string, CacheEntry>, maxTTL: number) {
  const now = Date.now();
  let hasChanges = false;
  cache.forEach((entry, key) => {
    if (now - entry.timestamp > maxTTL) {
      cache.delete(key);
      hasChanges = true;
    }
  });
  if (hasChanges) {
    saveStorageCache(cache);
  }
}

let memoryCache = getStorageCache();

cleanExpiredCache(memoryCache, 60 * 60 * 1000);

// Les favoris / "continuer à regarder" enregistrés avec une ancienne URL
// (ancien format) ne pointent plus vers le bon contenu : on les retire une seule fois.
(function migrateLegacyStorage() {
  try {
    if (localStorage.getItem('netfly_migrated_v2')) return;
    for (const key of ['continueWatching', 'favorites']) {
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      localStorage.setItem(
        key,
        JSON.stringify(list.filter((i: any) => !String(i.url || '').includes('french-stream')))
      );
    }
    localStorage.setItem('netfly_migrated_v2', '1');
  } catch {
    // ignore
  }
})();

async function cachedFetch<T>(url: string, ttl: number): Promise<T> {
  const cached = memoryCache.get(url);
  if (cached && Date.now() - cached.timestamp < ttl) {
    return cached.data as T;
  }

  if (!API_BASE_URL || !API_KEY) {
    throw new Error('API non configurée (VITE_API_BASE_URL / VITE_API_KEY)');
  }

  const response = await fetch(url, {
    headers: { 'X-API-Key': API_KEY },
  });

  if (!response.ok) {
    throw new Error(`API Error: ${response.status}`);
  }

  const data = await response.json();
  const fixedData = fixObjectEncoding(data);
  memoryCache.set(url, { data: fixedData, timestamp: Date.now() });
  saveStorageCache(memoryCache);
  return fixedData;
}

export function clearApiCache() {
  memoryCache = new Map();
  localStorage.removeItem(CACHE_KEY);
}

export interface Movie {
  id: string;
  title: string;
  url: string;
  cover: string;
  quality?: string;
  version?: string;
  trailer?: string;
  description?: string;
  vote_count?: number;
  likes?: number;
  rating?: number;
  displayed_score?: string;
}

export interface MovieDetails {
  title: string;
  year?: string;
  description: string;
  cover: string;
  trailer?: string;
  rating?: number;
  vote_count?: number;
  likes?: number;
  details: {
    genres?: string[];
    duration?: string;
    quality?: string;
    language?: string;
    director?: string;
    budget?: string;
  };
  cast: Array<{ name: string; character: string; image: string }>;
  streaming: Array<{ url: string; player: string; version: string }>;
  downloads: Array<{ url: string; quality: string }>;
  comments: Array<{ author: string; text: string; date?: string }>;
}

export interface Series {
  id: string;
  title: string;
  url: string;
  cover: string;
  version?: string;
  trailer?: string;
  description?: string;
  episodes?: { current: number; total: number };
  vote_count?: number;
  likes?: number;
  rating?: number;
}

export interface SeriesEpisode {
  episode_number: number;
  title: string;
  synopsis?: string;
  poster?: string;
  version?: string;
  lazy?: boolean;
  streaming_vf: Array<{ player: string; url: string }>;
  streaming_vo: Array<{ player: string; url: string }>;
  streaming_vostfr: Array<{ player: string; url: string }>;
  downloads: Array<{ quality: string; type?: string; url: string }>;
}

export interface SeriesSeason {
  title: string;
  season_number: number;
  cover: string;
  description?: string;
  trailer?: string;
  rating?: number;
  likes?: number;
  vote_count?: number;
  year?: string;
  url?: string;
  episode_count: number;
  details?: {
    certification?: string;
    duration?: string;
  };
  cast: Array<{ name: string; character: string; image?: string }>;
  episodes: SeriesEpisode[];
}

export interface SeriesDetails {
  series_name: string;
  tmdb?: string;
  seasons_count: number;
  total_episodes: number;
  seasons: SeriesSeason[];
}

export interface EpisodeStreams {
  streaming_vf: Array<{ player: string; url: string }>;
  streaming_vo: Array<{ player: string; url: string }>;
  streaming_vostfr: Array<{ player: string; url: string }>;
  downloads: Array<{ quality: string; type?: string; url: string }>;
}

export interface Channel {
  name: string;
  url: string;
  newsid: string;
  logo: string;
  category: string;
  player_url: string;
  // Champs additionnels (optionnels pour rester compatible avec un backend
  // qui ne les renverrait pas encore) : pays/drapeau + qualité par chaîne.
  category_id?: string;
  country?: string | null;
  country_code?: string | null;
  quality?: string;
  live?: boolean;
}

export interface LiveChannels {
  total: number;
  categories: Record<string, Channel[]>;
  all_channels: Channel[];
}

export interface SearchResult {
  title: string;
  url: string;
  image: string;
  season_number?: number;
}

export async function searchMovies(query: string, limit = 100) {
  const cleanQuery = query
    .replace(/-\s*saison\s*\d+/gi, '')
    .replace(/-\s*episode\s*\d+/gi, '')
    .replace(/saison\s*\d+/gi, '')
    .trim();

  return cachedFetch<{ query: string; count: number; results: SearchResult[] }>(
    `${API_BASE_URL}/search/movies?q=${encodeURIComponent(cleanQuery)}&limit=${limit}`,
    CACHE_TTL.search
  );
}

export async function searchSeries(query: string, limit = 100) {
  const cleanQuery = query
    .replace(/-\s*saison\s*\d+/gi, '')
    .replace(/-\s*episode\s*\d+/gi, '')
    .replace(/saison\s*\d+/gi, '')
    .trim();

  return cachedFetch<{ query: string; count: number; results: SearchResult[] }>(
    `${API_BASE_URL}/search/series?q=${encodeURIComponent(cleanQuery)}&limit=${limit}`,
    CACHE_TTL.search
  );
}

export async function getTopMovies(page = 1) {
  return cachedFetch<{ page: number; count: number; movies: Movie[] }>(
    `${API_BASE_URL}/movies/top?page=${page}`,
    CACHE_TTL.movies
  );
}

export async function getTopSeries(page = 1) {
  return cachedFetch<{ page: number; count: number; series: Series[] }>(
    `${API_BASE_URL}/series/top?page=${page}`,
    CACHE_TTL.series
  );
}

export async function getMovieDetails(url: string) {
  return cachedFetch<MovieDetails>(
    `${API_BASE_URL}/movies/details?url=${encodeURIComponent(url)}`,
    CACHE_TTL.details
  );
}

// resolve=0 : les épisodes arrivent sans liens (rapide), les liens sont chargés au clic
// avec getEpisodeStreams().
export async function getSeriesDetails(name: string, maxSeasons = 100) {
  return cachedFetch<SeriesDetails>(
    `${API_BASE_URL}/series/details?q=${encodeURIComponent(name)}&max_seasons=${maxSeasons}&resolve=0`,
    CACHE_TTL.details
  );
}

export async function getEpisodeStreams(tmdb: string, season: number, episode: number) {
  return cachedFetch<EpisodeStreams>(
    `${API_BASE_URL}/series/episode?tmdb=${encodeURIComponent(tmdb)}&sa=${season}&epi=${episode}`,
    2 * 60 * 1000
  );
}

export async function getLiveChannels() {
  return cachedFetch<LiveChannels>(
    `${API_BASE_URL}/live/channels`,
    CACHE_TTL.live
  );
}

export interface WatchingItem {
  type: 'movie' | 'series';
  url: string;
  title: string;
  cover: string;
  progress: number;
  currentTime?: number;
  duration?: number;
  lastWatched: number;
  episodeInfo?: string;
}

export function getContinueWatching(): WatchingItem[] {
  try {
    return JSON.parse(localStorage.getItem('continueWatching') || '[]');
  } catch {
    return [];
  }
}

export function saveProgress(item: Omit<WatchingItem, 'lastWatched'>) {
  const continueWatching = getContinueWatching();
  const existing = continueWatching.findIndex((i) => i.url === item.url);

  let progress = item.progress;
  if (item.currentTime && item.duration && item.duration > 0) {
    progress = Math.min(100, Math.round((item.currentTime / item.duration) * 100));
  }

  const updatedItem = { ...item, progress, lastWatched: Date.now() };

  if (existing > -1) {
    continueWatching[existing] = updatedItem;
  } else {
    continueWatching.unshift(updatedItem);
  }

  localStorage.setItem('continueWatching', JSON.stringify(continueWatching.slice(0, 20)));
}

export function updateWatchProgress(url: string, currentTime: number, duration: number) {
  const continueWatching = getContinueWatching();
  const existing = continueWatching.findIndex((i) => i.url === url);

  if (existing > -1) {
    const progress = duration > 0 ? Math.min(100, Math.round((currentTime / duration) * 100)) : 0;
    continueWatching[existing] = {
      ...continueWatching[existing],
      progress,
      currentTime,
      duration,
      lastWatched: Date.now(),
    };
    localStorage.setItem('continueWatching', JSON.stringify(continueWatching));
  }
}

export function removeFromContinueWatching(url: string) {
  const continueWatching = getContinueWatching().filter((i) => i.url !== url);
  localStorage.setItem('continueWatching', JSON.stringify(continueWatching));
}

export interface FavoriteItem {
  type: 'movie' | 'series';
  url: string;
  title: string;
  cover: string;
  addedAt: number;
}

export function getFavorites(): FavoriteItem[] {
  try {
    return JSON.parse(localStorage.getItem('favorites') || '[]');
  } catch {
    return [];
  }
}

export function toggleFavorite(item: Omit<FavoriteItem, 'addedAt'>): boolean {
  const favorites = getFavorites();
  const index = favorites.findIndex((i) => i.url === item.url);

  if (index > -1) {
    favorites.splice(index, 1);
    localStorage.setItem('favorites', JSON.stringify(favorites));
    return false;
  } else {
    favorites.push({ ...item, addedAt: Date.now() });
    localStorage.setItem('favorites', JSON.stringify(favorites));
    return true;
  }
}

export function isFavorite(url: string): boolean {
  return getFavorites().some((i) => i.url === url);
}

export function getSearchHistory(): string[] {
  try {
    return JSON.parse(localStorage.getItem('searchHistory') || '[]');
  } catch {
    return [];
  }
}

export function saveSearchHistory(query: string) {
  const history = getSearchHistory().filter((q) => q !== query);
  history.unshift(query);
  localStorage.setItem('searchHistory', JSON.stringify(history.slice(0, 10)));
}

export function clearSearchHistory() {
  localStorage.removeItem('searchHistory');
}
