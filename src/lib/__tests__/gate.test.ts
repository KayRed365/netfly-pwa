import { describe, expect, it } from 'vitest';
import { gateState, shouldShowDriveBanner, DRIVE_BANNER_SNOOZE_MS } from '../gate';

describe('gateState', () => {
  it('affiche uniquement le splash tant que la session charge', () => {
    expect(gateState({ accountLoading: true, hasUser: false, hasActiveProfile: false })).toBe('loading');
    expect(gateState({ accountLoading: true, hasUser: true, hasActiveProfile: true })).toBe('loading');
  });
  it('bloque l’application tant que le compte n’a pas choisi de profil', () => {
    expect(gateState({ accountLoading: false, hasUser: true, hasActiveProfile: false })).toBe('pick');
  });
  it('ouvre l’application une fois le profil confirmé', () => {
    expect(gateState({ accountLoading: false, hasUser: true, hasActiveProfile: true })).toBe('app');
  });
  it('laisse naviguer un visiteur sans compte', () => {
    expect(gateState({ accountLoading: false, hasUser: false, hasActiveProfile: false })).toBe('app');
  });
});

describe('shouldShowDriveBanner', () => {
  const base = { driveConfigured: true, loggedIn: true, connected: false, dismissedAt: null, now: 1_000_000_000_000 };
  it('s’affiche pour un compte connecté sans Drive', () => {
    expect(shouldShowDriveBanner(base)).toBe(true);
  });
  it('se cache sans clé Google, sans compte ou si Drive est déjà relié', () => {
    expect(shouldShowDriveBanner({ ...base, driveConfigured: false })).toBe(false);
    expect(shouldShowDriveBanner({ ...base, loggedIn: false })).toBe(false);
    expect(shouldShowDriveBanner({ ...base, connected: true })).toBe(false);
  });
  it('respecte un refus pendant 7 jours puis revient', () => {
    expect(shouldShowDriveBanner({ ...base, dismissedAt: base.now - 1000 })).toBe(false);
    expect(shouldShowDriveBanner({ ...base, dismissedAt: base.now - DRIVE_BANNER_SNOOZE_MS - 1 })).toBe(true);
  });
});
