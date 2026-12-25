/**
 * Phase 4 — tests unitaires des nouveaux mécanismes :
 *  · hotEventStatus : statut sportif client (champ serveur d'abord, repli
 *    fenêtre prudent — jamais un faux live) ;
 *  · seek-metrics (Bloc 5) : collecte bornée, reprise mesurée, précision,
 *    anneau plafonné.
 */
import { describe, expect, it, beforeEach, vi } from 'vitest';

(globalThis as Record<string, unknown>).sessionStorage = (() => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), key: () => null, get length() { return m.size; }, clear: () => void m.clear() };
})();
(globalThis as Record<string, unknown>).localStorage = (globalThis as Record<string, unknown>).sessionStorage;

const { hotEventStatus } = await import('../api-live');
const { seekOnProgress, seekOnSeeked, seekOnSkipRequested, seekOnError, _resetSeekMetrics, _setFlushEnabled, _flushNow, _ringSnapshot } = await import('../seek-metrics');

describe('hotEventStatus (Phase 4 — Bloc 2)', () => {
  const now = 1_800_000_000;
  it('le champ serveur prime : source finished reste finished même dans la fenêtre', () => {
    expect(hotEventStatus({ sport_status: 'finished', start: now - 60, stop: now + 3600 }, now)).toBe('finished');
  });
  it('statut live déclaré → live (même si la fenêtre synthétique est dépassée)', () => {
    expect(hotEventStatus({ sport_status: 'live', start: now - 7200, stop: now - 60 }, now)).toBe('live');
  });
  it('reporté affiché reporté', () => {
    expect(hotEventStatus({ sport_status: 'postponed', start: now, stop: now + 3600 }, now)).toBe('postponed');
  });
  it('SANS champ serveur : fenêtre en cours → unknown (jamais un faux live)', () => {
    expect(hotEventStatus({ start: now - 600, stop: now + 600 }, now)).toBe('unknown');
  });
  it('SANS champ serveur : avant début → upcoming, après fenêtre → finished', () => {
    expect(hotEventStatus({ start: now + 600, stop: now + 3600 }, now)).toBe('upcoming');
    expect(hotEventStatus({ start: now - 7200, stop: now - 3600 }, now)).toBe('finished');
  });
});

describe('seek-metrics (Phase 4 — Bloc 5)', () => {
  beforeEach(() => { _resetSeekMetrics(); vi.restoreAllMocks(); });

  it('skip PWA → position demandée connue, reprise et précision mesurées', () => {
    seekOnSkipRequested(150);        // le PWA demande un saut vers 150 s
    seekOnProgress(150.8);           // le lecteur confirme à 150,8 s
    const ring = _ringSnapshot();
    expect(ring).toHaveLength(1);
    expect(ring[0].kind).toBe('seek');
    expect(ring[0].requested).toBe(150);
    expect(ring[0].target).toBe(150.8);
    expect(ring[0].deltaSec).toBeCloseTo(0.8, 5);
    expect(ring[0].resumeMs).toBeGreaterThanOrEqual(0);
  });

  it('saut observable > 1,5 s → seek enregistré avec position inconnue (honnête)', () => {
    seekOnProgress(10);              // position courante 10 s
    seekOnSeeked(240);               // saut de 230 s sans demande PWA
    seekOnProgress(240.2);
    const seeks = _ringSnapshot().filter((e) => e.kind === 'seek');
    expect(seeks).toHaveLength(1);
    expect(seeks[0].requested).toBeUndefined();
    expect(seeks[0].deltaSec).toBeCloseTo(230.2, 1);
  });

  it('micro-repositionnement (< 1,5 s) : PAS de métrique (bruit filtré)', () => {
    seekOnProgress(100);
    seekOnSeeked(101);
    seekOnProgress(101.2);
    expect(_ringSnapshot()).toHaveLength(0);
  });

  it('erreur de lecture → métrique failed', () => {
    seekOnError(3, 2);
    const ring = _ringSnapshot();
    expect(ring[0].kind).toBe('error');
    expect(ring[0].failed).toBe(true);
    expect(ring[0].segments).toBe(3);
  });

  it('anneau plafonné à 200 événements (conservation bornée, flush suspendu)', () => {
    _setFlushEnabled(false);
    for (let i = 0; i < 260; i++) seekOnError();
    expect(_ringSnapshot().length).toBe(200);
  });

  it('flush : endpoint borné /api/v2/metrics/seek (POST groupé, jamais par événement)', () => {
    const sendBeacon = vi.fn((_url: string, _data?: BodyInit) => true);
    Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
    seekOnSkipRequested(30);
    seekOnProgress(30.5);
    _flushNow();
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const [url, blob] = sendBeacon.mock.calls[0];
    expect(url).toBe('/api/v2/metrics/seek');
    expect(blob).toBeInstanceOf(Blob);
  });
});
