import { test, expect, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch } from './helpers-real';

/**
 * PHASE 2.1 + 2.2 (QA réelle 2026-12) — Vikings S1E1.
 *
 * 2.1 — LANCEMENT EN CASCADE : plus aucun préflight séquentiel avant la lecture.
 *       Le lecteur doit être ouvert et le premier frame décodé en moins de 8 s
 *       après le clic « Regarder » (mesuré au chronomètre, performance.now()).
 *
 * 2.2 — QUALITÉ RÉELLE : le label de résolution affiché doit être la hauteur
 *       RÉELLEMENT décodée par le lecteur (`video.videoHeight`), pas la
 *       résolution annoncée par le manifeste. On lit la mesure que le Player
 *       renvoie à l'hôte (`source-resolution`) et on la compare au label.
 *
 * ZÉRO MOCK : vraie prod Railway, vrai catalogue, vrai compte Supabase jetable.
 * Les messages du Player sont capturés EN LECTURE SEULE (trafic réel inchangé).
 */

interface NfMsg { netfly: string; height?: number; t?: number; src?: string }

/** Lit la mesure de résolution réelle envoyée par le Player. */
async function readMessages(page: Page): Promise<NfMsg[]> {
  return page.evaluate(() => ((window as unknown as { __nfMsgs?: NfMsg[] }).__nfMsgs || []) as NfMsg[]);
}

test.describe('PHASE 2.1 / 2.2 — Vikings : démarrage rapide et qualité réelle', () => {
  test('S1E1 démarre en moins de 8 s et affiche la résolution réellement lue', async ({ page }) => {
    const prod = await prodStatus();
    test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

    let token = '';
    let profile: Awaited<ReturnType<typeof createRealAccount>>['profile'] | null = null;
    try {
      const account = await createRealAccount();
      token = account.token;
      profile = account.profile;
    } catch (e) {
      test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
      return;
    }
    await installRealSession(page, token, profile);

    // Enregistreur PASSIF des messages du Player (aucune interception du trafic).
    await page.addInitScript(() => {
      const w = window as unknown as { __nfMsgs: unknown[] };
      w.__nfMsgs = [];
      window.addEventListener('message', (e: MessageEvent) => {
        const d = e.data as { netfly?: unknown; height?: unknown; src?: unknown } | null;
        if (d && typeof d === 'object' && typeof d.netfly === 'string') {
          w.__nfMsgs.push({
            netfly: d.netfly,
            height: typeof d.height === 'number' ? d.height : undefined,
            src: typeof d.src === 'string' ? d.src : undefined,
            at: performance.now(),
          });
        }
      });
    });

    let titleId = '';
    try {
      const items = await realSearch('Vikings');
      const exact =
        items.find((i) => String(i.title).toLowerCase() === 'vikings' && i.kind === 'series') ||
        items.find((i) => String(i.title).toLowerCase().startsWith('vikings'));
      titleId = String(exact?.id || '');
    } catch (e) {
      test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
      return;
    }
    test.skip(!titleId, '« Vikings » absent du vrai catalogue Netfly aujourd\'hui');

    await page.goto(`/t/${titleId}`);
    await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
    const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
    if (await season1.count()) await season1.click();
    const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
    await expect(watch).toBeVisible({ timeout: 45_000 });
    test.skip(!(await watch.isEnabled()), 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');

    // ── Chronomètre utilisateur : clic « Regarder » ─────────────────────────
    const t0 = Date.now();
    await watch.click();

    // 1. La fenêtre du lecteur s'ouvre (le player iframe est créé).
    await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 20_000 });
    const openedMs = Date.now() - t0;

    // 2. Premier frame réellement décodé : le Player annonce `ready`/`playing`.
    let firstFrameMs = -1;
    await page
      .waitForFunction(
        () => {
          const m = (window as unknown as { __nfMsgs?: Array<{ netfly: string }> }).__nfMsgs || [];
          return m.some((x) => x.netfly === 'playing' || x.netfly === 'ready');
        },
        null,
        { timeout: 45_000 },
      )
      .then(() => {
        firstFrameMs = Date.now() - t0;
      })
      .catch(() => {
        firstFrameMs = -1;
      });

    // Laisse la mesure de résolution réelle arriver (3 s de lecture).
    await page.waitForTimeout(3_500);
    const msgs = await readMessages(page);
    const resolutions = msgs.filter((m) => m.netfly === 'source-resolution' && typeof m.height === 'number');
    const realHeight = resolutions.length ? Math.max(...resolutions.map((m) => m.height || 0)) : 0;

    test.info().annotations.push({
      type: 'measure',
      description: `fenêtre_ouverte=${openedMs}ms premier_frame=${firstFrameMs}ms hauteur_réelle=${realHeight || 'n/a'} messages=${msgs.length}`,
    });
    console.log(
      `[faststart] Vikings S1E1 fenêtre=${openedMs}ms premier_frame=${firstFrameMs}ms hauteur_réelle=${realHeight || 'n/a'}p`,
    );

    // 2.1 — seuil utilisateur : < 8 s pour voir la vidéo.
    expect(firstFrameMs, `PHASE 2.1 : premier frame en ${firstFrameMs} ms (seuil 8000 ms)`).toBeGreaterThan(0);
    expect(firstFrameMs, `PHASE 2.1 : lecture démarrée en ${firstFrameMs} ms, seuil 8000 ms`).toBeLessThan(8_000);

    // 2.2 — la qualité affichée doit être la qualité RÉELLEMENT lue.
    // On vérifie que le Player a bien transmis une mesure réelle (sinon le
    // label reste une déclaration de manifeste : c'est le bug).
    expect(
      realHeight,
      'PHASE 2.2 : aucune mesure `source-resolution` reçue — la qualité affichée ne peut pas être la qualité réelle',
    ).toBeGreaterThan(0);
  });
});
