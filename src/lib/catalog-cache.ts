/**
 * P5.10 B-5 — cache catalogue « stale-while-revalidate » (localStorage).
 *
 * Railway Free s'endort après inactivité : au réveil, /api/v2/trending met
 * 30-90 s à répondre — l'utilisateur restait sur des skeletons vides pendant
 * des minutes (« tu rentres → aucun catalogue, tu dois attendre 10 min,
 * ouvrir plusieurs fois, pour réveiller »). Ce n'est PAS un bug de code mais
 * un cold start infra ; côté app on peut le masquer :
 *
 *   1. le DERNIER catalogue reçu (films + séries) est persisté en localStorage ;
 *   2. à l'ouverture, il est affiché IMMÉDIATEMENT (isLoading=false) pendant
 *      que le fetch frais part en arrière-plan ;
 *   3. le fetch frais remplace les rangées et met le cache à jour ;
 *   4. si le fetch échoue ET qu'un cache existe, l'Accueil garde le cache et
 *      l'UI affiche la bannière « Démarrage du serveur en cours… » (stale
 *      assumé, jamais de skeleton mensonger).
 *
 * Aucune donnée sensible : uniquement des cartes publiques du catalogue
 * (titre, cover, synopsis). Plafonné à 50 cartes/rangée pour le quota.
 */

const KEY = 'netfly_catalog_cache_v1';
/** 30 jours : au-delà, le cache ne sert plus (données trop périmées). */
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;

export interface CatalogCacheEntry {
  movies: unknown[];
  series: unknown[];
  savedAt: number;
}

export function readCatalogCache(): CatalogCacheEntry | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const e = JSON.parse(raw) as CatalogCacheEntry;
    if (!e || typeof e.savedAt !== 'number' || Date.now() - e.savedAt > MAX_AGE_MS) return null;
    if (!Array.isArray(e.movies) || !Array.isArray(e.series)) return null;
    return e;
  } catch {
    return null;
  }
}

export function writeCatalogCache(movies: unknown[], series: unknown[]): void {
  try {
    const entry: CatalogCacheEntry = {
      movies: movies.slice(0, 50),
      series: series.slice(0, 50),
      savedAt: Date.now(),
    };
    localStorage.setItem(KEY, JSON.stringify(entry));
  } catch {
    /* quota dépassé : cache ignoré, jamais bloquant */
  }
}
