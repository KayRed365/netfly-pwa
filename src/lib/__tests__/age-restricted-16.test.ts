import { describe, expect, it, vi } from 'vitest';

// QA 2026-12 : le filtre d'âge s'applique à TOUS les profils restreints.
// Le bug signalé : un profil « 16 ans et moins » (non Enfant) voyait
// « I want your sex », « Dexter », « Game of Thrones », en recherche comme
// dans « Les plus chauds » — allowedFor() ne filtrait que p.is_kid.
// Le client Supabase est neutralisé (profiles.ts crée un client au chargement).
vi.mock('@/integrations/supabase/client', () => ({ supabase: {}, isSupabaseConfigured: false }));
import { allowedFor } from '@/lib/profiles';

const p = (max_age: number, is_kid = false) => ({ id: 'p1', name: 'X', avatar: {}, is_kid, max_age, has_pin: false, settings: {}, position: 0 });

describe('allowedFor — profils restreints (16 ans compris)', () => {
  it('profil 16 ans : TV-MA / -18 refusé', () => {
    const teen = p(16);
    expect(allowedFor(teen, 'TV-MA')).toBe(false);
    expect(allowedFor(teen, 'TV-MATURITY')).toBe(false);
    expect(allowedFor(teen, '-18')).toBe(false);
    expect(allowedFor(teen, 18)).toBe(false);
  });

  it('profil 16 ans : TV-14 / 16 / TV-PG acceptés', () => {
    const teen = p(16);
    expect(allowedFor(teen, 'TV-14')).toBe(true);
    expect(allowedFor(teen, 16)).toBe(true);
    expect(allowedFor(teen, 'TV-PG')).toBe(true);
    expect(allowedFor(teen, ['US:TV-14', 'FR:-16'])).toBe(true);
  });

  it('profil 16 ans : classification inconnue = 18, donc refusé', () => {
    expect(allowedFor(p(16), '')).toBe(false);
    expect(allowedFor(p(16), undefined)).toBe(false);
    expect(allowedFor(p(16), [])).toBe(false);
  });

  it('profil 12 ans (Enfant) : TV-G accepté, TV-PG refusé depuis CHANTIER 5 (PG = 13 ans)', () => {
    const kid = p(12, true);
    expect(allowedFor(kid, 'TV-G')).toBe(true);
    expect(allowedFor(kid, 'G')).toBe(true);
    // CHANTIER 5 : PG / TV-PG passent de 10 à 13 ans. Un profil de 12 ans
    // ne voit plus du PG (il retrouve ces titres à 13 ans).
    expect(allowedFor(kid, 'TV-PG')).toBe(false);
    expect(allowedFor(kid, 'PG')).toBe(false);
    expect(allowedFor(kid, 'TV-14')).toBe(false);
  });

  it('profil 18 ans : tout est autorisé', () => {
    const adult = p(18);
    expect(allowedFor(adult, 'TV-MA')).toBe(true);
    expect(allowedFor(adult, '')).toBe(true);
    expect(allowedFor(adult, undefined)).toBe(true);
  });

  it('sans profil actif : rien n\'est filtré (mode invité)', () => {
    expect(allowedFor(null, 'TV-MA')).toBe(true);
  });
});
