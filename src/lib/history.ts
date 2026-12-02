import type { WatchingItem } from '@/lib/api';

/** Même clé que getContinueWatching / saveProgress dans api.ts. */
const KEY = 'continueWatching';

function read(): WatchingItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Retire un titre de « Continuer à regarder » et renvoie la liste à jour. */
export function removeFromHistory(url: string): WatchingItem[] {
  const next = read().filter((i) => i.url !== url);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* stockage plein ou bloqué : on garde l'état en mémoire */
  }
  return next;
}

/** Vide tout l'historique de reprise. */
export function clearHistory(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
