import { getLiveChannels, type Channel, type LiveChannels } from './api';

/**
 * Cache des chaines live, partage par la page Live TV et le selecteur de la
 * Watch Party.
 *
 * Pourquoi : la playlist fait ~3000 chaines. La recharger a chaque ouverture
 * d'un ecran coute de la bande passante au serveur ET fait attendre
 * l'utilisateur plusieurs secondes (c'est ce qui rendait le selecteur de la
 * Watch Party interminable). On garde donc la liste dans le navigateur
 * pendant 5 h avant re-verification, conformement a la logique Netfly.
 *
 * Trois niveaux :
 *  1. memoire du module   -> instantane dans la meme session ;
 *  2. localStorage (5 h)  -> instantane apres un rechargement de page ;
 *  3. reseau              -> une seule requete, meme si plusieurs composants
 *                            la demandent en meme temps (deduplication).
 */

const CACHE_KEY = 'netfly_live_cache_v1';
const TTL_MS = 5 * 60 * 60 * 1000; // 5 heures

interface CachedPayload {
  at: number;
  data: LiveChannels;
}

let memoryCache: LiveChannels | null = null;
let memoryAt = 0;
let inflight: Promise<LiveChannels> | null = null;

function readStorage(): LiveChannels | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPayload;
    if (!parsed || typeof parsed.at !== 'number' || !parsed.data) return null;
    if (Date.now() - parsed.at > TTL_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeStorage(data: LiveChannels) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // quota depasse : on garde au moins le cache memoire
  }
}

/** Liste a plat, quelle que soit la forme renvoyee par l'API. */
export function flattenChannels(data: LiveChannels | null | undefined): Channel[] {
  if (!data) return [];
  const direct = (data as unknown as { all_channels?: Channel[] }).all_channels;
  if (Array.isArray(direct) && direct.length) return direct;

  const categories = (data as unknown as { categories?: Record<string, Channel[]> }).categories;
  if (categories && typeof categories === 'object') {
    const out: Channel[] = [];
    for (const list of Object.values(categories)) {
      if (Array.isArray(list)) out.push(...list);
    }
    return out;
  }
  return [];
}

/** Donnees deja disponibles sans aucune attente (memoire puis localStorage). */
export function peekLiveChannels(): LiveChannels | null {
  if (memoryCache && Date.now() - memoryAt <= TTL_MS) return memoryCache;
  const stored = readStorage();
  if (stored) {
    memoryCache = stored;
    memoryAt = Date.now();
    return stored;
  }
  return null;
}

/**
 * Charge les chaines : cache si frais, sinon reseau. `force` ignore le cache
 * (bouton "Actualiser").
 */
export async function loadLiveChannels(force = false): Promise<LiveChannels> {
  if (!force) {
    const cached = peekLiveChannels();
    if (cached) return cached;
  }
  if (inflight) return inflight;

  inflight = getLiveChannels()
    .then((data) => {
      memoryCache = data;
      memoryAt = Date.now();
      writeStorage(data);
      return data;
    })
    .finally(() => {
      inflight = null;
    });

  return inflight;
}

/** Age du cache en minutes, pour afficher "mis a jour il y a X min". */
export function liveCacheAgeMinutes(): number | null {
  const base = memoryCache ? memoryAt : null;
  if (base) return Math.round((Date.now() - base) / 60000);
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPayload;
    return Math.round((Date.now() - parsed.at) / 60000);
  } catch {
    return null;
  }
}
