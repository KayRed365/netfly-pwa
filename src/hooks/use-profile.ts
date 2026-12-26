/**
 * Profil actif partage par toute l'application (meme pattern que use-account).
 */

import { useCallback, useEffect, useState } from 'react';
import { readActive, writeActive, listProfiles, listTitleLocks, type Profile } from '@/lib/profiles';
import { hydrateContinueWatching } from '@/lib/profile-storage';
import { hydrateTasteFromProfile } from '@/lib/taste';
import { clearApiCache } from '@/lib/api';
import { clearCatalogCache } from '@/lib/catalog';
import { useAccount } from '@/hooks/use-account';

type State = { active: Profile | null; locks: Set<string> };

let state: State = { active: readActive(), locks: new Set() };
const listeners = new Set<(s: State) => void>();

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l(state));
}

/**
 * Isolation des profils : les caches de l'API (recherches, listes, fiches)
 * étaient globaux. Un profil Enfant pouvait donc recevoir une recherche ou une
 * liste mise en cache par un profil adulte. On les vide à chaque changement.
 */
function flushCaches() {
  try { clearApiCache(); } catch { /* stockage indisponible */ }
  try { clearCatalogCache(); } catch { /* stockage indisponible */ }
  // Caches annexes posés par d'autres modules (catalogue PFP, listes héritées).
  try {
    const drop: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('netfly_v2_cache') || k.startsWith('netfly_api_cache') || k.startsWith('nf_catalog_'))) drop.push(k);
    }
    drop.forEach((k) => localStorage.removeItem(k));
  } catch { /* stockage indisponible */ }
}

/**
 * Aligne silencieusement les .cs3 locaux sur les dépôts du nouveau profil.
 * Import dynamique volontaire : hors shell natif, ce chemin reste inerte et
 * n'alourdit pas le bundle initial.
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

/**
 * Pourquoi un rechargement complet.
 *
 * Vider localStorage ne suffit pas : les composants déjà montés (accueil,
 * Explorateur, sélecteur d'icônes) gardent leurs cartes dans le state React.
 * Après un passage adulte -> enfant, les affiches adultes restaient donc à
 * l'écran jusqu'au prochain fetch, et certains composants avaient déjà lu
 * `kidMaxAge()` au premier rendu avec l'ancienne valeur.
 *
 * Un rechargement est la seule garantie qu'aucun état filtré pour un autre
 * profil ne survit. Il n'a lieu que si le MODE change (adulte <-> enfant) :
 * passer d'un profil adulte à un autre profil adulte ne recharge pas.
 */
function hardReloadForModeChange() {
  try {
    window.location.reload();
  } catch { /* environnement sans window (tests) */ }
}

export function setActiveProfile(p: Profile | null) {
  const previous = state.active;
  const changed = (previous?.id ?? null) !== (p?.id ?? null);

  writeActive(p);
  if (changed) flushCaches();
  emit({ ...state, active: p });

  // P0-5 (Phase 5.4) — SÉPARATION TOTALE : chaque profil est un conteneur
  // isolé. Avant, seul le passage adulte<->enfant rechargeait ; deux profils
  // adultes partageaient donc leurs états montés (historique affiché, rooms
  // Watch Party, téléchargements en cours). Désormais CHAQUE changement de
  // profil déclenche un rechargement complet : aucun composant monté ne
  // survit avec des données d'un autre profil, quelle que soit la page.
  if (changed) {
    hardReloadForModeChange();
    return;
  }

  if (p) {
    // Les goûts « Pour toi » du profil (éventuellement appris sur un autre
    // appareil, via settings.taste) sont chargés AVANT tout rendu de rangée.
    hydrateTasteFromProfile();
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
          hydrateTasteFromProfile();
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
