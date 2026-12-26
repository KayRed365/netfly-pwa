import type { TitleCard as Card } from '@/lib/catalog';
import { readScopedJson, writeScopedJson, removeScoped, SCOPED } from '@/lib/profile-storage';

/**
 * Recherches recentes du profil actif : on garde uniquement les titres sur
 * lesquels l'utilisateur a clique, avec leur carte complete. Le texte tape
 * n'est jamais enregistre.
 */
const MAX = 12;

export function getRecentTitles(): Card[] {
  const list = readScopedJson<Card[]>(SCOPED.recentTitles, []);
  return Array.isArray(list) ? list.filter((c) => c && c.id && c.title) : [];
}

export function addRecentTitle(card: Card): Card[] {
  if (!card?.id) return getRecentTitles();
  const next = [card, ...getRecentTitles().filter((c) => c.id !== card.id)].slice(0, MAX);
  writeScopedJson(SCOPED.recentTitles, next);
  return next;
}

/** P1-13 (Phase 5.5) : supprimer UNE entrée de l'historique (scopé profil). */
export function removeRecentTitle(id: string): Card[] {
  const next = getRecentTitles().filter((c) => c.id !== id);
  writeScopedJson(SCOPED.recentTitles, next);
  return next;
}

export function clearRecentTitles(): void {
  removeScoped(SCOPED.recentTitles);
}
