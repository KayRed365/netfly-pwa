/**
 * CHANTIER 3 (recadrage 17/12 — « Death Note dans Les mieux notés d'un profil
 * 12 ans ») : couche client `cardsAllowedForKid` — sans réseau, sans echo
 * serveur cru, verdict sur les données propres de chaque carte.
 *
 * Critères d'acceptation du recadrage :
 *  1. Les VRAIS dessins animés enfants (Toy Story, Bluey, Gravity Falls) ne
 *     sont PAS bloqués par la couche fail-closed ;
 *  2. Death Note (genre Animation !) est bloqué : la certification portée par
 *     la carte (US:TV-14) décide AVANT le repli genre ;
 *  3. Une carte sans aucune donnée exploitable est retirée (fail-closed) ;
 *  4. Profil adulte (max = null) : aucune couche, rien ne change.
 *
 * Le fail-open genre-enfant côté SERVEUR (kid_pool=True sur les rangées
 * kids_* uniquement) est testé côté Netfly-api_testt (pytest, kids_gate).
 * Ici : miroir client pur, 0 mock, 0 réseau.
 */
import { describe, expect, it, vi } from 'vitest';

// kids-filter importe profiles.ts, qui crée un client Supabase au chargement.
// On isole le test de toute dépendance réseau (même motif que kids-filter.test.ts).
vi.mock('@/lib/profiles', () => ({ readActive: () => null }));

const { cardsAllowedForKid } = await import('../kids-filter');
const { ageFallbackFromGenres } = await import('../age-rating');

type Card = { id: string; certifications?: string[]; genres?: string[] };

/** Fiches réelles IMDb (données publiques de classification, pas des mocks réseau). */
const CARDS_12: Card[] = [
  // Toy Story 4 (1995/2019) — US:G, genres Animation/Famille.
  { id: 'toystory', certifications: ['US:G', 'FR:Tous publics'], genres: ['Animation', 'Family'] },
  // Bluey (2018) — US:TV-Y, genres Animation/Enfants.
  { id: 'bluey', certifications: ['US:TV-Y'], genres: ['Animation', 'Children'] },
  // Gravity Falls (2012) — US:TV-Y7 (garde de régression Phase 3.2).
  { id: 'gravityfalls', certifications: ['US:TV-Y7'], genres: ['Animation'] },
  // Puss in Boots — US:PG = 13 : bloqué à 12 (CHANTIER 5).
  { id: 'pussinboots', certifications: ['US:PG'], genres: ['Animation', 'Family'] },
  // Death Note (2006) — genre Animation mais US:TV-14 : la certification décide.
  { id: 'deathnote', certifications: ['US:TV-14'], genres: ['Animation', 'Mystery'] },
  // Dexter (2006) — US:TV-MA : preuve adulte globale.
  { id: 'dexter', certifications: ['US:TV-MA', 'FR:-16'], genres: ['Crime', 'Drama'] },
  // Game of Thrones — US:TV-MA.
  { id: 'got', certifications: ['US:TV-MA'], genres: ['Drama', 'Fantasy'] },
  // Dessin animé réel sans classification portée : repli genre (Phase 3.3).
  { id: 'anim-nocert', genres: ['Animation', 'Adventure'] },
  // Dessin animé SANS aucun genre ni classification : fail-closed.
  { id: 'no-data' },
];

describe('CHANTIER 3 — cardsAllowedForKid (profil 12 ans)', () => {
  it('laisse passer les vrais dessins animés enfants (Toy Story, Bluey, Gravity Falls)', () => {
    const out = cardsAllowedForKid(CARDS_12, 12).map((c) => c.id);
    expect(out).toContain('toystory');
    expect(out).toContain('bluey');
    expect(out).toContain('gravityfalls');
  });

  it('bloque Death Note : la certification US:TV-14 de la carte décide avant le genre Animation', () => {
    const out = cardsAllowedForKid(CARDS_12, 12).map((c) => c.id);
    expect(out).not.toContain('deathnote');
  });

  it('bloque Dexter et Game of Thrones (TV-MA)', () => {
    const out = cardsAllowedForKid(CARDS_12, 12).map((c) => c.id);
    expect(out).not.toContain('dexter');
    expect(out).not.toContain('got');
  });

  it('MISSION P1 : US:PG + Animation est AUTORISE à 12 ans (Toy Story 5, Puss in Boots…)', () => {
    // Recadrage mission 2026-12-18 : la règle (b) — genre Animation/Family +
    // codes du marché primaire <= PG — suffit. Avant, Toy Story 5 affichait
    // « Contenu masqué » à un profil 12 ans. A 13 ans il reste visible.
    expect(cardsAllowedForKid(CARDS_12, 12).map((c) => c.id)).toContain('pussinboots');
    expect(cardsAllowedForKid(CARDS_12, 13).map((c) => c.id)).toContain('pussinboots');
  });

  it('MISSION P1 : US:PG SANS genre enfant reste bloqué à 12 (CHANTIER 5 conservé)', () => {
    // Pride and Prejudice : US:PG mais Drame/Romance — pas de clémence.
    const strict = [...CARDS_12, { id: 'pride', certifications: ['US:PG'], genres: ['Drama', 'Romance'] }];
    expect(cardsAllowedForKid(strict, 12).map((c) => c.id)).not.toContain('pride');
    expect(cardsAllowedForKid(strict, 13).map((c) => c.id)).toContain('pride');
  });

  it('repli genre : un dessin animé réel sans classification reste visible (fail-open Phase 3.3)', () => {
    const out = cardsAllowedForKid(CARDS_12, 12).map((c) => c.id);
    expect(out).toContain('anim-nocert');
    expect(ageFallbackFromGenres(['Animation', 'Adventure'])).toBe(0);
  });

  it('fail-closed : une carte sans certifications NI genres est retirée', () => {
    const out = cardsAllowedForKid(CARDS_12, 12).map((c) => c.id);
    expect(out).not.toContain('no-data');
    expect(ageFallbackFromGenres(undefined)).toBe(18);
  });

  it('profil adulte (max = null) : aucune carte retirée', () => {
    expect(cardsAllowedForKid(CARDS_12, null)).toBe(CARDS_12);
  });

  it('ne fait AUCUN appel réseau : verdict sur les seules données de la carte', () => {
    // Les cartes ne portent pas de champ « promise »/« fetch » : si la couche
    // tentait une lecture fiche, elle planterait ici (id fictifs sans cache).
    const ghosts: Card[] = [
      { id: 'ghost-1', certifications: ['US:TV-G'] },
      { id: 'ghost-2', genres: ['Famille'] },
    ];
    expect(cardsAllowedForKid(ghosts, 12).map((c) => c.id)).toEqual(['ghost-1', 'ghost-2']);
  });
});
