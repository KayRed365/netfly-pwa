/**
 * PHASE 7.1 (QA 2026-12) — SOURCES « CLIENT-POWER » HORS APP NATIVE.
 *
 * Les torrents/magnets ne peuvent être lus que par l'app native
 * (src-tauri/src/torrent.rs). Hors natif, mergeSourceLists les retire du menu
 * ET émet `netfly:native-sources-dropped` pour que le lecteur affiche
 * « App native requise » + bouton APK — jamais une perte muette de sources.
 *
 * L'environnement vitest est Node (sans window) : un stub minimal est posé
 * AVANT l'import dynamique d'extractors (IS_NATIVE_APP est figé au chargement).
 */
import { describe, it, expect } from 'vitest';

const droppedCounts: number[] = [];
const events: string[] = [];

// Stub minimal de window AVANT tout import du module sous test (la chaîne
// d'imports extractors -> player-bridge -> profiles -> supabase exige
// window/sessionStorage/localStorage dès le chargement).
const store = (): Storage => {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => m.get(k) ?? null,
    key: (i: number) => Array.from(m.keys())[i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  };
};
(globalThis as unknown as { window: unknown }).window = {
  dispatchEvent: (ev: { type: string; detail?: { count?: number } }) => {
    events.push(ev.type);
    if (ev.type === 'netfly:native-sources-dropped') droppedCounts.push(Number(ev.detail?.count) || 0);
    return true;
  },
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  location: { protocol: 'http:', hostname: 'localhost', search: '', href: 'http://localhost/' },
  localStorage: store(),
  sessionStorage: store(),
};
(globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class FakeCustomEvent {
  type: string;
  detail: unknown;
  constructor(type: string, opts?: { detail?: unknown }) {
    this.type = type;
    this.detail = opts?.detail;
  }
};
(globalThis as unknown as { localStorage: Storage }).localStorage = (window as unknown as { localStorage: Storage }).localStorage;
(globalThis as unknown as { sessionStorage: Storage }).sessionStorage = (window as unknown as { sessionStorage: Storage }).sessionStorage;

const mk = (url: string) => ({ url, label: 'Test', hoster: 'Test', type: /\.m3u8/.test(url) ? 'hls' : 'mp4', lang: 'vf' });

describe('mergeSourceLists hors app native (window stubbé)', () => {
  it('retire les torrents/magnets du menu ET émet le compteur pour le bandeau', async () => {
    const { mergeSourceLists } = await import('@/lib/extractors');
    const out = mergeSourceLists([], [
      mk('https://cdn.example/vikings.m3u8'),
      mk('https://cdn.example/movie.mp4'),
      mk('magnet:?xt=urn:btih:DEADBEEF'),
      mk('https://tracker.example/file.torrent'),
    ] as never);
    // Aucune source torrent ne doit survivre hors app native.
    expect(out.some((s: { url: string }) => /^magnet:|\.torrent/i.test(s.url))).toBe(false);
    // Les sources directes normales restent.
    expect(out.length).toBe(2);
    // L'événement porte le NOMBRE de sources retirées (magnet + .torrent).
    expect(events).toContain('netfly:native-sources-dropped');
    expect(droppedCounts).toEqual([2]);
  });

  it('n’émet RIEN quand l’amont ne contient aucune source client-power', async () => {
    const { mergeSourceLists } = await import('@/lib/extractors');
    droppedCounts.length = 0;
    events.length = 0;
    mergeSourceLists([], [mk('https://cdn.example/vikings.m3u8')] as never);
    expect(events).not.toContain('netfly:native-sources-dropped');
    expect(droppedCounts).toEqual([]);
  });
});
