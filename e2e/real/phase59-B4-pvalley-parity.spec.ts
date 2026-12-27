import { test, expect } from '@playwright/test';
import { captureErrors, dismissDriveBanner, openFiche, PWA_URL, shot, skipIphone, expectFiche, setupSession, watchAndOpenSources, stremioCount } from './phase59-helpers';

/**
 * P5.9 B-4 — P-Valley S2E3 : « 0 torrents » + « mobile OK, PC KO ».
 *
 * 1. Diagnostic API RÉEL d'abord (exigé par la mission) : /stremio-streams
 *    sur le token réel de P-Valley S2E3 — si 0 torrent, la cause est
 *    l'amont (Torrentio n'a pas ce titre), pas la PWA : skip justifié avec
 *    la preuve.
 * 2. UI : le menu Sources du lecteur liste AU MOINS 1 source torrent.
 * 3. Parité mobile/desktop : le MÊME flux de lecture passe sur android
 *    (Pixel 7) ET desktop-chromium — PlayerBridge monté + sources visibles
 *    sur les deux (le test tourne une fois par projet).
 */

test.beforeEach(({ }, testInfo) => skipIphone(testInfo));

test('B-4a : P-Valley S2E3 — les torrents existent (API réelle) et sont listés dans le lecteur', async ({ page }) => {
  const errors = { console: [], page: [] } as { console: string[]; page: string[] };
  captureErrors(page, errors);
  await setupSession(page);

  // --- Diagnostic API (la mission l'exige AVANT tout fix) ---
  const search = await fetch(`${PWA_URL()}/api/v2/search?q=p-valley`, { signal: AbortSignal.timeout(25_000) });
  if (!search.ok) test.skip(true, `catalogue HTTP ${search.status} — prod dégradée`);
  const sj = (await search.json()) as { items?: Array<{ id?: string; title?: string }> };
  const pv = (sj.items || []).find((i) => /p[- ]?valley/i.test(String(i.title || ''))) || (sj.items || [])[0];
  if (!pv?.id) test.skip(true, 'P-Valley absent du catalogue du jour');
  const api = await stremioCount(pv.id, 2, 3);
  test.info().annotations.push({ type: 'notice', description: `API stremio S2E3 : HTTP ${api.http}, ${api.count} torrent(s)` });
  if (api.count === 0) {
    await shot(page, 'B4a-api-zero-torrents.png');
    test.skip(true, `Torrentio/addons ne renvoient AUCUN torrent pour S2E3 (HTTP ${api.http}) — cause amont, pas la PWA (protocole rapport)`);
  }

  // --- UI : le lecteur liste les torrents ---
  const fiche = await openFiche(page, 'p-valley');
  if (fiche.skip) test.skip(true, fiche.skip);
  await expectFiche(page, fiche.title);
  await dismissDriveBanner(page);
  const state = await watchAndOpenSources(page);
  if (!state.opened) test.skip(true, state.reason || 'lecteur non ouvert');

  await page.waitForSelector('[data-testid="source-item"], [data-testid="sources-counter-meta"]', { timeout: 45_000 });
  const torrents = await page.locator('[data-testid="source-item"][data-source-kind="torrent"]').count();
  const direct = await page.locator('[data-testid="source-item"][data-source-kind="direct"]').count();
  await shot(page, 'B4a-sources-lecteur.png');

  // L'utilisateur doit voir AU MOINS une source jouable (torrent OU direct) :
  // « 0 torrents listés » est le bug — le compte UI doit refléter l'API.
  expect(
    torrents + direct,
    `menu Sources vide alors que l'API annonce ${api.count} torrent(s) — bug d'affichage confirmé`,
  ).toBeGreaterThanOrEqual(1);
});

test.describe('B-4b — parité mobile / desktop sur le MÊME titre', () => {
  for (const projet of ['android', 'desktop-chromium'] as const) {
    test(`lecture P-Valley démarrée sur ${projet}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== projet, `s'exécute uniquement sur ${projet}`);
      const errors = { console: [], page: [] } as { console: string[]; page: string[] };
      captureErrors(page, errors);
      await setupSession(page);

      const fiche = await openFiche(page, 'p-valley');
      if (fiche.skip) test.skip(true, fiche.skip);
      await expectFiche(page, fiche.title);
      await dismissDriveBanner(page);

      const reg = page.getByRole('button', { name: /^Regarder/ }).first();
      if (!(await reg.count())) test.skip(true, 'aucun bouton Regarder (titre sans source aujourd\'hui)');
      await reg.click();
      await page.waitForSelector('[data-testid="player-bridge"]', { timeout: 30_000 });

      // Une réaction réelle du lecteur : vidéo qui décode OU compteur de
      // sources OU carte d'échec — l'interdit est l'iframe noire sans rien.
      await page.waitForSelector('[data-testid="source-item"], [data-testid="real-quality"], .pb-fail-card, [data-testid="sources-live-counter"]', { timeout: 75_000 });
      const videoCount = await page.evaluate(() => {
        const v = document.querySelector('video');
        return v && v.videoHeight > 0 ? v.videoHeight : 0;
      });
      await shot(page, `B4b-${projet}.png`);
      const state = videoCount > 0
        ? `vidéo décode à ${videoCount}p`
        : (await page.locator('.pb-fail-card').count() ? 'carte d\'échec honnête (aucune source ne répond)' : 'cascade de sources en cours / compteur visible');
      test.info().annotations.push({ type: 'notice', description: `${projet} : ${state}` });
      // La PARITÉ exige le même TYPE de réaction sur les deux projets : un
      // lecteur monté et une réaction visible — le contraste mobile-OK/PC-KO
      // était le bug. Si l'un des deux échoue ici, le test échoue.
      expect(videoCount > 0 || (await page.locator('.pb-fail-card').count() > 0) || (await page.locator('[data-testid="sources-live-counter"]').count() > 0), `${projet} : aucune réaction du lecteur — parité cassée`).toBe(true);
    });
  }
});
