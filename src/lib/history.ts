import type { WatchingItem } from '@/lib/api';
import { readScopedJson, writeScopedJson, removeScoped, SCOPED } from '@/lib/profile-storage';

function read(): WatchingItem[] {
  const v = readScopedJson<WatchingItem[]>(SCOPED.continueWatching, []);
  return Array.isArray(v) ? v : [];
}

/** Historique de reprise du profil actif (cache local instantané). */
export function readHistory(): WatchingItem[] {
  return read();
}

/** Retire un titre de « Continuer à regarder » du profil actif. */
export function removeFromHistory(url: string): WatchingItem[] {
  const next = read().filter((i) => i.url !== url);
  writeScopedJson(SCOPED.continueWatching, next);
  return next;
}

/** Vide uniquement l'historique de reprise du profil actif. */
export function clearHistory(): void {
  removeScoped(SCOPED.continueWatching);
}

/**
 * BUG 1.3 (QA 2026-12) : fusionne la liste distante (Supabase) dans le cache
 * local du profil. Le nuage est la SOURCE DE VÉRITÉ — l'EXE qui démarre doit
 * voir ce qui a été vu sur la PWA, et inversement. Les entrées purement
 * locales absentes du nuage (hors-ligne, écriture en attente) sont conservées
 * en repli ; le résultat est écrit dans le cache et trié par dernière
 * lecture décroissante.
 */
export function mergeHistory(remote: WatchingItem[]): WatchingItem[] {
  const local = read();
  const seen = new Set(remote.map((i) => i.url));
  const merged = [...remote, ...local.filter((i) => !seen.has(i.url))].sort(
    (a, b) => (b.lastWatched || 0) - (a.lastWatched || 0),
  );
  writeScopedJson(SCOPED.continueWatching, merged);
  return merged;
}
