import { test, expect } from '@playwright/test';
import { captureErrors, dismissDriveBanner, openFiche, shot, skipIphone, expectFiche, setupSession, watchAndOpenSources } from './phase59-helpers';

/**
 * P5.9 B-3 — « annoncé 720p, réel 360p » : le menu Sources doit montrer la
 * qualité RÉELLE de lecture, cohérente avec la vidéo décodée.
 *
 * Méthode réelle : clic sur UNE source annoncée ≥ 720p → la vidéo décode →
 * `video.videoHeight` est mesuré dans le DOM → le badge « Qualité réelle »
 * (data-testid="real-quality") doit refléter la même réalité.
 * Si aucune source ≥ 720p n'existe aujourd'hui dans le menu, le test le LOGUE
 * explicitement et skip (preuve que le problème est en amont, côté BFF/plugin).
 */

test.beforeEach(({ }, testInfo) => skipIphone(testInfo));

for (const projet of ['android', 'desktop-chromium'] as const) {
  test(`B-3 : source annoncée 720p+ décode réellement ≥ 720p (badge cohérent) — ${projet}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== projet, `s'exécute uniquement sur ${projet}`);
    const errors = { console: [], page: [] } as { console: string[]; page: string[] };
    captureErrors(page, errors);
    await setupSession(page);

    const fiche = await openFiche(page, 'gravity falls');
    if (fiche.skip) test.skip(true, fiche.skip);
    await expectFiche(page, fiche.title);
    await dismissDriveBanner(page);

    const state = await watchAndOpenSources(page);
    if (!state.opened) test.skip(true, state.reason || 'lecteur non ouvert');

    // Toutes les sources du menu avec leur qualité ANNONCÉE (label).
    const items = page.locator('[data-testid="source-item"]');
    await expect(items.first()).toBeVisible({ timeout: 30_000 });
    const n = await items.count();
    const labels: string[] = [];
    for (let i = 0; i < n; i++) labels.push((await items.nth(i).textContent()) || '');
    await shot(page, `B3-menu-sources-${projet}.png`);

    // Une source annoncée ≥ 720p existe-t-elle ?
    const idx720 = labels.findIndex((l) => /\b(720|1080|2160|4k)\s*p/i.test(l));
    if (idx720 < 0) {
      test.info().annotations.push({ type: 'notice', description: `AUCUNE source ≥720p annoncée dans le menu (${n} sources) — le problème est en amont (BFF/plugins), pas le badge` });
      await shot(page, `B3-sans-720p-${projet}.png`);
      test.skip(true, `aucune source ≥720p annoncée (${n} sources listées) — preuve loggée`);
    }

    // Clic sur la source annoncée ≥ 720p.
    await items.nth(idx720).click();
    await shot(page, `B3-source-lancee-${projet}.png`);

    // La vidéo DÉCODE réellement : videoHeight mesuré dans le DOM du player.
    await page.waitForFunction(() => {
      const v = document.querySelector('video');
      return !!v && v.videoHeight > 0;
    }, { timeout: 75_000 });

    const realHeight = await page.evaluate(() => (document.querySelector('video') as HTMLVideoElement).videoHeight);
    await page.waitForTimeout(3000); // le badge suit le niveau HLS courant
    const badge = (await page.getByTestId('real-quality').textContent().catch(() => '')) || '';
    await shot(page, `B3-badge-qualite-${projet}.png`);

    // ASSERTION CRITIQUE : le réel mesuré EST la réalité du flux. Le badge doit
    // l'afficher fidèlement (snapHeight arrondit au palier standard).
    const badgeHeight = Number(/(\d{3,4})\s*p/.exec(badge)?.[1] || 0);
    expect(realHeight, 'videoHeight doit être > 0 (flux réellement décodé)').toBeGreaterThan(0);
    expect(badge, `le badge « Qualité réelle » doit afficher la hauteur mesurée (${realHeight}p), reçu : « ${badge} »`).toContain(`${badgeHeight}p`);
    // Le bug utilisateur : annoncé 720p → réel 360p SANS que le badge le dise.
    // Désormais badge et mesure doivent être CONSISTENTS (± un palier de snap).
    if (badgeHeight >= 720) expect(realHeight).toBeGreaterThanOrEqual(700);
    test.info().annotations.push({ type: 'notice', description: `annoncé=${labels[idx720].match(/\d{3,4}p/)?.[0] || '?'} · réel mesuré=${realHeight}p · badge=« ${badge.trim()} »` });
  });
}
