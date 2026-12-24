/**
 * Bloc 2 (mission 24/12) — tests de la détection de survol (flip cartes Live).
 */
import { describe, expect, it } from 'vitest';
import { canHoverFlip } from '../hover-flip';

const doc = () => ({ documentElement: { classList: { toggle: () => undefined } } });

describe('canHoverFlip — flip activé sur les appareils à pointeur', () => {
  it('desktop classique : zéro tactile → flip activé', () => {
    expect(canHoverFlip({ navigator: { maxTouchPoints: 0 } }, doc(), false)).toBe(true);
    expect(canHoverFlip({ navigator: {} }, doc(), false)).toBe(true);
  });

  it('mobile tactile : jamais de flip (tap = fiche)', () => {
    expect(canHoverFlip({ navigator: { maxTouchPoints: 5 } }, doc(), true)).toBe(false);
    expect(canHoverFlip({ navigator: { maxTouchPoints: 1 } }, doc(), false)).toBe(false);
  });

  it('ontouchstart seul suffit à désactiver le flip', () => {
    expect(canHoverFlip({ navigator: { maxTouchPoints: 0 } }, doc(), true)).toBe(false);
  });

  it('headless sans tactile : flip activé (media queries non requises)', () => {
    expect(canHoverFlip({ navigator: { maxTouchPoints: 0 } }, doc(), undefined)).toBe(true);
  });

  it('sans window (SSR/vitest node) : false propre', () => {
    expect(canHoverFlip(undefined, undefined, undefined)).toBe(false);
  });
});
