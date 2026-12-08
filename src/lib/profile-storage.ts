/**
 * Stockage local isole par profil.
 *
 * Avant : « Continuer a regarder », les favoris et les recherches recentes
 * utilisaient une cle localStorage unique (`continueWatching`, `favorites`,
 * `searchHistory`, `nf_recent_titles_v1`). Tous les profils d'un meme compte
 * partageaient donc exactement les memes donnees, ce qui rendait les profils
 * purement cosmetiques.
 *
 * Maintenant : chaque cle est suffixee par l'id du profil actif, par exemple
 * `continueWatching::p_4f3a...`. Le profil actif est lu depuis la meme source
 * que profiles.ts (`netfly.profile.active`, sessionStorage puis localStorage).
 *
 * Sans profil actif (visiteur, invite), on retombe sur la cle historique, donc
 * le mode invite continue de fonctionner comme avant.
 *
 * Migration : la premiere fois qu'un profil lit une cle encore vide alors que
 * la cle historique existe, on recopie l'ancienne valeur dans la cle du profil.
 * Personne ne perd son historique au moment de la mise a jour.
 */

const ACTIVE_KEY = 'netfly.profile.active';
const MIGRATED_PREFIX = 'netfly.scoped.migrated::';

/** Id du profil actif, ou null en mode invite. */
export function activeProfileId(): string | null {
  try {
    const raw = sessionStorage.getItem(ACTIVE_KEY) || localStorage.getItem(ACTIVE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { id?: string };
    return p && typeof p.id === 'string' && p.id ? p.id : null;
  } catch {
    return null;
  }
}

/** Cle localStorage portee par le profil actif. */
export function scopedKey(base: string): string {
  const id = activeProfileId();
  return id ? `${base}::${id}` : base;
}

/**
 * Lit une cle portee par le profil, en migrant une seule fois depuis la cle
 * historique partagee si le profil n'a encore rien enregistre.
 */
export function readScoped(base: string): string | null {
  try {
    const key = scopedKey(base);
    const current = localStorage.getItem(key);
    if (current !== null) return current;
    if (key === base) return null;

    const flag = MIGRATED_PREFIX + key;
    if (localStorage.getItem(flag)) return null;
    localStorage.setItem(flag, '1');

    const legacy = localStorage.getItem(base);
    if (legacy === null) return null;
    localStorage.setItem(key, legacy);
    return legacy;
  } catch {
    return null;
  }
}

export function writeScoped(base: string, value: string): void {
  try {
    localStorage.setItem(scopedKey(base), value);
  } catch {
    /* quota ou mode prive : on ignore */
  }
}

export function removeScoped(base: string): void {
  try {
    localStorage.removeItem(scopedKey(base));
  } catch {
    /* ignore */
  }
}

/** Lecture JSON tolerante : renvoie `fallback` si la valeur est absente ou invalide. */
export function readScopedJson<T>(base: string, fallback: T): T {
  const raw = readScoped(base);
  if (raw === null) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed === null || parsed === undefined ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

export function writeScopedJson(base: string, value: unknown): void {
  try {
    writeScoped(base, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

/** Efface toutes les donnees locales d'un profil (utilise a sa suppression). */
export function clearProfileStorage(profileId: string): void {
  try {
    const suffix = `::${profileId}`;
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.endsWith(suffix)) doomed.push(k);
    }
    doomed.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
}

/** Cles metier portees par le profil. */
export const SCOPED = {
  continueWatching: 'continueWatching',
  favorites: 'favorites',
  searchHistory: 'searchHistory',
  recentTitles: 'nf_recent_titles_v1',
} as const;
