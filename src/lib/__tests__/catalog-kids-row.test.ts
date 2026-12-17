import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// CHANTIER 2 (QA 2026-12-17) : les rangées Jeunesse CURATÉES (kids_*) suivent
// désormais le verdict POOL (`cardsAllowedForKidPool`), miroir du serveur
// kids_gate.kid_pool_verdict — directive « certificates=US:G,US:PG » +
// équivalents TV :
//  - les US:PG / TV-PG (13) sont le COEUR des franchises Disney/Pixar/
//    Cartoons (Cars, Ratatouille, Coco, Bob l'éponge...) et la mission exige
//    >= 15 titres par section sur un profil 12 ans : ils restent ;
//  - PG-13, TV-14, R, codes adultes UNIVOQUES (TV-MA, NC-17...) sont rejetés
//    même si un code « kid » coexiste (Black Clover : TV-14 + TV-PG) ;
//  - les suffixes génériques « 18+ » exotiques (RU:18+ sur My Little Pony qui
//    porte AUSSI RU:0+, TR:18+ sur Lightyear US:PG) sont du BRUIT IMDb et ne
//    rejettent PAS ;
//  - sans classification US : repli genres fail-closed.
// Filtre 100 % STATIQUE : zéro appel fiche, zéro réseau au-delà du fetch de
// la rangée elle-même (stubbé ici).

const activeRef: { current: null | { max_age: number } } = { current: { max_age: 12 } };
vi.mock('@/lib/profiles', () => ({ readActive: () => activeRef.current }));

const payload = {
  name: 'kids_animation',
  count: 6,
  items: [
    { id: 'tvy1', title: 'Bluey', certifications: ['AU:G', 'US:TV-Y'], genres: ['Animation'] },
    {
      id: 'pg1',
      title: 'Toy Story 5',
      certifications: ['AU:G', 'CA:G', 'FR:Tous publics', 'US:PG'],
      genres: ['Animation', 'Famille'],
    },
    {
      id: 'tvp1',
      title: 'Batman: The Animated Series',
      certifications: ['AU:PG', 'FR:Tous publics', 'US:TV-PG'],
      genres: ['Animation'],
    },
    { id: 'fr0', title: 'Zootopie 2', certifications: ['FR:Tous publics', 'AU:PG'], genres: ['Animation'] },
    {
      // Death Note : TV-14 au-dessus du plafond du pool — rejeté même si un
      // code « kid » coexiste (miroir Black Clover).
      id: 'deathnote',
      title: 'Death Note',
      certifications: ['US:TV-14', 'US:TV-PG', 'FR:12'],
      genres: ['Animation', 'Thriller'],
    },
    {
      // My Little Pony : « RU:18+ » ET « RU:0+ » sur la même fiche (bruit
      // IMDb) mais US:TV-Y/TV-G — le suffixe générique 18+ ne rejette pas.
      id: 'mlp',
      title: 'My Little Pony',
      certifications: ['RU:0+', 'RU:18+', 'US:TV-Y', 'US:TV-G'],
      genres: ['Animation', 'Famille'],
    },
  ],
};

const fetchMock = vi.fn(async () =>
  new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } })
);

import { getKidsRow } from '@/lib/catalog';

describe('getKidsRow — verdict POOL sur les rangées Jeunesse (CHANTIER 2)', () => {
  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    activeRef.current = { max_age: 12 };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('conserve les US:PG / TV-PG (cœur des franchises) et les TV-Y', async () => {
    const r = await getKidsRow('kids_animation', 50);
    const ids = r.items.map((i) => i.id);
    expect(ids).toContain('tvy1'); // US:TV-Y → pool
    expect(ids).toContain('pg1'); // US:PG → pool (directive G/PG)
    expect(ids).toContain('tvp1'); // US:TV-PG → pool
    expect(ids).toContain('fr0'); // FR:Tous publics décide (pas d'US) → repli genre enfant
    expect(r.count).toBe(r.items.length);
  });

  it('rejette TV-14 même si un code « kid » coexiste (miroir Black Clover)', async () => {
    const r = await getKidsRow('kids_animation', 50);
    expect(r.items.map((i) => i.id)).not.toContain('deathnote');
  });

  it('ne rejette PAS le bruit « RU:18+ » d\u2019un titre TV-Y (My Little Pony)', async () => {
    const r = await getKidsRow('kids_animation', 50);
    expect(r.items.map((i) => i.id)).toContain('mlp');
  });

  it('ne fait AUCUN appel fiche (filtre statique, déterministe)', async () => {
    // Nom de rangée différent : contourne le cache catalog (TTL 1 h) du test
    // précédent pour que le fetch de la rangée parte réellement.
    await getKidsRow('kids_pixar', 50);
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown as [RequestInfo])[0]));
    expect(urls.length).toBe(1);
    expect(urls[0]).not.toContain('/title/');
  });

  it('profil adulte (max_age null) : pool API intact', async () => {
    activeRef.current = null;
    const r = await getKidsRow('kids_animation', 50);
    expect(r.items.length).toBe(6);
    expect(r.count).toBe(6);
  });

  it('profil < 7 ans : uniquement G/TV-Y/TV-G', async () => {
    activeRef.current = { max_age: 6 };
    const r = await getKidsRow('kids_animation', 50);
    const ids = r.items.map((i) => i.id);
    expect(ids).toContain('tvy1');
    expect(ids).not.toContain('pg1');
    expect(ids).not.toContain('tvp1');
  });
});
