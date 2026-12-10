/**
 * Version courante des conditions. Définie ici (et non dans la page) pour que
 * ce module reste pur : aucune importation de page, de Navbar ou de Supabase.
 */
export const TERMS_VERSION = '2026-12-09';

export const TERMS_STORAGE_KEY = 'netfly.terms.accepted';

/** Vrai si la version courante des conditions a été acceptée sur cet appareil. */
export function termsAccepted(): boolean {
  try {
    return localStorage.getItem(TERMS_STORAGE_KEY) === TERMS_VERSION;
  } catch {
    return false;
  }
}

export function acceptTerms(): void {
  try {
    localStorage.setItem(TERMS_STORAGE_KEY, TERMS_VERSION);
  } catch {
    /* stockage indisponible : l'acceptation sera redemandée */
  }
}
