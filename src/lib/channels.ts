import { getLiveChannels, type Channel, type LiveChannels } from './api';

/**
 * Cache navigateur des chaines live.
 *
 * Regle produit Netfly : la liste reste 5 h dans le navigateur avant
 * reverification, pour ne pas refaire le scraping ni consommer de bande
 * passante a chaque ouverture de Live ou de la Watch Party.
 *
 * Stockage : IndexedDB (pas de limite de 5 Mo, lecture asynchrone qui ne fige
 * pas l'interface). L'ancien cache localStorage depassait le quota avec ~3 000
 * chaines : il n'etait jamais ecrit, d'ou les chargements tres longs.
 *
 * - < 5 h  : cache servi, aucun appel reseau.
 * - 5-48 h : cache servi tout de suite, rafraichi en arriere-plan.
 * - > 48 h : on attend le reseau.
 *
 * `preloadChannels()` est appele au demarrage de l'app : la liste est deja
 * prete quand on ouvre Live ou le selecteur de la Watch Party.
 */

const DB = 'netfly';
const STORE = 'cache';
const KEY = 'live_channels_v2';
const LEGACY_KEY = 'netfly_live_channels_v1';
const FRESH_MS = 5 * 60 * 60 * 1000;
const HARD_MS = 48 * 60 * 60 * 1000;

interface Stored {
  at: number;
  data: LiveChannels;
}

let memory: Stored | null = null;
let inflight: Promise<LiveChannels> | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function read(): Promise<Stored | null> {
  if (memory) return memory;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
      req.onsuccess = () => {
        const value = req.result as Stored | undefined;
        if (value?.data && value.at) {
          memory = value;
          resolve(value);
        } else resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function write(data: LiveChannels) {
  const entry: Stored = { at: Date.now(), data };
  memory = entry;
  try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ }
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(entry, KEY);
  } catch {
    // le cache memoire suffit pour la session
  }
}

/** Normalise la reponse de l'API en une liste plate. */
export function flattenChannels(data: LiveChannels | null | undefined): Channel[] {
  if (!data) return [];
  if (Array.isArray(data)) return data as unknown as Channel[];
  if (Array.isArray(data.all_channels) && data.all_channels.length) return data.all_channels;
  if (data.categories) return Object.values(data.categories).flat() as Channel[];
  return [];
}

function fetchFresh(): Promise<LiveChannels> {
  if (inflight) return inflight;
  inflight = getLiveChannels()
    .then((data) => {
      void write(data);
      return data;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export interface ChannelsResult {
  data: LiveChannels;
  fromCache: boolean;
  ageMs: number;
}

export async function loadChannels(
  onRevalidated?: (data: LiveChannels) => void
): Promise<ChannelsResult> {
  const cached = await read();
  const age = cached ? Date.now() - cached.at : Infinity;

  if (cached && age < FRESH_MS) return { data: cached.data, fromCache: true, ageMs: age };

  if (cached && age < HARD_MS) {
    fetchFresh().then((fresh) => onRevalidated?.(fresh)).catch(() => undefined);
    return { data: cached.data, fromCache: true, ageMs: age };
  }

  const fresh = await fetchFresh();
  return { data: fresh, fromCache: false, ageMs: 0 };
}

/** Prechargement silencieux au demarrage, une fois le reste de la page affiche. */
export function preloadChannels() {
  const run = () => { loadChannels().catch(() => undefined); };
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: object) => void }).requestIdleCallback;
  if (idle) idle(run, { timeout: 4000 });
  else setTimeout(run, 2500);
}

export async function clearChannelsCache() {
  memory = null;
  const db = await openDb();
  try { db?.transaction(STORE, 'readwrite').objectStore(STORE).delete(KEY); } catch { /* ignore */ }
}

/** Code pays d'une chaine, deduit du champ pays ou du prefixe du nom. */
export function countryOf(channel: Channel): string | null {
  const direct = (channel.country_code || '').trim().toUpperCase();
  if (direct.length === 2) return direct;
  const named = (channel.country || '').trim().toUpperCase();
  if (named.length === 2) return named;
  const prefix = (channel.name || '').match(/^\s*([A-Z]{2})\s*[|:-]/);
  if (prefix) return prefix[1];
  return null;
}
