import type { TitleCard } from '@/lib/catalog';

/**
 * Recherches récentes : uniquement les titres sur lesquels l'utilisateur a
 * réellement cliqué, avec leur carte complète (affiche, note IMDb, synopsis
 * pour le retournement). Les mots tapés ne sont jamais enregistrés.
 */
const KEY = 'nf_recent_titles_v1';
const MAX = 18;

export function getRecentTitles(): TitleCard[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string') : [];
  } catch {
    return [];
  }
}

export function addRecentTitle(item: TitleCard): TitleCard[] {
  const next = [item, ...getRecentTitles().filter((x) => x.id !== item.id)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* stockage plein : on ignore */
  }
  return next;
}

export function removeRecentTitle(id: string): TitleCard[] {
  const next = getRecentTitles().filter((x) => x.id !== id);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

export function clearRecentTitles(): void {
  try {
    localStorage.removeItem(KEY);
    // Ancien historique de frappes (searchHistory) : purgé pour ne plus jamais réapparaître.
    localStorage.removeItem('searchHistory');
  } catch {
    /* ignore */
  }
}
