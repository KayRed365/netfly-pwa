import { describe, it, expect, vi } from 'vitest';

// La config vitest tourne en environnement Node : `localStorage` n'existe pas,
// et le client Supabase y fait référence AU moment de l'import du module. Sans
// ce stub, la simple importation de watch-party-expiry.ts jette un
// ReferenceError avant que les tests ne tournent.
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { rpc: async () => ({ data: null, error: null }) },
}));

const { EXPIRY_PRESETS, formatCountdown, msRemaining, isExpired } = await import(
  '@/lib/watch-party-expiry'
);

describe('watch party timer presets', () => {
  it('offers a 30 minutes preset that maps to 30 minutes', () => {
    const p = EXPIRY_PRESETS.find((x) => x.label === '30 minutes');
    expect(p).toBeTruthy();
    expect(p!.minutes).toBe(30);
  });

  it('offers an indefinite preset (null minutes)', () => {
    const inf = EXPIRY_PRESETS.find((x) => x.minutes === null);
    expect(inf).toBeTruthy();
    expect(inf!.label.toLowerCase()).toContain('ind');
  });

  it('every timed preset is strictly positive and ordered', () => {
    const timed = EXPIRY_PRESETS.filter((p) => p.minutes !== null).map((p) => p.minutes as number);
    expect(timed.length).toBeGreaterThanOrEqual(5);
    for (const m of timed) expect(m).toBeGreaterThan(0);
    const sorted = [...timed].sort((a, b) => a - b);
    expect(timed).toEqual(sorted);
  });
});

describe('msRemaining / isExpired', () => {
  it('indefinite rooms never expire', () => {
    expect(msRemaining('indefinite', new Date().toISOString())).toBeNull();
    expect(isExpired('indefinite', new Date(Date.now() - 1000).toISOString())).toBe(false);
  });

  it('a timed room in the future has positive remaining time', () => {
    const future = new Date(Date.now() + 30 * 60_000).toISOString();
    const left = msRemaining('timed', future);
    expect(left).not.toBeNull();
    expect(left!).toBeGreaterThan(29 * 60_000);
    expect(isExpired('timed', future)).toBe(false);
  });

  it('a timed room in the past is expired', () => {
    const past = new Date(Date.now() - 1000).toISOString();
    expect(isExpired('timed', past)).toBe(true);
  });
});

describe('formatCountdown', () => {
  it('formats null as indefinite and <=0 as expired', () => {
    expect(formatCountdown(null)).toBe('Indéfiniment');
    expect(formatCountdown(0)).toBe('Expirée');
    expect(formatCountdown(-5)).toBe('Expirée');
  });

  it('formats minutes:seconds under an hour', () => {
    expect(formatCountdown(4 * 60_000 + 5_000)).toBe('04:05');
  });

  it('formats hours:minutes:seconds under a day', () => {
    expect(formatCountdown(2 * 3600_000 + 4 * 60_000 + 5_000)).toBe('2:04:05');
  });

  it('formats days when over 24h', () => {
    expect(formatCountdown(26 * 3600_000)).toMatch(/^1 j 02:00$/);
  });
});
