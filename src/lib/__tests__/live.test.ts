import { beforeEach, describe, expect, it } from 'vitest';

// Environnement node : on polyfille sessionStorage/localStorage AVANT
// l'import (profile-storage lit le profil actif puis écrit par profil).
const store = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => Array.from(m.keys())[i] ?? null,
    get length() { return m.size; },
    clear: () => void m.clear(),
  };
};
(globalThis as Record<string, unknown>).sessionStorage = store();
(globalThis as Record<string, unknown>).localStorage = store();

const { formatHours, kidAllowsChannel, liveSearchMatch, remainingLabel, formatDayHour } = await import('../api-live');
const { toggleLiveFav, isLiveFav, readLiveFavs, pushLiveHistory, readLiveHistory, liveTasteCats, upsertLiveContinue } = await import('../live-favs');
const ch = (slug: string, category_id?: string, name = 'TF1') => ({
  name, url: '', newsid: slug, logo: '', category: 'Généraliste', player_url: 'https://x/y.m3u8',
  slug, category_id, country_code: 'FR', live: true, source: 'paratv' as const, epgId: `${slug}.fr`,
});

describe('formatHours', () => {
  it('formate « 20:55 → 22:30 » en heure locale', () => {
    // Date construite en heure LOCALE (formatHours affiche l'heure locale) :
    // indépendant du fuseau du conteneur/CI.
    const start = Math.floor(new Date(2026, 11, 23, 20, 55, 0).getTime() / 1000);
    const stop = start + 95 * 60;
    const s = formatHours(start, stop);
    expect(s).toMatch(/^\d{2}:\d{2} → \d{2}:\d{2}$/);
    expect(s.startsWith('20:55')).toBe(true);
  });
  it('renvoie vide sans programme', () => {
    expect(formatHours(undefined, undefined)).toBe('');
  });
});

describe('kidAllowsChannel', () => {
  it('adulte : tout passe', () => {
    expect(kidAllowsChannel(ch('a', 'general'), null)).toBe(true);
  });
  it('≤12 ans : uniquement Enfants', () => {
    expect(kidAllowsChannel(ch('k', 'kids'), 12)).toBe(true);
    expect(kidAllowsChannel(ch('g', 'general'), 12)).toBe(false);
  });
  it('13-16 ans : Enfants + Anime', () => {
    expect(kidAllowsChannel(ch('a', 'anime'), 14)).toBe(true);
    expect(kidAllowsChannel(ch('g', 'general'), 14)).toBe(false);
  });
});

describe('liveSearchMatch (1.7)', () => {
  it('trouve par nom de chaîne', () => {
    expect(liveSearchMatch(ch('tf1'), 'tf1')).toBe(true);
  });
  it('trouve par programme en cours', () => {
    const epg = { now: { title: 'Journal de 20h', desc: '', category: '', icon: '', start: 1, stop: 2 }, next: null };
    expect(liveSearchMatch(ch('tf1'), 'journal', epg)).toBe(true);
  });
  it('terme vide : tout passe', () => {
    expect(liveSearchMatch(ch('tf1'), '  ')).toBe(true);
  });
  it('aucune correspondance', () => {
    expect(liveSearchMatch(ch('tf1'), 'zoro')).toBe(false);
  });
});

describe('favoris Live (1.6)', () => {
  beforeEach(() => {
    (globalThis as unknown as Storage).localStorage.clear();
    (globalThis as unknown as Storage).sessionStorage.clear();
  });

  it('toggle ajoute puis retire', () => {
    const c = ch('1_1__tf1');
    expect(toggleLiveFav(c)).toBe(true);
    expect(isLiveFav('1_1__tf1')).toBe(true);
    expect(readLiveFavs()).toHaveLength(1);
    expect(toggleLiveFav(c)).toBe(false);
    expect(readLiveFavs()).toHaveLength(0);
  });

  it('historique : dédoublonné, plus récent en tête, plafonné', () => {
    for (let i = 0; i < 45; i++) pushLiveHistory(ch(`ch-${i}`, 'general', `Chaîne ${i}`));
    const hist = readLiveHistory();
    expect(hist.length).toBeLessThanOrEqual(40);
    expect(hist[0].slug).toBe('ch-44');
    pushLiveHistory(ch('ch-3', 'general'));
    expect(readLiveHistory()[0].slug).toBe('ch-3');
  });

  it('goûts : compte par catégorie pour « Pour vous »', () => {
    pushLiveHistory(ch('a', 'sport'));
    pushLiveHistory(ch('b', 'sport'));
    pushLiveHistory(ch('c', 'kids'));
    const cats = liveTasteCats();
    expect(cats[0]).toBe('sport:2');
    expect(cats).toContain('kids:1');
  });
});

/* ---------- Phase 3.1 — Bloc A (fiche + Continuer à regarder) ---------- */

describe('remainingLabel (Phase 3.1)', () => {
  const nowSec = Math.floor(new Date(2026, 11, 23, 20, 0, 0).getTime() / 1000);
  it('minutes restantes < 1 h', () => {
    expect(remainingLabel({ start: nowSec - 18 * 60, stop: nowSec + 42 * 60 }, nowSec)).toBe('42 min restantes');
  });
  it('heures restantes format « 1 h 05 »', () => {
    expect(remainingLabel({ start: nowSec - 60 * 60, stop: nowSec + 65 * 60 }, nowSec)).toBe('1 h 05 restantes');
  });
  it('programme terminé', () => {
    expect(remainingLabel({ start: nowSec - 3600, stop: nowSec - 60 }, nowSec)).toBe('se termine');
  });
});

describe('formatDayHour (Phase 3.1)', () => {
  const nowSec = Math.floor(new Date(2026, 11, 23, 20, 0, 0).getTime() / 1000);
  it('aujourd\u2019hui', () => {
    expect(formatDayHour(nowSec + 600, nowSec)).toMatch(/^Aujourd'hui \d{2}:\d{2}$/);
  });
  it('demain', () => {
    expect(formatDayHour(nowSec + 86400, nowSec)).toMatch(/^Demain \d{2}:\d{2}$/);
  });
  it('au-delà : jour abrégé', () => {
    expect(formatDayHour(nowSec + 2 * 86400, nowSec)).not.toMatch(/Aujourd'hui|Demain/);
  });
});

describe('upsertLiveContinue (Phase 3.1 A.3)', () => {
  beforeEach(() => {
    (globalThis as unknown as Storage).localStorage.clear();
    (globalThis as unknown as Storage).sessionStorage.clear();
  });

  it('écrit une entrée « live » dans Continuer à regarder', async () => {
    const { getContinueWatching } = await import('../api');
    const nowSec = Math.floor(Date.now() / 1000);
    const c = ch('tf1', 'general', 'TF1');
    upsertLiveContinue(c, { start: nowSec - 600, stop: nowSec + 1800, title: 'Journal', icon: 'i.png', progress_pct: 25 });
    const cw = getContinueWatching();
    expect(cw).toHaveLength(1);
    expect(cw[0].type).toBe('live');
    expect(cw[0].url).toBe('/live/tf1');
    expect(cw[0].title).toBe('TF1');
    expect(cw[0].episodeInfo).toBe('Journal');
    expect(cw[0].progress).toBe(25);
  });

  it('dédoublonne par slug et met à jour la progression', async () => {
    const { getContinueWatching } = await import('../api');
    const nowSec = Math.floor(Date.now() / 1000);
    const c = ch('m6', 'general', 'M6');
    upsertLiveContinue(c, { start: nowSec - 600, stop: nowSec + 1800, title: 'A', icon: '', progress_pct: 10 });
    upsertLiveContinue(c, { start: nowSec - 300, stop: nowSec + 2100, title: 'A', icon: '', progress_pct: 40 });
    const cw = getContinueWatching();
    expect(cw).toHaveLength(1);
    expect(cw[0].progress).toBe(40);
  });

  it('ignore un programme invalide (stop <= start)', async () => {
    const { getContinueWatching } = await import('../api');
    const nowSec = Math.floor(Date.now() / 1000);
    upsertLiveContinue(ch('nrj'), { start: nowSec, stop: nowSec, title: 'X', icon: '' });
    upsertLiveContinue(ch('nrj'), null);
    expect(getContinueWatching()).toHaveLength(0);
  });
});
