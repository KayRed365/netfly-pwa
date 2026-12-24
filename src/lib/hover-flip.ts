/**
 * Bloc 2 (mission 24/12) — détection du SURVOL réel (flip des cartes Live).
 *
 * Les media queries `(hover: hover) and (pointer: fine)` sont incomplètes :
 * Firefox Windows sans périphérique déclarant le survol, les WebTV et les
 * navigateurs headless ne les remplissent jamais. Le signal fiable et
 * réciproque est le TACTILE : un appareil sans écran tactile possède un
 * pointeur (souris/trackpad) → le flip au survol y a du sens ; un appareil
 * tactile ne l'a pas (tap = ouverture de la fiche). Le résultat est posé
 * comme classe `flip-enabled` sur <html> — le CSS du flip 3D s'y accroche
 * (cf. src/styles/live.css).
 *
 * Arguments injectables pour la testabilité (vitest) et le SSR :
 *   win  : l'objet window (ou un double) ;
 *   doc  : le document (ou un double avec documentElement.classList) ;
 *   ontouchstart : présence du tactile si l'hôte ne l'expose pas sur window.
 */
export function canHoverFlip(
  win: { navigator?: { maxTouchPoints?: number } } | undefined,
  doc: { documentElement?: { classList: { toggle(c: string, v: boolean): void } } } | undefined,
  ontouchstart: boolean | undefined,
): boolean {
  if (!win) return false;
  const touch = (win.navigator?.maxTouchPoints ?? 0) > 0 || Boolean(ontouchstart);
  const enabled = !touch;
  doc?.documentElement?.classList.toggle('flip-enabled', enabled);
  return enabled;
}

/** Applique la classe `flip-enabled` sur <html> — appelé au mount des pages Live. */
export function applyHoverFlipClass(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  return canHoverFlip(window, document, 'ontouchstart' in window);
}
