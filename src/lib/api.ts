import { fixObjectEncoding } from './encoding';
import { security } from './security';

const API_BASE_URL = 'https://netfly-api.onrender.com';
const API_KEY = 'netfly$404#581919';

// Cache persistant avec localStorage
const CACHE_KEY = 'netfly_api_cache_v3';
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
  } catch (e) {
    console.warn('Failed to load cache from localStorage:', e);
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
  } catch (e) {
    console.warn('Failed to save cache to localStorage:', e);
  }
}

// Nettoyer les entrées expirées périodiquement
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

// Cache mémoire initialisé depuis localStorage
let memoryCache = getStorageCache();

// Nettoyer le cache au démarrage (entrées > 1 heure)
cleanExpiredCache(memoryCache, 60 * 60 * 1000);

async function cachedFetch<T>(url: string, ttl: number): Promise<T> {
  const cached = memoryCache.get(url);
  if (cached && Date.now() - cached.timestamp < ttl) {
    return cached.data as T;
  }

  // Use Proxy to hide the URL in network tab
  // REVERTED TEMPORARILY: Proxy causing issues in dev/deployment. Back to direct.
  const useProxy = false;

  let response;

  if (useProxy && url.includes(API_BASE_URL)) {
    // Proxy call
    response = await fetch('/api/proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: url }),
    });
  } else {
    // Direct call (fallback or non-API)
    console.log('Fetching Direct:', url);
    response = await fetch(url, {
      headers: { 'X-API-Key': API_KEY },
    });
  }

  if (!response.ok) {
    throw new Error(`API Error: ${response.status}`);
  }

  const data = await response.json();
  const fixedData = fixObjectEncoding(data);
  memoryCache.set(url, { data: fixedData, timestamp: Date.now() });
  saveStorageCache(memoryCache);
  return fixedData;
}

// Fonction pour vider le cache si besoin
export function clearApiCache() {
  memoryCache = new Map();
  localStorage.removeItem(CACHE_KEY);
}

// Types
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
  seasons_count: number;
  total_episodes: number;
  seasons: SeriesSeason[];
}

export interface Channel {
  name: string;
  url: string;
  newsid: string;
  logo: string;
  category: string;
  player_url: string;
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

// API Functions
export async function searchMovies(query: string, limit = 100) {
  // Clean query: remove "- saison X", "- episode X", etc.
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
  // Clean query: remove "- saison X", "- episode X", etc.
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

export async function getSeriesDetails(name: string, maxSeasons = 100) {
  return cachedFetch<SeriesDetails>(
    `${API_BASE_URL}/series/details?q=${encodeURIComponent(name)}&max_seasons=${maxSeasons}`,
    CACHE_TTL.details
  );
}

export async function getLiveChannels() {
  return cachedFetch<LiveChannels>(
    `${API_BASE_URL}/live/channels`,
    CACHE_TTL.live
  );
}

// Local Storage helpers
export interface WatchingItem {
  type: 'movie' | 'series';
  url: string;
  title: string;
  cover: string;
  progress: number; // Percentage 0-100
  currentTime?: number; // Seconds watched
  duration?: number; // Total duration in seconds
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

  // Calculate progress if we have currentTime and duration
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

// Update progress with currentTime tracking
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

// Remove from continue watching (e.g., when finished)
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
