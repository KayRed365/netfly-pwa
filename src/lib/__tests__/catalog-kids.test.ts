import { describe, it, expect, vi } from 'vitest';

// catalog.ts -> kids-filter.ts -> profiles.ts -> client Supabase (localStorage au chargement).
// On neutralise le profil pour tester la logique pure sous Node.
vi.mock('@/lib/profiles', () => ({ readActive: () => null }));

import { kidsParams, KIDS_ROWS } from '@/lib/catalog';

describe('kidsParams', () => {
  it('renvoie une chaine vide pour un profil adulte', () => {
    expect(kidsParams(null)).toBe('');
  });

  it('ajoute kids=1 et max_age pour un profil Enfant', () => {
    expect(kidsParams(12)).toBe('&kids=1&max_age=12');
    expect(kidsParams(7)).toBe('&kids=1&max_age=7');
  });

  it('conserve max_age=0 (tous publics stricts)', () => {
    expect(kidsParams(0)).toBe('&kids=1&max_age=0');
  });
});

describe('KIDS_ROWS', () => {
  it('declare les quatre rangees Jeunesse demandees', () => {
    // CHANTIER 5 : « Disney » rejoint les rangées Jeunesse.
    expect(KIDS_ROWS.map((r) => r.label)).toEqual(['Top Dessins Animés', 'Pixar', 'Cartoons', 'Disney']);
  });

  it('chaque rangee pointe vers un chart kids_*', () => {
    for (const r of KIDS_ROWS) expect(r.name.startsWith('kids_')).toBe(true);
  });
});
