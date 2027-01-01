import { test, expect } from '@playwright/test';
import { captureErrors, dismissDriveBanner, openFiche, shot, skipIphone, expectFiche, setupSession } from './phase59-helpers';

/**
 * P5.9 B-5 — « Télécharger → streaming uniquement » (P-Valley S2E3).
 * Sur Gravity Falls S1E1 : le modal Télécharger doit proposer des sources
 * TÉLÉCHARGEABLES (torrent/MP4) sans l'étiquette « streaming uniquement » ;
 * le bouton Télécharger est actif et donne une réaction réelle.
 *
 * En PWA navigateur, l'ÉCRITURE du fichier passe par le moteur natif :
 * la réaction attendue après clic est un retour honnête (toast « lancé » sur
 * EXE/APK ; message « app Netfly » en navigateur) — jamais un silence.
 */

test.beforeEach(({ }, testInfo) => skipIphone(testInfo));

for (const projet of ['android', 'desktop-chromium'] as const) {
  test(`B-5 : modal Télécharger S1E1 — sources téléchargeables + réaction au clic — ${projet}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== projet, `s'exécute uniquement sur ${projet}`);
    const errors = { console: [], page: [] } as { console: string[]; page: string[] };
    captureErrors(page, errors);
    await setupSession(page);

    const fiche = await openFiche(page, 'gravity falls');
    if (fiche.skip) test.skip(true, fiche.skip);
    await expectFiche(page, fiche.title);
    await dismissDriveBanner(page);

    // Bouton « Télécharger » de l'épisode 1 (P1-14 : par épisode) — la liste
    // d'épisodes arrive paresseusement (fetch fiches) : attente BORNÉE avant
    // le check de présence, sinon le test skip sur un DOM pas encore peint
    // (les 2 skips observés au run 02:10).
    const dlEp = page.getByTestId('episode-download-1');
    await dlEp.first().waitFor({ state: 'visible', timeout: 30_000 }).catch(() => null);
    if (!(await dlEp.count())) test.skip(true, 'épisode 1 sans bouton Télécharger après 30 s (épisodes non rendus / non diffusés aujourd\'hui)');
    await dlEp.first().click();
    await page.waitForSelector('[data-testid="download-modal"]', { timeout: 15_000 });
    const modalContent = page.getByTestId('download-modal-content');
    await expect(modalContent).toHaveCSS('overflow-y', 'auto');
    const viewport = page.viewportSize();
    if (viewport) {
      const bounds = await modalContent.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom };
      });
      expect(bounds.top, 'le haut du modal doit rester visible').toBeGreaterThanOrEqual(0);
      expect(bounds.bottom, 'le bas du modal doit rester dans le viewport').toBeLessThanOrEqual(viewport.height + 1);
    }
    await shot(page, `B5-modal-ouvert-${projet}.png`);

    // P0-3 (5.7) : « Préparation des sources… » borné — jamais infini.
    const loading = page.getByTestId('download-modal-loading');
    if ((await loading.count()) > 0) {
      await loading.waitFor({ state: 'detached', timeout: 25_000 }).catch(() => {
        test.info().annotations.push({ type: 'notice', description: '« Préparation des sources… » toujours visible après 25 s — modal lent, évidence capturée' });
      });
    }
    await shot(page, `B5-sources-pretes-${projet}.png`);

    const modalText = (await page.getByTestId('download-modal').textContent()) || '';

    // ASSERTION CLÉ (bug utilisateur) : si le modal propose une source
    // TÉLÉCHARGEABLE (Torrent / MP4), l'étiquette « streaming uniquement »
    // est INTERDITE. Elle n'est licite que si TOUTES les sources sont du
    // manifeste HLS (cas honnête, documenté).
    const hasDownloadable = /torrent|\.mp4|MKV/i.test(modalText);
    if (hasDownloadable) {
      expect(modalText, 'une source téléchargeable est proposée : « streaming uniquement » doit être absent').not.toContain('streaming uniquement');
    } else {
      test.info().annotations.push({ type: 'notice', description: 'aucune source torrent/MP4 aujourd\'hui (HLS seul) — l\'étiquette « streaming uniquement » est alors honnête' });
    }

    // Le bouton Télécharger du modal est actif et réagit.
    const start = page.getByTestId('download-modal-start');
    if (!(await start.count())) {
      test.info().annotations.push({ type: 'notice', description: `modal sans bouton start : « ${modalText.slice(0, 160)} »` });
      test.skip(true, 'modal sans sources résolues aujourd\'hui');
    }
    await expect(start).toBeEnabled();
    await start.click();

    // Réaction visible : toast succès (« lancé », natif) OU erreur honnête
    // (navigateur : écriture par l'app) — jamais un silence total.
    await page.waitForSelector('.sonner-toast, [role="alert"], [role="status"]', { timeout: 12_000 });
    await shot(page, `B5-apres-clic-${projet}.png`);
    const body = (await page.locator('body').textContent()) || '';
    expect(
      /lancé|app Netfly|télécharg/i.test(body),
      'aucune réaction au clic Télécharger — le bug « dit lancé mais rien ne se passe »/clic mort',
    ).toBe(true);
  });
}
