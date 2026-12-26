/**
 * Phase 5.2 (P1-4) — tokens DISTINCTIFS d'équipes.
 * Preuve exigée par l'incident post-5.1 : « Lokomotiv Yaroslavl vs CSKA
 * Moscou » (KHL) ne doit PAS matcher « Lokomotiv Moscou vs CSKA Moscou »
 * (football) — l'ancien `strong(t)` (token le plus long) validait le faux
 * positif. La nouvelle règle (token de ville/qualificatif pondéré 2, score
 * d'équipe ≥ 2) rejette le faux et accepte le vrai.
 */
import { describe, expect, it } from 'vitest';
import { teamNamesOf, teamTitleScore, teamsMatchTitle } from '../../../lib/live-canon.mjs';

describe('teamNamesOf — découpe des équipes d un titre', () => {
  it('sépare par vs / slash / tiret', () => {
    expect(teamNamesOf('Lokomotiv Yaroslavl vs CSKA Moscou')).toEqual(['Lokomotiv Yaroslavl', 'CSKA Moscou']);
    expect(teamNamesOf('Brentford / Newcastle')).toEqual(['Brentford', 'Newcastle']);
    expect(teamNamesOf('Lyon - Marseille')).toEqual(['Lyon', 'Marseille']);
  });
  it('rend vide sans séparateur', () => {
    expect(teamNamesOf('Tour de France')).toEqual([]);
  });
});

describe('teamTitleScore — token DISTINCTIF (ville) pondéré 2', () => {
  const titleTok = (t: string) => new Set(t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));

  it('valide l équipe par son token de ville (position 2)', () => {
    expect(teamTitleScore('Lokomotiv Yaroslavl', titleTok('Lokomotiv Yaroslavl - CSKA Moscou highlights'))).toBeGreaterThanOrEqual(2);
  });
  it('rejette une équipe dont seul le nom du club apparaît', () => {
    // « Lokomotiv » seul (score 1 < 2) ne suffit plus — c'est LE faux positif.
    expect(teamTitleScore('Lokomotiv Yaroslavl', titleTok('Lokomotiv Moscou vs CSKA Moscou'))).toBe(1);
  });
  it('accepte deux tokens du nom (club + ville)', () => {
    expect(teamTitleScore('Real Madrid CF', titleTok('Real Madrid vs Barcelona 2-1'))).toBeGreaterThanOrEqual(2);
  });
  it('tolère les variantes de langue (préfixe ≥ 5 : moscou/moscow)', () => {
    expect(teamTitleScore('CSKA Moscou', titleTok('Lokomotiv Yaroslavl vs CSKA Moscow'))).toBeGreaterThanOrEqual(2);
  });
  it('équipe à token unique : présence simple', () => {
    expect(teamTitleScore('CSKA', titleTok('CSKA - Spartak'))).toBe(2);
    expect(teamTitleScore('CSKA', titleTok('Spartak - Zenit'))).toBe(0);
  });
});

describe('teamsMatchTitle — la preuve Lokomotiv (incident post-5.1)', () => {
  it('LE faux positif est rejeté : KHL Yaroslavl ne matche pas le football moscovite', () => {
    expect(teamsMatchTitle('Lokomotiv Moscou vs CSKA Moscou - résumé', ['Lokomotiv Yaroslavl', 'CSKA Moscou'])).toBe(false);
  });
  it('sans équipes déclarées, la découpe du titre suffit au rejet', () => {
    expect(teamsMatchTitle('Lokomotiv Moscou vs CSKA Moscou', teamNamesOf('Lokomotiv Yaroslavl / CSKA Moscou'))).toBe(false);
  });
  it('le vrai résumé est accepté', () => {
    expect(teamsMatchTitle('Lokomotiv Yaroslavl vs CSKA Moscow | KHL highlights', ['Lokomotiv Yaroslavl', 'CSKA Moscou'])).toBe(true);
  });
  it('Real Madrid ne gagne pas un match de Real Sociedad (anti-collisions)', () => {
    expect(teamsMatchTitle('Real Sociedad vs Barcelona - highlights', ['Real Madrid', 'Barcelona'])).toBe(false);
    expect(teamsMatchTitle('Real Madrid vs Barcelona - highlights', ['Real Madrid', 'Barcelona'])).toBe(true);
  });
});
