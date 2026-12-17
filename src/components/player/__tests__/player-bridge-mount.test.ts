/**
 * RÉGRESSION (QA 2026-12-17, runs e2e-real 91/92/93 rouges à 45 min) —
 * `d6d85ce` a référencé `probeTick` dans les deps d'un useEffect de
 * PlayerBridge alors que la variable n'était pas liée
 * (`const [, setProbeTick]=useState(0)`). Au clic « Regarder », le montage du
 * lecteur évaluait le tableau de deps -> `ReferenceError: probeTick is not
 * defined` -> crash React -> AUCUN lecteur -> toutes les specs E2E réelles de
 * lecture rouges à 1,6 m et timeout CI de 45 min.
 *
 * Le typecheck CI est « informatif » (erreurs de types préexistantes) et
 * esbuild n'analyse pas la portée : ce test est le garde. Un rendu SSR du
 * PlayerBridge évalue les deps comme au montage réel : toute référence non
 * liée dans un tableau de deps explose ici, avant le push.
 *
 * Zéro mock applicatif : on rend le vrai composant (window/document shammés
 * au minimum pour l'environnement node, comme le ferait un prérendu SSR).
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import React from 'react';
import PlayerBridge from '@/components/player/PlayerBridge';

// Shims posés AVANT les imports : la chaîne d'import (client Supabase) lit
// localStorage/sessionStorage au chargement du module.
vi.hoisted(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  const makeStorage = () => {
    const store: Record<string, string> = {};
    return {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => { store[k] = String(v); },
      removeItem: (k: string) => { delete store[k]; },
      clear: () => { for (const k of Object.keys(store)) delete store[k]; },
      key: (i: number) => Object.keys(store)[i] ?? null,
      get length() { return Object.keys(store).length; },
    };
  };
  if (typeof g.localStorage === 'undefined') g.localStorage = makeStorage();
  if (typeof g.sessionStorage === 'undefined') g.sessionStorage = makeStorage();
});

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  if (typeof g.window === 'undefined') {
    g.window = globalThis;
    g.document = {
      createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {} }),
      documentElement: { requestFullscreen: () => Promise.resolve(), style: {} },
      fullscreenElement: null,
      body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {} } },
      addEventListener: () => {},
      removeEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
    };
  }
});

describe('PlayerBridge — montage SSR (garde anti ReferenceError en deps)', () => {
  it('monte sans lever (sources vides, film)', () => {
    const html = renderToString(
      React.createElement(PlayerBridge, {
        sources: [],
        title: 'Test SSR',
        kind: 'movie',
        onClose: () => undefined,
      }) as never,
    );
    expect(typeof html).toBe('string');
    expect(html.length).toBeGreaterThan(0);
  });

  it('monte sans lever (épisode avec une source directe)', () => {
    const html = renderToString(
      React.createElement(PlayerBridge, {
        sources: [{ url: 'https://exemple.test/flux.mp4', label: 'Flux direct' }],
        title: 'Vikings',
        sub: 'Saison 1 · Épisode 01',
        kind: 'episode',
        titleToken: 'nf_test',
        season: 1,
        episode: 1,
        onClose: () => undefined,
      }) as never,
    );
    expect(typeof html).toBe('string');
    expect(html.length).toBeGreaterThan(0);
  });
});
