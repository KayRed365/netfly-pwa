/**
 * Etat de connexion partagé par toute l'application.
 */

import { useEffect, useState, useCallback } from 'react';
import {
  restore,
  cachedUser,
  rememberUser,
  sessionToken,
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

export function setAccount(user: AccountUser | null) {
  rememberUser(user);
  emit({ user, loading: false });
}

function boot() {
  if (started) return;
  started = true;
  // Hydratation instantanée depuis le miroir local : l'avatar et le pseudo
  // s'affichent au démarrage sans attendre Supabase (et hors ligne).
  const cached = cachedUser();
  if (cached && sessionToken()) emit({ user: cached, loading: false });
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
    const previous = state.user;
    if (!previous) return false;
    // Mise à jour immédiate de la navbar et du menu, sans rechargement
    // (UI optimiste), puis écriture Supabase + miroir local persistant.
    const next = { ...previous, avatar };
    emit({ user: next, loading: false });
    rememberUser(next);
    const ok = await doSetAvatar(avatar);
    if (!ok && state.user?.username === previous.username) {
      // Rollback si Supabase refuse : on rend l'avatar précédent.
      emit({ user: previous, loading: false });
      rememberUser(previous);
    }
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
