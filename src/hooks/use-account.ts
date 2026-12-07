/**
 * Etat de connexion partage par toute l'application.
 *
 * Pas de contexte React : un petit magasin avec abonnement, pour pouvoir lire
 * l'etat depuis n'importe quel composant sans envelopper l'arbre. La session est
 * restauree une seule fois au premier montage.
 */

import { useEffect, useState, useCallback } from 'react';
import {
  restore,
  logout as doLogout,
  setAvatar as doSetAvatar,
  type AccountUser,
  type AccountAvatar,
} from '@/lib/account';

type State = { user: AccountUser | null; loading: boolean };

let state: State = { user: null, loading: true };
const listeners = new Set<(s: State) => void>();
let started = false;

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l(state));
}

/** Appele apres une connexion ou une inscription reussie. */
export function setAccount(user: AccountUser | null) {
  emit({ user, loading: false });
}

function boot() {
  if (started) return;
  started = true;
  restore()
    .then((u) => emit({ user: u, loading: false }))
    .catch(() => emit({ user: null, loading: false }));
}

export function useAccount() {
  const [s, setS] = useState<State>(state);

  useEffect(() => {
    listeners.add(setS);
    boot();
    setS(state);
    return () => {
      listeners.delete(setS);
    };
  }, []);

  const logout = useCallback(async () => {
    await doLogout();
    emit({ user: null, loading: false });
  }, []);

  const updateAvatar = useCallback(async (avatar: AccountAvatar) => {
    const ok = await doSetAvatar(avatar);
    if (ok && state.user) emit({ user: { ...state.user, avatar }, loading: false });
    return ok;
  }, []);

  return {
    user: s.user,
    loading: s.loading,
    isGuest: !s.loading && !s.user,
    logout,
    updateAvatar,
    setAccount,
  };
}
