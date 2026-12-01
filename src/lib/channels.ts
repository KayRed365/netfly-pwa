import { getLiveChannels, type Channel, type LiveChannels } from './api';

/**
 * Cache navigateur des chaines live.
 *
 * Regle produit Netfly : on garde la liste dans le navigateur de
 * l'utilisateur pendant 5 h avant reverification, pour ne pas refaire
 * tourner le scraping ni consommer de la bande passante a chaque
 * ouverture de la page Live ou du selecteur de la Watch Party.
 *
 * - < 5 h  : on sert le cache, aucun appel reseau.
 * - > 5 h  : on sert quand meme le cache tout de suite (affichage instantane)
 *            et on revalide en arriere-plan.
 * - > 48 h : cache considere comme perime, on attend le reseau.
 */

const KEY = 'netfly_live_channels_v1';
const FRESH_MS = 5 * 60 * 60 * 1000; // 5 h
const HARD_MS = 48 * 60 * 60 * 1000; // 48 h

interface Stored {
  at: number;
  data: LiveChannels;
}

let memory: Stored | null = null;
let inflight: Promise<LiveChannels> | null = null;

function read(): Stored | null {
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    if (!parsed?.data || !parsed.at) return null;
    memory = parsed;
    return parsed;
  } catch {
    return null;
  }
}

function write(data: LiveChannels) {
  const entry: Stored = { at: Date.now(), data };
  memory = entry;
  try {
    localStorage.setItem(KEY, JSON.stringify(entry));
  } catch {
    // quota depasse : on garde au moins le cache memoire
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
      write(data);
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

/**
 * Recupere les chaines : cache d'abord, reseau seulement si necessaire.
 * `onRevalidated` est appele si une version plus fraiche arrive ensuite.
 */
export async function loadChannels(
  onRevalidated?: (data: LiveChannels) => void
): Promise<ChannelsResult> {
  const cached = read();
  const age = cached ? Date.now() - cached.at : Infinity;

  if (cached && age < FRESH_MS) {
    return { data: cached.data, fromCache: true, ageMs: age };
  }

  if (cached && age < HARD_MS) {
    // On affiche immediatement, on rafraichit sans bloquer l'interface.
    fetchFresh()
      .then((fresh) => onRevalidated?.(fresh))
      .catch(() => undefined);
    return { data: cached.data, fromCache: true, ageMs: age };
  }

  const fresh = await fetchFresh();
  return { data: fresh, fromCache: false, ageMs: 0 };
}

export function clearChannelsCache() {
  memory = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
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
