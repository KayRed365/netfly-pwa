/**
 * Stockage local isole par profil, adosse a Supabase.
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
 * En plus du cache local, « Continuer a regarder » est repercute dans Supabase
 * (table app_continue_watching + historique app_watch_history, toutes deux
 * portees par profile_id, RLS sans policy, acces par RPC SECURITY DEFINER).
 * Le localStorage reste le cache instantane et le mode hors ligne ; la base
 * est la source durable, partagee entre les appareils d'un meme profil.
 *
 * Sans profil actif (visiteur, invite), on retombe sur la cle historique, donc
 * le mode invite continue de fonctionner comme avant, sans ecriture en base.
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
    // P56 (P0-3) — la clé HISTORIQUE partagée est supprimée après la copie :
    // tant qu'elle restait, tout accès sans profil actif (sessionStorage vidé,
    // EXE relancé avec un profil à PIN) retombait sur la liste COMMUNE →
    // « Ma Liste partagée entre les profils » (retour utilisateur 26/12).
    // Chaque profil garde sa copie scopée ; l'ancien stockage commun disparaît.
    try { localStorage.removeItem(base); } catch { /* ignore */ }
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
  if (base === SCOPED.continueWatching) mirrorContinueWatching(value);
}

/* ------------------------------------------------------------------ */
/* Miroir Supabase de « Continuer a regarder »                         */
/* ------------------------------------------------------------------ */

type MirrorItem = {
  url?: string;
  title?: string;
  cover?: string;
  type?: string;
  progress?: number;
  currentTime?: number;
  duration?: number;
  lastWatched?: number;
};

/** Derniere entree ecrite par profil, pour n'envoyer que ce qui a change. */
const lastSent = new Map<string, string>();

/**
 * Repercute la progression la plus recente dans Supabase. Import dynamique
 * volontaire : profile-history depend de ce module, l'import statique
 * creerait un cycle. Une erreur reseau est ignoree, la prochaine ecriture
 * locale renverra la valeur.
 */
function mirrorContinueWatching(value: unknown): void {
  const profileId = activeProfileId();
  if (!profileId || !Array.isArray(value) || value.length === 0) return;

  const items = value as MirrorItem[];
  const newest = items.reduce<MirrorItem | null>((best, item) => {
    if (!item || typeof item.url !== 'string' || !item.url) return best;
    if (!best) return item;
    return (item.lastWatched || 0) >= (best.lastWatched || 0) ? item : best;
  }, null);
  if (!newest || !newest.url) return;

  // CHANTIER 6 : le fingerprint inclut lastWatched — un simple (re)démarrage
  // de lecture (même position) doit rafraîchir last_watched_at côté nuage,
  // sinon le titre relancé reste derrière sur les autres appareils.
  const fingerprint = `${newest.url}|${Math.floor(newest.currentTime || 0)}|${Math.floor(newest.progress || 0)}|${Math.floor((newest.lastWatched || 0) / 60000)}`;
  const seenKey = `${profileId}:${newest.url}`;
  if (lastSent.get(seenKey) === fingerprint) return;
  lastSent.set(seenKey, fingerprint);

  const payload = {
    type: newest.type === 'series' ? 'series' : 'movie',
    url: newest.url,
    title: String(newest.title || ''),
    cover: String(newest.cover || ''),
    progress: Number(newest.progress || 0),
    currentTime: Number(newest.currentTime || 0),
    duration: Number(newest.duration || 0),
    lastWatched: Number(newest.lastWatched || Date.now()),
  };

  void import('@/lib/profile-history')
    .then(async (m) => {
      await m.syncContinueUpsert(payload as never);
      await m.syncHistoryUpsert(payload as never);
    })
    .catch(() => {
      lastSent.delete(seenKey);
    });
}

/** Retire un titre de « Continuer a regarder » cote base, en plus du local. */
export function mirrorContinueRemoval(url: string): void {
  if (!activeProfileId() || !url) return;
  void import('@/lib/profile-history')
    .then((m) => m.syncContinueRemove(url))
    .catch(() => undefined);
}

/**
 * Recharge « Continuer a regarder » depuis Supabase dans le cache local du
 * profil actif. Appele a l'ouverture d'un profil pour retrouver sa progression
 * sur un nouvel appareil. Sans reponse serveur, le cache local est conserve.
 */
export async function hydrateContinueWatching(): Promise<boolean> {
  if (!activeProfileId()) return false;
  try {
    const m = await import('@/lib/profile-history');
    const remote = await m.fetchContinueWatching();
    if (!remote || remote.length === 0) return false;
    // QA 2026-12-17 (run 49991058361) — FUSION, plus REMPLACEMENT. La
    // répercution Supabase est best-effort : si l'écriture miroir a échoué ou
    // traîné (charge CI, réseau), le nuage ne contient PAS la progression
    // tout juste enregistrée. Remplacer le cache local par le nuage détruisait
    // cette entrée fraîche : « Reprendre <titre> » disparaissait au
    // rechargement. Fusion par url — l'entrée la plus récemment vue gagne.
    type CW = { url?: string; lastWatched?: number };
    const local = readScopedJson<CW[]>(SCOPED.continueWatching, []);
    const byUrl = new Map<string, CW>();
    for (const it of [...local, ...remote] as Array<Record<string, unknown>>) {
      const url = String(it.url || '');
      if (!url) continue;
      const prev = byUrl.get(url);
      const fresh = Number(it.lastWatched || 0);
      if (!prev || fresh >= Number(prev.lastWatched || 0)) {
        byUrl.set(url, { ...(prev || {}), ...it } as CW);
      }
    }
    const merged = [...byUrl.values()]
      .sort((a, b) => Number(b.lastWatched || 0) - Number(a.lastWatched || 0))
      .slice(0, 20);
    try {
      localStorage.setItem(scopedKey(SCOPED.continueWatching), JSON.stringify(merged));
    } catch {
      return false;
    }
    return true;
  } catch {
    return false;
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
