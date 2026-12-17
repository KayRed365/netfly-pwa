import { describe, it, expect, vi } from 'vitest';

// PHASE 3.3 (QA 2026-12) : repli par genres quand un titre n'a AUCUNE
// classification IMDb exploitable — la recherche ne doit plus renvoyer
// « Aucun résultat » sur les profils restreints (12/14/16).
//
// kids-filter.ts lit le profil actif via @/lib/profiles (client Supabase) :
// on simule un profil 12 ans pour tester la logique pure sous Node.
vi.mock('@/lib/profiles', () => ({
  readActive: () => ({
    id: 'p1',
    name: 'CI',
    avatar: {},
    is_kid: true,
    max_age: 12,
    has_pin: false,
    settings: {},
    position: 0,
  }),
}));

import { ageFallbackFromGenres, ageFromCertifications } from '@/lib/age-rating';
import { filterForKids, __resetKidsFilterCache } from '@/lib/kids-filter';

describe('ageFallbackFromGenres (Phase 3.3)', () => {
  it('genre Animation / Famille / Jeunesse → 0 (visible dès 12 ans)', () => {
    expect(ageFallbackFromGenres(['Animation', 'Court-métrage', 'Comédie', 'Famille'])).toBe(0);
    expect(ageFallbackFromGenres(['Animation', 'Aventure', 'Famille', 'Fantastique'])).toBe(0);
    expect(ageFallbackFromGenres(['Family'])).toBe(0);
    expect(ageFallbackFromGenres(['Jeunesse'])).toBe(0);
  });

  it('genre Horreur / Thriller / Crime / Guerre / Érotique → 18 (bloqué)', () => {
    expect(ageFallbackFromGenres(['Horreur', 'Mystère'])).toBe(18);
    expect(ageFallbackFromGenres(['Policier', 'Drame', 'Mystère', 'Thriller'])).toBe(18);
    expect(ageFallbackFromGenres(['Drame', 'Guerre'])).toBe(18);
    expect(ageFallbackFromGenres(['Crime'])).toBe(18);
    expect(ageFallbackFromGenres(['Horror'])).toBe(18);
  });

  it('CHANTIER 2 : Death Note (Animation + Thriller) → 18 — le genre adulte GAGNE sur le genre enfant', () => {
    // Fiche réelle Death Note (genres IMDb FR) : l'ancien ordre (enfance
    // d'abord) le rendait 0 — visible à 12 ans. C'est la racine du leak
    // « Death Note dans Les mieux notés » rapporté le 2026-12-17.
    expect(ageFallbackFromGenres(['Animation', 'Policier', 'Drame', 'Fantastique', 'Mystère', 'Thriller'])).toBe(18);
    expect(ageFallbackFromGenres(['Animation', 'Horror'])).toBe(18);
    // Un dessin animé sans genre adulte reste tout public.
    expect(ageFallbackFromGenres(['Animation', 'Comédie'])).toBe(0);
  });

  it('genre neutre → 16 (visible dès 16 ans, bloqué en 12/14)', () => {
    expect(ageFallbackFromGenres(['Documentaire'])).toBe(16);
    expect(ageFallbackFromGenres(['Drame', 'Romance'])).toBe(16);
    expect(ageFallbackFromGenres(['Action', 'Aventure'])).toBe(16);
  });

  it('aucun genre → 18 (fail-closed conservé en dernier recours)', () => {
    expect(ageFallbackFromGenres([])).toBe(18);
    expect(ageFallbackFromGenres(null)).toBe(18);
    expect(ageFallbackFromGenres(undefined)).toBe(18);
  });
});

describe('cohérence classifications vs repli (Phase 3.3)', () => {
  it('une classification adulte présente reste prioritaire sur les genres', () => {
    // TV-MA + Animation : la classification décide (18), pas le genre.
    expect(ageFromCertifications(['US:TV-MA'])).toBe(18);
    // TV-Y7 seul : classification primaire décide (7).
    expect(ageFromCertifications(['US:TV-Y7'])).toBe(7);
  });
});

describe('filterForKids avec repli genres (profil 12 ans simulé)', () => {
  it('un titre sans classification mais famille/animation reste visible en 12 ans', async () => {
    __resetKidsFilterCache();
    const items = [
      { id: 'a', genres: ['Animation', 'Famille'] },
      { id: 'b', genres: ['Policier', 'Thriller'] },
      { id: 'c' },
    ];
    const kept = await filterForKids(items, async () => undefined);
    expect(kept.map((i) => i.id)).toEqual(['a']);
  });

  it('une classification adulte présente bloque même un titre Animation', async () => {
    __resetKidsFilterCache();
    const items = [{ id: 'anime-adulte', genres: ['Animation', 'Action'] }];
    const kept = await filterForKids(items, async () => ['US:TV-MA']);
    expect(kept).toHaveLength(0);
  });

  it('un titre certifié ≤ 12 reste visible sans repli (classification décide)', async () => {
    __resetKidsFilterCache();
    const items = [{ id: 'gf', genres: ['Animation', 'Famille'] }];
    const kept = await filterForKids(items, async () => ['US:TV-Y7', 'FR:Tous publics']);
    expect(kept.map((i) => i.id)).toEqual(['gf']);
  });
});
