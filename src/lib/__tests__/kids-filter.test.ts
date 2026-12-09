import { beforeEach, describe, expect, it, vi } from 'vitest';

// kids-filter importe profiles.ts, qui crée un client Supabase au chargement.
// On isole le test de toute dépendance réseau.
vi.mock('@/lib/profiles', () => ({ readActive: () => null }));

const { filterByMaxAge, __resetKidsFilterCache } = await import('../kids-filter');

const catalogue = [
  { id: 'toy-story', certs: ['US:G', 'FR:U'] },
  { id: 'shrek', certs: ['US:PG', 'FR:U'] },
  { id: 'avengers', certs: ['US:PG-13', 'FR:U'] },
  { id: 'deadpool', certs: ['US:R', 'FR:12'] },
  { id: 'inconnu', certs: [] as string[] },
];
const load = async (id: string) => catalogue.find((c) => c.id === id)?.certs;

describe('filterByMaxAge', () => {
  beforeEach(() => __resetKidsFilterCache());

  it('ne touche à rien pour un profil adulte', async () => {
    const out = await filterByMaxAge(catalogue, null, load);
    expect(out).toHaveLength(5);
  });

  it('profil 7 ans : uniquement le tout public', async () => {
    const out = await filterByMaxAge(catalogue, 7, load);
    expect(out.map((c) => c.id)).toEqual(['toy-story']);
  });

  it('profil 12 ans : aucun titre au-dessus de 12 ans', async () => {
    const out = await filterByMaxAge(catalogue, 12, load);
    expect(out.map((c) => c.id)).toEqual(['toy-story', 'shrek']);
  });

  it('une fiche illisible est retirée', async () => {
    const out = await filterByMaxAge([{ id: 'x' }], 18, async () => { throw new Error('réseau'); });
    expect(out.map((c) => c.id)).toEqual(['x']);
    __resetKidsFilterCache();
    const strict = await filterByMaxAge([{ id: 'y' }], 12, async () => { throw new Error('réseau'); });
    expect(strict).toHaveLength(0);
  });
});
