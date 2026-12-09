/**
 * Décision pure de la barrière d'entrée (aucune dépendance DOM ni réseau).
 *
 * - 'loading' : la session n'est pas encore confirmée. Rien de l'application
 *   n'est rendu, seulement l'écran de chargement avec le logo.
 * - 'pick'    : compte connecté mais aucun profil choisi. Seul le sélecteur
 *   de profil (ProfileGate) est visible ; navbar, catalogue et recherche ne
 *   sont pas montés dans le DOM.
 * - 'app'     : profil confirmé (ou visiteur sans compte) : l'application.
 */
export type GateState = 'loading' | 'pick' | 'app';

export interface GateInput {
  accountLoading: boolean;
  hasUser: boolean;
  hasActiveProfile: boolean;
}

export function gateState({ accountLoading, hasUser, hasActiveProfile }: GateInput): GateState {
  if (accountLoading) return 'loading';
  if (hasUser && !hasActiveProfile) return 'pick';
  return 'app';
}

/** Bannière « Connectez votre Google Drive ». */
export interface DriveBannerInput {
  driveConfigured: boolean;
  loggedIn: boolean;
  connected: boolean;
  dismissedAt: number | null;
  now: number;
}

/** Un refus masque la bannière 7 jours, pas pour toujours. */
export const DRIVE_BANNER_SNOOZE_MS = 7 * 24 * 3600 * 1000;

export function shouldShowDriveBanner(i: DriveBannerInput): boolean {
  if (!i.driveConfigured || !i.loggedIn || i.connected) return false;
  if (i.dismissedAt && i.now - i.dismissedAt < DRIVE_BANNER_SNOOZE_MS) return false;
  return true;
}
