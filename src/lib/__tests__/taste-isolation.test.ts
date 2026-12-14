import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * QA 2026-12 : « Pour toi » doit être isolé PAR PROFIL (clé locale suffixée)
 * et répliqué côté serveur (Supabase, via profile_save_settings).
 * Le bug : une clé `netfly_taste_v1` GLOBALE — tous les profils partageaient
 * les mêmes suggestions.
 */

// Environnement de stockage (Node : localStorage/sessionStorage absents).
function makeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    clear: () => void m.clear(),
  };
}
const local = makeStorage();
const session = makeStorage();
vi.stubGlobal('localStorage', local);
vi.stubGlobal('sessionStorage', session);

// Module profiles mocké : le profil actif change en cours de test,
// saveSettings est espionné pour vérifier le miroir serveur.
let active: { id: string } | null = null;
const saveCalls: Array<{ id: string; settings: unknown }> = [];
vi.mock('@/integrations/supabase/client', () => ({ supabase: {}, isSupabaseConfigured: false }));
vi.mock('@/lib/profiles', async () => {
  const strict = await import('@/lib/age-rating');
  return {
    readActive: () => active,
    settingsOf: (p: { settings?: Record<string, unknown> } | null) => ({ autoplayNext: true, ...(p?.settings || {}) }),
    saveSettings: async (id: string, settings: unknown) => { saveCalls.push({ id, settings }); return { ok: true, data: true }; },
    ageOf: strict.ageOf,
    ageFromCertifications: strict.ageFromCertifications,
    allowedFor: () => true,
  };
});

const setActiveProfileId = (id: string | null) => {
  active = id ? { id } : null;
  try {
    if (id) session.setItem('netfly.profile.active', JSON.stringify({ id }));
    else session.removeItem('netfly.profile.active');
  } catch { /* noop */ }
};

beforeEach(() => {
  local.clear(); session.clear();
  saveCalls.length = 0;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

async function freshTaste() {
  const mod = await import('@/lib/taste');
  return mod;
}

describe('goûts « Pour toi » — isolation par profil', () => {
  it('les goûts du profil Papa ne fuient pas vers l’Enfant', async () => {
    const taste = await freshTaste();
    setActiveProfileId('p_dad');
    taste.recordTaste({ id: 't1', genres: ['Animation'] }, true);
    expect(taste.topGenres(3)).toEqual(['Animation']);
    expect(taste.tasteStorageKey()).toBe('netfly_taste_v1::p_dad');

    setActiveProfileId('p_kid');
    expect(taste.topGenres(3), 'l’Enfant repart de zéro').toEqual([]);
    expect(taste.tasteStorageKey()).toBe('netfly_taste_v1::p_kid');

    setActiveProfileId('p_dad');
    expect(taste.topGenres(3), 'Papa retrouve SES goûts').toEqual(['Animation']);
  });

  it('la clé globale historique est migrée une seule fois, sans fuite ensuite', async () => {
    local.setItem('netfly_taste_v1', JSON.stringify({ genres: { Crime: { w: 9, t: Date.now() } }, seen: [] }));
    const taste = await freshTaste();
    setActiveProfileId('p_new');
    expect(taste.topGenres(3), 'migration depuis la clé globale').toEqual(['Crime']);
    // La migration n'écrit QUE dans la clé du profil — la clé globale peut
    // rester (elle ne sert plus) mais le profil possède désormais SA copie.
    expect(local.getItem('netfly_taste_v1::p_new')).toBeTruthy();
  });

  it('les goûts sont répliqués côté serveur (settings.taste) après signal', async () => {
    vi.useFakeTimers();
    const taste = await freshTaste();
    setActiveProfileId('p_dad');
    taste.recordTaste({ id: 't1', genres: ['Animation'] }, true);
    vi.advanceTimersByTime(3500);
    const call = saveCalls.find((c) => c.id === 'p_dad');
    expect(call, 'profile_save_settings appelé').toBeTruthy();
    const settings = (call!.settings ?? {}) as { taste?: { genres: Record<string, unknown> } };
    expect(settings.taste?.genres?.Animation, 'goûts inclus dans le JSONB').toBeTruthy();
  });

  it('hydrateTasteFromProfile restaure les goûts appris sur un autre appareil', async () => {
    const taste = await freshTaste();
    setActiveProfileId('p_dad2');
    local.removeItem('netfly_taste_v1::p_dad2');
    // Le profil (venant de Supabase) porte des goûts dans ses settings.
    (active as unknown as { settings: Record<string, unknown> }).settings = {
      taste: { genres: { Drame: { w: 6, t: Date.now() } }, seen: ['x'] },
    };
    expect(taste.hydrateTasteFromProfile()).toBe(true);
    expect(taste.topGenres(3)).toEqual(['Drame']);
    // Ne réécrit pas si le profil a déjà ses goûts locaux.
    expect(taste.hydrateTasteFromProfile()).toBe(false);
  });
});
