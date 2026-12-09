import { TERMS_VERSION } from '@/pages/Terms';

const KEY = 'netfly.terms.accepted';

/** Vrai si la version courante des conditions a été acceptée sur cet appareil. */
export function termsAccepted(): boolean {
  try {
    return localStorage.getItem(KEY) === TERMS_VERSION;
  } catch {
    return false;
  }
}

export function acceptTerms(): void {
  try {
    localStorage.setItem(KEY, TERMS_VERSION);
  } catch {
    /* stockage indisponible : l'acceptation sera redemandée */
  }
}
