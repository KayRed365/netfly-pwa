/**
 * Profil actif partage par toute l'application (meme pattern que use-account).
 */

import { useCallback, useEffect, useState } from 'react';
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

/**
 * Aligne silencieusement les .cs3 locaux sur les dépôts du nouveau profil.
 * Import dynamique volontaire : hors shell natif, ce chemin reste inerte et
 * n'alourdit pas le bundle initial. L'écran Extensions conserve sa barre de
 * progression détaillée ; ici on garantit seulement le Zero-Config au switch.
 */
async function reconcileNativeExtensions(): Promise<void> {
  try {
    const ext = await import('@/lib/native-extensions');
    if (!ext.nativeExtensionsAvailable()) return;
    const repos = await ext.loadProfileRepos();
    await ext.reconcile(repos);
    window.dispatchEvent(new CustomEvent('netfly:extensions-reconciled', { detail: { count: repos.length } }));
  } catch (error) {
    console.warn('[extensions] profile reconciliation failed', error);
  }
}

export function setActiveProfile(p: Profile | null) {
  writeActive(p);
  emit({ ...state, active: p });
  if (p) {
    void hydrateContinueWatching();
    void reconcileNativeExtensions();
  }
  window.dispatchEvent(new CustomEvent('netfly:profile-changed', { detail: p }));
}

export async function refreshLocks() {
  const r = await listTitleLocks();
  if (r.ok) emit({ ...state, locks: new Set(r.data.map((l) => l.key)) });
}

export function useProfile() {
  const { user, isGuest } = useAccount();
  const [s, setS] = useState<State>(state);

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
        else {
          void hydrateContinueWatching();
          void reconcileNativeExtensions();
        }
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
