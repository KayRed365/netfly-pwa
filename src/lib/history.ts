import type { WatchingItem } from '@/lib/api';
import { readScopedJson, writeScopedJson, removeScoped, SCOPED } from '@/lib/profile-storage';

function read(): WatchingItem[] {
  const v = readScopedJson<WatchingItem[]>(SCOPED.continueWatching, []);
  return Array.isArray(v) ? v : [];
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
