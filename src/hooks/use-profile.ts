/**
 * Profil actif partage par toute l'application (meme pattern que use-account).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { readActive, writeActive, listProfiles, listTitleLocks, type Profile } from '@/lib/profiles';
import { hydrateContinueWatching } from '@/lib/profile-storage';
import { useAccount } from '@/hooks/use-account';

type State = { active: Profile | null; locks: Set<string> };

let state: State = { active: readActive(), locks: new Set() };
const listeners = new Set<(s: State) => void>();

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l(state));
}

/** Prevent one hydration per mounted component: the profile id is enough. */
let hydratedFor: string | null = null;
let lastHydrate = 0;

/**
 * Pull the profile's progression from Supabase into the local cache.
 * `force` bypasses the per-profile guard (used on window focus).
 */
export async function syncProfileProgress(profileId: string | null, force = false): Promise<void> {
  if (!profileId) return;
  if (!force && hydratedFor === profileId) return;
  hydratedFor = profileId;
  lastHydrate = Date.now();
  const changed = await hydrateContinueWatching();
  // Let the pages that read localStorage know a fresher list landed.
  if (changed) window.dispatchEvent(new CustomEvent('netfly:continue-synced'));
}

export function setActiveProfile(p: Profile | null) {
  writeActive(p);
  emit({ ...state, active: p });
  hydratedFor = null;
  if (p) void syncProfileProgress(p.id);
  window.dispatchEvent(new CustomEvent('netfly:profile-changed', { detail: p }));
}

export async function refreshLocks() {
  const r = await listTitleLocks();
  if (r.ok) emit({ ...state, locks: new Set(r.data.map((l) => l.key)) });
}

export function useProfile() {
  const { user, isGuest } = useAccount();
  const [s, setS] = useState<State>(state);
  const mountedSync = useRef(false);

  useEffect(() => {
    listeners.add(setS);
    setS(state);
    return () => {
      listeners.delete(setS);
    };
  }, []);

  // Deconnexion : on oublie le profil actif.
  useEffect(() => {
    if (isGuest && state.active) setActiveProfile(null);
  }, [isGuest]);

  /**
   * Premier chargement : un profil restaure depuis le stockage n'etait jamais
   * rehydrate, donc un second appareil restait sur son cache local. On
   * synchronise une fois au montage.
   */
  useEffect(() => {
    if (mountedSync.current || !s.active) return;
    mountedSync.current = true;
    void syncProfileProgress(s.active.id);
  }, [s.active?.id]);

  /** Retour sur l'onglet apres une absence : on recale la progression. */
  useEffect(() => {
    const onFocus = () => {
      const id = state.active?.id;
      if (!id) return;
      if (Date.now() - lastHydrate < 120_000) return;
      void syncProfileProgress(id, true);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') onFocus();
    });
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  // Connexion : verifie que le profil memorise existe toujours, recharge les verrous.
  useEffect(() => {
    if (!user) return;
    let alive = true;
    (async () => {
      const r = await listProfiles();
      if (!alive || !r.ok) return;
      const cur = state.active;
      if (cur) {
        const fresh = r.data.profiles.find((p) => p.id === cur.id);
        if (!fresh) setActiveProfile(null);
        else if (JSON.stringify(fresh) !== JSON.stringify(cur)) setActiveProfile(fresh);
        else void syncProfileProgress(cur.id);
      }
      refreshLocks();
    })();
    return () => {
      alive = false;
    };
  }, [user?.username]);

  const isLocked = useCallback((key?: string | null) => Boolean(key && s.locks.has(key)), [s.locks]);

  return {
    active: s.active,
    needsPick: Boolean(user) && !s.active,
    isKid: Boolean(s.active?.is_kid),
    isLocked,
    setActive: setActiveProfile,
  };
}
