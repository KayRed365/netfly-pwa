/**
 * Mission P1 (QA 2026-12-18) — « le filtre Enfant bloque des dessins animés
 * légitimes ». Verdict enfant `kidTitleAge` : miroir exact du serveur
 * (Netfly-api_testt modules/kids_gate.py kid_title_age).
 *
 * Données réelles relevées en prod le 2026-12-18 (curl /api/v2/title/…) :
 *   Toy Story 5           : US:PG, genres Animation/Famille   -> 403 avant, 200 après
 *   Phineas and Ferb      : US:TV-G+TV-G+TV-Y7+TV-PG          -> 403 avant, 200 après
 *   The Looney Tunes Show : US:TV-PG x3 + TV-Y7               -> 403 avant, 200 après
 *   Star vs. Forces of Evil : US:TV-Y7                        -> 200 (inchangé)
 *   Bluey                 : US:TV-Y                           -> 200 (inchangé)
 *   Death Note            : US:TV-14 (+ CSM 16)               -> bloqué (inchangé)
 *   Black Clover          : US:TV-14 + TV-PG                  -> bloqué (inchangé)
 *   Pride and Prejudice   : US:PG, non animé                  -> bloqué à 12 (CHANTIER 5)
 */
import { describe, expect, it } from 'vitest';

const { kidTitleAge, ageFromCertifications } = await import('../age-rating');

describe('kidTitleAge — règle mission P1 (profils <= 12 ans)', () => {
  it('Toy Story 5 : US:PG + Animation/Famille -> 7 (visible à 12 ans)', () => {
    expect(kidTitleAge(
      ['US:PG', 'FR:Tous publics'],
      ['Animation', 'Aventure', 'Comédie', 'Famille', 'Fantastique'],
    )).toBe(7);
  });

  it('Hexed : US:PG + Animation sans FR -> 7 (visible à 12 ans)', () => {
    expect(kidTitleAge(['US:PG'], ['Animation', 'Aventure', 'Comédie', 'Famille'])).toBe(7);
  });

  it('Phineas and Ferb : TV-G/TV-Y7/TV-PG mélangés -> note de base 7 (le spécial TV-PG ne relève pas)', () => {
    expect(kidTitleAge(
      ['US:TV-G', 'US:TV-G', 'US:TV-Y7', 'US:TV-PG'],
      ['Animation', 'Comédie', 'Famille'],
    )).toBe(7);
  });

  it('The Looney Tunes Show : TV-PG x3 + TV-Y7 -> 7', () => {
    expect(kidTitleAge(
      ['US:TV-PG', 'US:TV-PG', 'US:TV-PG', 'US:TV-Y7'],
      ['Animation', 'Comédie', 'Famille'],
    )).toBe(7);
  });

  it('Star Butterfly et Bluey : TV-Y7 / TV-Y -> inchangés', () => {
    expect(kidTitleAge(['US:TV-Y7'], ['Animation', 'Famille'])).toBe(7);
    expect(kidTitleAge(['US:TV-Y'], ['Animation', 'Famille'])).toBe(0);
  });

  it('Death Note : TV-14 -> 18 (bloqué)', () => {
    expect(kidTitleAge(['US:TV-14'], ['Animation', 'Mystery', 'Thriller'])).toBe(18);
  });

  it('Black Clover : TV-14 + TV-PG coexistants -> 18 (bloqué, anti-leak CHANTIER 2 conservé)', () => {
    expect(kidTitleAge(['US:TV-14', 'US:TV-PG'], ['Animation', 'Action'])).toBe(18);
  });

  it('Pride and Prejudice : US:PG non animé -> 13 (bloqué à 12, CHANTIER 5 conservé)', () => {
    expect(kidTitleAge(['US:PG'], ['Drama', 'Romance'])).toBe(13);
    expect(kidTitleAge(['US:PG'], ['Drama', 'Romance'])).toBeGreaterThan(12);
  });

  it('Dexter : TV-MA -> 18 (code adulte univoque, aucune clémence)', () => {
    expect(kidTitleAge(['US:TV-MA', 'FR:-16'], ['Crime', 'Drama'])).toBe(18);
  });

  it('règle (a) : CSM connu décide seul (CSM 10 sauve, CSM 16 bloque Death Note)', () => {
    expect(kidTitleAge(['US:PG-13'], ['Animation'], 10)).toBe(10);
    expect(kidTitleAge(['US:TV-Y7'], ['Animation'], 16)).toBe(16);
  });

  it('code adulte univoque gagne même contre CSM faible', () => {
    expect(kidTitleAge(['US:TV-MA'], ['Drama'], 10)).toBe(18);
  });

  it('sans classification ni genre exploitable : fail-closed 18', () => {
    expect(kidTitleAge([], [])).toBe(18);
    expect(kidTitleAge(undefined, undefined)).toBe(18);
  });

  it('We Bare Bears : TV-14 dans le mélange US -> bloqué (cohérence POOL)', () => {
    expect(kidTitleAge(
      ['US:TV-Y7', 'US:TV-14', 'US:TV-Y', 'US:TV-G', 'US:TV-PG'],
      ['Animation', 'Comédie', 'Famille'],
    )).toBe(18);
  });

  it('marché non-US seul : FR:U -> 0, FR:-12 -> 12', () => {
    expect(kidTitleAge(['FR:Tous publics'], ['Animation'])).toBe(0);
    expect(kidTitleAge(['FR:-12'], ['Comédie'])).toBe(12);
  });

  it('non-régression : ageFromCertifications (13-16 ans) reste strict', () => {
    expect(ageFromCertifications(['US:PG'])).toBe(13);
    expect(ageFromCertifications(['US:PG-13'])).toBe(13);
    expect(ageFromCertifications(['US:TV-Y7'])).toBe(7);
  });
});
