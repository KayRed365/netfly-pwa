import { readScopedJson, writeScopedJson, removeScoped, SCOPED } from './profile-storage';
import { CONTINUE_WATCHING_EVENT, type WatchingItem } from './api';
import type { LiveChannel, LiveProg } from './api-live';

/**
 * Phase 3 — favoris Live + historique des chaînes regardées.
 * Stockage « scoped » par profil (même mécanique que les favoris VOD et
 * « Continuer à regarder ») : automatiquement effacé par clearProfileStorage
 * au changement de profil — le mode Enfant repart de zéro.
 */

const FAV_KEY = 'liveFavorites';
const HIST_KEY = 'liveHistory';
const HIST_MAX = 40;

export interface LiveFav {
  slug: string;
  name: string;
  logo: string;
  category_id?: string;
  at: number;
}

function toFav(c: LiveChannel): LiveFav {
  return { slug: String(c.slug || c.newsid || c.name), name: c.name, logo: c.logo || '', category_id: c.category_id, at: Date.now() };
}

export function readLiveFavs(): LiveFav[] {
  const v = readScopedJson<LiveFav[]>(FAV_KEY, []);
  return Array.isArray(v) ? v : [];
}

export function isLiveFav(slug: string): boolean {
  return readLiveFavs().some((f) => f.slug === slug);
}

/** Bascule le favori ; renvoie le NOUVEL état (true = ajouté). */
export function toggleLiveFav(c: LiveChannel): boolean {
  const cur = readLiveFavs();
  const slug = String(c.slug || c.newsid || c.name);
  const exists = cur.some((f) => f.slug === slug);
  if (exists) {
    writeScopedJson(FAV_KEY, cur.filter((f) => f.slug !== slug));
    return false;
  }
  writeScopedJson(FAV_KEY, [toFav(c), ...cur].slice(0, 60));
  return true;
}

export function clearLiveFavs(): void {
  removeScoped(FAV_KEY);
}

export function readLiveHistory(): LiveFav[] {
  const v = readScopedJson<LiveFav[]>(HIST_KEY, []);
  return Array.isArray(v) ? v : [];
}

/** Ajoute/rafraîchit une chaîne dans l'historique (reprise live : 1er élément). */
export function pushLiveHistory(c: LiveChannel): LiveFav[] {
  const slug = String(c.slug || c.newsid || c.name);
  const cur = readLiveHistory().filter((f) => f.slug !== slug);
  const next = [toFav(c), ...cur].slice(0, HIST_MAX);
  writeScopedJson(HIST_KEY, next);
  return next;
}

export function clearLiveHistory(): void {
  removeScoped(HIST_KEY);
}

/**
 * Affinité de catégories dérivée de l'historique (poids = nb de vues),
 * envoyée au BFF pour la rangée « Pour vous » — aucun titre précis ne
 * transite : uniquement des libellés de catégorie agrégés.
 */
export function liveTasteCats(): string[] {
  const counts = new Map<string, number>();
  for (const h of readLiveHistory()) {
    const key = (h.category_id || '').trim();
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([k, n]) => `${k}:${n}`);
}

/**
 * Phase 3.1 (Bloc A.3) — « Continuer à regarder » inclut les chaînes TV :
 * MÊME mécanique que le VOD (même clé SCOPED.continueWatching, même carte,
 * même tri par dernière lecture). Écrite à l'ouverture de la lecture, avec le
 * programme en cours comme « épisode » et sa progression réelle. Les entrées
 * live restent LOCALES au profil (aucune écriture Supabase : le schéma distant
 * ne porte que movie/series — le nuage VOD est inchangé, non-régression).
 */
export function upsertLiveContinue(c: LiveChannel, prog: Pick<LiveProg, 'start' | 'stop' | 'title' | 'icon' | 'progress_pct'> | null): void {
  try {
    if (!prog || !prog.stop || prog.stop <= prog.start) return;
    const slug = String(c.slug || c.newsid || c.name);
    const url = `/live/${slug}`;
    const cur = readScopedJson<WatchingItem[]>(SCOPED.continueWatching, []);
    const rest = Array.isArray(cur) ? cur.filter((i) => i.url !== url) : [];
    const nowSec = Math.floor(Date.now() / 1000);
    const item: WatchingItem = {
      type: 'live',
      url,
      title: c.name,
      cover: prog.icon || c.logo || '',
      progress: Math.min(100, Math.max(1, prog.progress_pct ?? Math.round(((nowSec - prog.start) / (prog.stop - prog.start)) * 100))),
      currentTime: Math.max(0, nowSec - prog.start),
      duration: prog.stop - prog.start,
      lastWatched: Date.now(),
      episodeInfo: prog.title,
    };
    writeScopedJson(SCOPED.continueWatching, [item, ...rest].slice(0, 40));
    // Même événement que saveProgress : la rangée se re-trie à l'instant.
    try { window.dispatchEvent(new CustomEvent(CONTINUE_WATCHING_EVENT)); } catch { /* SSR */ }
  } catch { /* stockage indisponible (navigation privée) : jamais bloquant */ }
}
