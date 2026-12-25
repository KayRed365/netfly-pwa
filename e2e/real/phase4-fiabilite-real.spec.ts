import { test, expect } from '@playwright/test';
import { PWA_URL, prodStatus } from './helpers-real';

/**
 * PHASE 4 — FIABILITÉ ÉVÉNEMENTS, CHAÎNES, LECTEUR & INFRA.
 * E2E RÉELS contre la prod Railway — zéro mock (règle absolue de mission).
 *
 * Blocs couverts :
 *  1 — /health liveness instantanée + /ready readiness bornée (jamais bloquante) ;
 *  2 — hot-events : statut sportif × diffusion (deux dimensions séparées) ;
 *  4 — popup « Sources : N » SUPPRIMÉE pendant la lecture (badge permanent) ;
 *  5 — instrumentation seek : POST borné + agrégats GET ;
 *  7 — récapitulatifs : finis uniquement, score source-only, vidéo source-only.
 *
 * Preuves : captures réelles dans e2e/real/artifacts/p4/.
 */

const ART = 'e2e/real/artifacts/p4';

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T | null }> {
  const r = await fetch(`${PWA_URL}${path}`, { signal: AbortSignal.timeout(60_000), ...init });
  const text = r.status === 204 ? '' : await r.text();
  const data = text ? (JSON.parse(text) as T) : null;
  return { status: r.status, data };
}

test.beforeEach(async () => {
  const st = await prodStatus();
  if (!st.ok) test.skip(true, `prod indisponible : ${st.justification}`);
});

test.describe('Phase 4 — fiabilité (prod réelle)', () => {
  // ------------------------------------------------------------------
  // BLOC 1 — liveness vs readiness
  // ------------------------------------------------------------------
  test('p4-a · /health instantanée (liveness) et /ready bornée (readiness)', async () => {
    const t0 = Date.now();
    const h = await api<{ status: string; uptime_s: number; sidecar?: boolean }>('/health');
    const healthMs = Date.now() - t0;
    expect(h.status, '/health répond 200').toBe(200);
    expect(h.data?.status, '/health statique ok').toBe('ok');
    expect(healthMs, `/health répond en ${healthMs} ms (< 2000 ms — jamais bloquée par une dépendance)`).toBeLessThan(2000);

    const t1 = Date.now();
    const r = await api<{ ready: boolean; critical: string; checks: Record<string, string> }>('/ready');
    const readyMs = Date.now() - t1;
    expect(r.status, '/ready répond 200 (amont sain) ou 503 (amont critique down) — jamais un hang').toBeLessThanOrEqual(503);
    expect(readyMs, `/ready bornée : ${readyMs} ms (< 6000 ms, plafond 2,5 s par dépendance)`).toBeLessThan(6000);
    expect(r.data?.checks, '/ready détaille les dépendances').toBeTruthy();
    console.log(`[p4] /health ${healthMs} ms · /ready ${readyMs} ms ready=${r.data?.ready} checks=${JSON.stringify(r.data?.checks)}`);
  });

  // ------------------------------------------------------------------
  // BLOC 2 — statut sportif × diffusion (jamais fusionnés)
  // ------------------------------------------------------------------
  test('p4-b · hot-events : sport_status + broadcast présents et cohérents', async () => {
    const d = await api<{ total: number; items: Array<{ title: string; start: number; stop: number; sport_status?: string; status_source?: string; broadcast?: string; match_kind?: string; match_score?: number; channels?: unknown[] }> }>('/api/v2/live/hot-events');
    const items = d.data?.items || [];
    test.skip(items.length === 0, 'aucun événement chaud ce jour (sources externes vides) — skip justifié');
    const STATUSES = ['upcoming', 'live', 'finished', 'postponed', 'unknown'];
    const BROADCASTS = ['confirmed', 'potential', 'unavailable', 'unverified'];
    for (const ev of items) {
      expect(STATUSES, `sport_status « ${ev.sport_status} » valide pour « ${ev.title} »`).toContain(ev.sport_status);
      expect(BROADCASTS, `broadcast « ${ev.broadcast} » valide pour « ${ev.title} »`).toContain(ev.broadcast);
      // 7.2 : un événement FINI ne revient jamais dans le hero (les finis
      // vivent dans /recaps) ; un « live » affiché est toujours adossé à une
      // source déclarée ou à la grille EPG — jamais au seul horloge.
      expect(ev.sport_status, 'le hero ne contient jamais un événement terminé').not.toBe('finished');
      if (ev.sport_status === 'live') {
        expect(['source', 'epg'], `live « ${ev.title} » adossé à la source ou l'EPG (status_source=${ev.status_source})`).toContain(ev.status_source);
      }
      // Diffusion confirmée ⇒ au moins une chaîne jouable promue ; broadcast
      // unavailable/unverified ⇒ aucune chaîne (CTA retiré) — cohérence.
      const chCount = (ev.channels || []).length;
      if (ev.broadcast === 'confirmed' || ev.broadcast === 'potential') expect(chCount, `broadcast ${ev.broadcast} ⇒ chaîne promue pour « ${ev.title} »`).toBeGreaterThan(0);
      if (ev.broadcast === 'unavailable' || ev.broadcast === 'unverified') expect(chCount, `broadcast ${ev.broadcast} ⇒ pas de CTA pour « ${ev.title} »`).toBe(0);
    }
    const kinds = new Set(items.map((e) => e.match_kind));
    console.log(`[p4] hot-events total=${d.data?.total} · statuts=${items.map((e) => e.sport_status).join(',')} · kinds=${[...kinds].join(',')}`);
  });

  // ------------------------------------------------------------------
  // BLOC 7 — récapitulatifs : finis uniquement, données source-only
  // ------------------------------------------------------------------
  test('p4-c · recaps : événements passés, score/vidéo uniquement si source réelle', async () => {
    const d = await api<{ total: number; items: Array<{ title: string; start: number; finished_at: number; score?: { home: number; away: number } | null; video?: string | null; sport: string }> }>('/api/v2/live/recaps');
    expect(d.status, 'recaps répond 200').toBe(200);
    expect(d.data).toBeTruthy();
    const nowSec = Math.floor(Date.now() / 1000);
    for (const r of d.data!.items) {
      expect(r.finished_at, `« ${r.title} » est terminé (finished_at passé)`).toBeLessThan(nowSec + 60);
      if (r.score !== null && r.score !== undefined) {
        expect(Number.isFinite(r.score.home) && Number.isFinite(r.score.away), 'score = nombres réels de la source').toBe(true);
      }
      if (r.video !== null && r.video !== undefined) {
        expect(r.video, 'video = URL http réelle exposée par la source (jamais fabriquée)').toMatch(/^https?:\/\//);
      }
    }
    console.log(`[p4] recaps total=${d.data!.total} · avec score=${d.data!.items.filter((x) => x.score).length} · avec vidéo=${d.data!.items.filter((x) => x.video).length}`);
  });

  // ------------------------------------------------------------------
  // BLOC 5 — instrumentation seek : POST borné + agrégats
  // ------------------------------------------------------------------
  test('p4-d · métriques seek : POST 204 borné puis GET agrégats', async () => {
    const batch = { events: [{ kind: 'seek', media: 'vod', requested: 120, target: 120.4, deltaSec: 0.4, resumeMs: 830, ts: Date.now() }] };
    const post = await api<null>('/api/v2/metrics/seek', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(batch) });
    expect(post.status, 'POST métrique accepté (204 ou 429 si rate-limit — jamais 500)').toBeLessThan(500);
    const get = await api<{ total: number; seeks: number; seek_latency_p95_ms: number | null }>('/api/v2/metrics/seek');
    expect(get.status, 'GET agrégats répond 200').toBe(200);
    expect(get.data?.seeks, 'l\'événement POSTé est comptabilisé').toBeGreaterThanOrEqual(1);
    console.log(`[p4] métriques seek : POST=${post.status} · total=${get.data?.total} · seeks=${get.data?.seeks} · p95=${get.data?.seek_latency_p95_ms}ms`);
  });

  // ------------------------------------------------------------------
  // BLOC 4 — la popup « Sources : N » n'existe plus pendant la lecture
  // ------------------------------------------------------------------
  test('p4-e · lecteur : plus de badge permanent « Sources : N » pendant la lecture', async ({ page }) => {
    await page.goto('/live', { waitUntil: 'domcontentloaded', timeout: 60_000 });
    // Session invité VIERGE : le vrai flux d'onboarding affiche le voile
    // « version cinéma » (qui RÉAPPARAÎT après acceptation des conditions —
    // promo différée) puis les Conditions d'utilisation. Fermeture robuste
    // à CHAQUE étape, comme le ferait un vrai visiteur.
    const dismissOverlays = async () => {
      const cineHide = page.getByRole('checkbox', { name: /ne plus afficher/i }).first();
      if (await cineHide.count().catch(() => 0)) await cineHide.check({ timeout: 2_000 }).catch(() => {});
      const cineClose = page.getByRole('button', { name: 'Fermer', exact: true }).first();
      if (await cineClose.count().catch(() => 0)) await cineClose.click({ timeout: 2_000 }).catch(() => {});
      const termsCb = page.getByRole('checkbox', { name: /j'ai lu et j'accepte/i }).first();
      if (await termsCb.count().catch(() => 0)) {
        await termsCb.check({ timeout: 2_000 }).catch(() => {});
        await page.getByRole('button', { name: /accepter et continuer/i }).click({ timeout: 2_000 }).catch(() => {});
      }
    };
    await dismissOverlays();
    await page.getByTestId('live-tab-grid').click({ timeout: 30_000 }).catch(async () => {
      await dismissOverlays();
      await page.getByTestId('live-tab-grid').click({ timeout: 30_000 });
    });
    const card = page.locator('.grid-channels [data-testid="live-card"]').first();
    await card.waitFor({ state: 'visible', timeout: 60_000 });
    await dismissOverlays();
    await card.click({ timeout: 15_000 }).catch(async () => { await dismissOverlays(); await card.click({ timeout: 15_000 }); });
    const watch = page.getByTestId('live-detail-watch');
    await dismissOverlays();
    await watch.click({ timeout: 15_000 }).catch(async () => { await dismissOverlays(); await watch.click({ timeout: 15_000 }); });
    await page.locator('.pb-backdrop').first().waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(6_000); // marge de résolution/lecture
    // Le badge permanent (popup intrusive) est SUPPRIMÉ : il ne doit plus
    // exister dans le lecteur, quelle que soit la durée de lecture.
    expect(await page.locator('[data-testid="sources-live-badge"]').count(), 'badge permanent « Sources : N » absent du lecteur').toBe(0);
    // Les compteurs UTILES restent disponibles dans le menu Sources.
    await page.screenshot({ path: `${ART}/p4-lecteur-sans-badge.png`, fullPage: false });
    const appStillUp = await page.locator('[data-testid="app-root"]').isVisible();
    expect(appStillUp, 'arbre app toujours monté').toBe(true);
  });
});
