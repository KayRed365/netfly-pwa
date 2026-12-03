import type { TitleCard as Card } from '@/lib/catalog';

/**
 * Recherches récentes : on garde uniquement les titres sur lesquels l'utilisateur a cliqué,
 * avec leur carte complète (affiche, note IMDb, synopsis, genres) pour un affichage identique
 * aux résultats. Le texte tapé n'est jamais enregistré.
 */
const KEY = 'nf_recent_titles_v1';
const MAX = 12;

export function getRecentTitles(): Card[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as Card[]) : [];
    return Array.isArray(list) ? list.filter((c) => c && c.id && c.title) : [];
  } catch {
    return [];
  }
}

export function addRecentTitle(card: Card): Card[] {
  if (!card?.id) return getRecentTitles();
  const next = [card, ...getRecentTitles().filter((c) => c.id !== card.id)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* quota : on ignore */
  }
  return next;
}

export function clearRecentTitles(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
