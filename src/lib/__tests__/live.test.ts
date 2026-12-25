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

const { formatHours, kidAllowsChannel, liveSearchMatch, remainingLabel, formatDayHour, liveProgramPhase, liveProgressPct, liveNowNextAt, logoProxyUrl } = await import('../api-live');
const { toggleLiveFav, isLiveFav, readLiveFavs, pushLiveHistory, readLiveHistory, liveTasteCats, upsertLiveContinue } = await import('../live-favs');
const ch = (slug: string, category_id?: string, name = 'TF1') => ({
  name, url: '', newsid: slug, logo: '', category: 'Généraliste', player_url: 'https://x/y.m3u8',
  slug, category_id, country_code: 'FR', live: true, source: 'paratv' as const, epgId: `${slug}.fr`,
});

describe('formatHours (Phase 4 : Africa/Abidjan = UTC+0, l\u2019affichage ne dépend plus de l\u2019appareil)', () => {
  it('formate « 20:55 → 22:30 » en Africa/Abidjan', () => {
    // Epoch construit depuis UTC : Abidjan est UTC+0 toute l'année → l'heure
    // affichée est EXACTEMENT l'heure UTC, quel que soit le fuseau du
    // conteneur/CI (l'ancienne version affichait l'heure de l'appareil).
    const start = Math.floor(Date.UTC(2026, 11, 23, 20, 55, 0) / 1000);
    const stop = start + 95 * 60;
    const s = formatHours(start, stop);
    expect(s).toMatch(/^\d{2}:\d{2} → \d{2}:\d{2}$/);
    expect(s.startsWith('20:55')).toBe(true);
    expect(s.endsWith('22:30')).toBe(true);
  });
  it('renvoie vide sans programme', () => {
    expect(formatHours(undefined, undefined)).toBe('');
  });
  it('le fuseau d\u2019affichage est Africa/Abidjan (Phase 4)', async () => {
    const { DISPLAY_TZ } = await import('../api-live');
    expect(DISPLAY_TZ).toBe('Africa/Abidjan');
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
  it('programme terminé → « Terminé » (Bloc D, mission Phase 3.3)', () => {
    expect(remainingLabel({ start: nowSec - 3600, stop: nowSec - 60 }, nowSec)).toBe('Terminé');
  });
  it('programme futur → « À venir à HH:MM » (Bloc D — barre à 0, jamais 1 h 07)', () => {
    const label = remainingLabel({ start: nowSec + 42 * 60, stop: nowSec + 67 * 60 }, nowSec);
    expect(label).toMatch(/^À venir à \d{2}:\d{2}$/);
  });
});

describe('Bloc D — progression calculée côté client (mission Phase 3.3)', () => {
  const nowSec = Math.floor(new Date(2026, 11, 23, 20, 55, 0).getTime() / 1000);

  it('progression clamp 0-100 : un programme de 25 min reste cohérent', () => {
    const p = { start: nowSec - 5 * 60, stop: nowSec + 20 * 60 }; // 25 min, 5 min écoulées
    expect(liveProgressPct(p, nowSec)).toBe(20);
    expect(liveProgressPct(p, p.start - 60)).toBe(0);       // futur → 0
    expect(liveProgressPct(p, p.stop + 60)).toBe(100);      // terminé → 100
    expect(liveProgressPct({ start: p.stop, stop: p.start }, nowSec)).toBe(0); // incohérent → 0
  });

  it('phases : live / upcoming / ended', () => {
    const p = { start: nowSec - 10 * 60, stop: nowSec + 15 * 60 };
    expect(liveProgramPhase(p, nowSec)).toBe('live');
    expect(liveProgramPhase(p, p.start - 60)).toBe('upcoming');
    expect(liveProgramPhase(p, p.stop + 60)).toBe('ended');
    expect(liveProgramPhase(null, nowSec)).toBe('none');
  });

  it('now terminé → bascule sur next sans refetch (fin du « 1 h 07 »)', () => {
    const epg = {
      now: { title: 'A', desc: '', category: '', icon: '', start: nowSec - 60 * 60, stop: nowSec - 5 * 60 },
      next: { title: 'B', desc: '', category: '', icon: '', start: nowSec - 5 * 60, stop: nowSec + 20 * 60 },
    };
    const r = liveNowNextAt(epg, nowSec);
    expect(r.now?.title).toBe('B');
    expect(r.phase).toBe('live');
    expect(liveProgressPct(r.now, nowSec)).toBe(20);
  });

  it('epg vide → phase none (Programme non renseigné)', () => {
    expect(liveNowNextAt(null, nowSec).phase).toBe('none');
    expect(liveNowNextAt({ now: null, next: null }, nowSec).phase).toBe('none');
  });
});

describe('Bloc B — proxy logos (mission Phase 3.3)', () => {
  it('route les logos http(s) via /api/v2/live/logo', () => {
    expect(logoProxyUrl('https://ex.tv/a.png')).toBe('/api/v2/live/logo?u=https%3A%2F%2Fex.tv%2Fa.png&w=96');
    expect(logoProxyUrl('https://ex.tv/a.png', 128)).toContain('w=128');
    expect(logoProxyUrl('')).toBe('');
    expect(logoProxyUrl('/local.svg')).toBe('/local.svg'); // non http : tel quel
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

/* ---------- Phase 3.1 — Bloc D (rappels de programmes) ---------- */

describe('rappels Live (Phase 3.1 D)', () => {
  beforeEach(() => {
    (globalThis as unknown as Storage).localStorage.clear();
    (globalThis as unknown as Storage).sessionStorage.clear();
  });

  const R = (epgId: string, start: number, title = 'Les 12 coups de Noël') => ({
    epgId, channelName: 'TF1', slug: '1_1__tf1', title, start,
  });

  it('toggle pose puis retire (clé epgId+start)', async () => {
    const { toggleLiveReminder, isReminderSet } = await import('../live-reminders');
    expect(toggleLiveReminder(R('TF1.fr', 1798100000))).toBe(true);
    expect(isReminderSet('TF1.fr', 1798100000)).toBe(true);
    expect(toggleLiveReminder(R('TF1.fr', 1798100000))).toBe(false);
    expect(isReminderSet('TF1.fr', 1798100000)).toBe(false);
  });

  it('deux programmes de la même chaîne = deux rappels indépendants', async () => {
    const { toggleLiveReminder, readLiveReminders } = await import('../live-reminders');
    toggleLiveReminder(R('TF1.fr', 1798100000, 'A'));
    toggleLiveReminder(R('TF1.fr', 1798104000, 'B'));
    expect(readLiveReminders()).toHaveLength(2);
  });

  it('dueLiveReminders : fenêtre 5 min avant → 2 min après', async () => {
    const { dueLiveReminders } = await import('../live-reminders');
    const now = 1_800_000_000;
    const list = [
      R('A', now + 30),      // dans 30 s : dû
      R('B', now + 4 * 60),  // dans 4 min : dû
      R('C', now + 30 * 60), // dans 30 min : pas dû
      R('D', now - 5 * 60),  // commencé depuis 5 min : déjà raté (>2 min)
      R('E', now - 60),      // commencé depuis 1 min : dû (rattrapage)
    ];
    const due = dueLiveReminders(list as never, now);
    expect(due.map((r) => (r as { epgId: string }).epgId).sort()).toEqual(['A', 'B', 'E']);
  });

  it('pruneLiveReminders garde les futurs et purge les très anciens', async () => {
    const { pruneLiveReminders } = await import('../live-reminders');
    const now = 1_800_000_000;
    const list = [R('F', now + 3600), R('PAST', now - 3 * 3600)];
    const pruned = pruneLiveReminders(list as never, now);
    expect(pruned).toHaveLength(1);
    expect((pruned[0] as { epgId: string }).epgId).toBe('F');
  });

  it('reminderInLabel : minutes / heures / maintenant', async () => {
    const { reminderInLabel } = await import('../live-reminders');
    const now = 1_800_000_000;
    expect(reminderInLabel(now + 12 * 60, now)).toBe('commence dans 12 min');
    expect(reminderInLabel(now + 65 * 60, now)).toBe('commence dans 1 h 05');
    expect(reminderInLabel(now - 30, now)).toBe('commence maintenant');
  });
});
