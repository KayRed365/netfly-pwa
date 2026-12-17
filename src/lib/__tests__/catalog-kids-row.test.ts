import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// CHANTIER 3/5 (QA 2026-12-17) : les rangées Jeunesse (kids_*) doivent subir la
// couche client stricte `cardsAllowedForKid` quand le profil est restreint.
// Le pool API admet volontairement les US:PG/TV-PG (directive
// « certificates=US:G,US:PG », antérieure au Chantier 5 « PG/TV-PG = 13 ») :
// sans cette couche, l'accueil d'un profil 12 ans affichait Toy Story 5,
// Encanto, Kung Fu Panda, Batman TAS… et l'audit E2E réel échouait.
//
// Filtre 100 % STATIQUE : zéro appel fiche, zéro réseau au-delà du fetch de la
// rangée elle-même (stubbé ici).

const activeRef: { current: null | { max_age: number } } = { current: { max_age: 12 } };
vi.mock('@/lib/profiles', () => ({ readActive: () => activeRef.current }));

const payload = {
  name: 'kids_animation',
  count: 4,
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
  ],
};

const fetchMock = vi.fn(async () =>
  new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } })
);

import { getKidsRow } from '@/lib/catalog';

describe('getKidsRow — couche Enfant stricte sur les rangées Jeunesse', () => {
  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    activeRef.current = { max_age: 12 };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('retire les cartes US:PG / US:TV-PG (13 > 12) d\u2019un profil 12 ans', async () => {
    const r = await getKidsRow('kids_animation', 50);
    const ids = r.items.map((i) => i.id);
    expect(ids).toContain('tvy1'); // US:TV-Y → 0 : conservé (Bluey ne doit PAS disparaître)
    expect(ids).toContain('fr0'); // FR:Tous publics décide (pas d'US) → 0 : conservé
    expect(ids).not.toContain('pg1'); // US:PG → 13 > 12 : retiré
    expect(ids).not.toContain('tvp1'); // US:TV-PG → 13 > 12 : retiré
    expect(r.count).toBe(r.items.length);
  });

  it('ne fait AUCUN appel fiche (filtre statique, déterministe)', async () => {
    // Nom de rangée différent : contourne le cache catalog (TTL 1 h) du test
    // précédent pour que le fetch de la rangée parte réellement.
    await getKidsRow('kids_pixar', 50);
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.length).toBe(1);
    expect(urls[0]).not.toContain('/title/');
  });

  it('profil adulte (max_age null) : pool API intact', async () => {
    activeRef.current = null;
    const r = await getKidsRow('kids_animation', 50);
    expect(r.items.length).toBe(4);
    expect(r.count).toBe(4);
  });

  it('profil 13 ans : les US:PG redeviennent visibles (13 <= 13)', async () => {
    activeRef.current = { max_age: 13 };
    const r = await getKidsRow('kids_animation', 50);
    const ids = r.items.map((i) => i.id);
    expect(ids).toContain('pg1');
    expect(ids).toContain('tvp1');
  });
});
