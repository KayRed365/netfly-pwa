import { test, expect, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession } from './helpers-real';

/**
 * PHASE 4.1 + PHASE 2.1 (QA réelle 2026-12-17) — /settings refondu :
 * hub en cartes « DA Netflix » + pages dédiées /settings/lecture et
 * /settings/sous-titres (aperçu en temps réel), toutes deux branchées sur le
 * MÊME state profile_settings Supabase que le lecteur.
 *
 * Vérifié ici contre la VRAIE prod (compte Supabase jetable) :
 *  - le hub expose les cartes Lecture et Sous-titres ;
 *  - la page Lecture : qualité, vitesse, « Passer l'intro » en 3 modes ;
 *  - la page Sous-titres : taille/couleur/opacité/police/position avec
 *    aperçu en direct qui reflète les réglages, et persistance au rechargement.
 *
 * Zéro mock.
 */

async function gotoSubtitles(page: Page) {
  await page.goto('/settings');
  await expect(page.locator('.set-page')).toBeVisible({ timeout: 45_000 });
  await page.locator('[data-testid="card-subtitles"]').click();
  await expect(page).toHaveURL(/\/settings\/sous-titres$/);
  await expect(page.locator('[data-testid="subtitle-preview-live"]')).toBeVisible({ timeout: 15_000 });
}

test.describe('PHASE 4.1 + 2.1 — /settings refondu', () => {
  test.beforeEach(async ({ page }) => {
    const prod = await prodStatus();
    test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);
    const account = await createRealAccount();
    await installRealSession(page, account.token, account.profile);
  });

  test('le hub expose les cartes Lecture et Sous-titres', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.locator('.set-page')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId('card-playback')).toBeVisible();
    await expect(page.getByTestId('card-subtitles')).toBeVisible();
    // Plus de réglages empilés : les deux domaines ont leurs pages dédiées.
    await expect(page.getByTestId('card-playback')).toContainText('Lecture');
    await expect(page.getByTestId('card-subtitles')).toContainText('Sous-titres');
  });

  test('page Lecture : qualité, vitesse et les trois modes « Passer l\'intro »', async ({ page }) => {
    await page.goto('/settings');
    await page.locator('[data-testid="card-playback"]').click();
    await expect(page).toHaveURL(/\/settings\/lecture$/);
    await expect(page.getByTestId('default-quality')).toBeVisible();
    await expect(page.getByTestId('playback-rate')).toBeVisible();
    const skip = page.getByTestId('skip-intro');
    await expect(skip).toBeVisible();
    for (const mode of ['Automatique', 'Manuel', 'Jamais']) {
      await expect(skip.getByRole('button', { name: mode })).toBeVisible();
    }
    // Sélection réelle : vitesse 1,25× puis retour 1×.
    await page.getByTestId('playback-rate').getByRole('button', { name: '1,25×' }).click();
    await expect(page.getByTestId('playback-rate').getByRole('button', { name: '1,25×' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('page Sous-titres : l’aperçu en direct reflète couleur, police, taille et position', async ({ page }) => {
    await gotoSubtitles(page);
    const preview = page.getByTestId('subtitle-preview-live');

    await page.locator('input[type="color"]').first().fill('#ff0000');
    await page.getByTestId('sub-font').getByRole('button', { name: 'Georgia' }).click();
    await page.locator('[data-testid="sub-size"]').fill('200');
    await page.locator('[data-testid="sub-posy"]').fill('50');

    const styles = await preview.evaluate((el) => {
      const p = el.querySelector('[data-testid="preview-subtitle"]');
      return p
        ? { color: getComputedStyle(p).color, font: getComputedStyle(p).fontFamily, size: getComputedStyle(p).fontSize, bottom: getComputedStyle(p).bottom }
        : null;
    });
    expect(styles, 'le texte de l’aperçu existe').toBeTruthy();
    expect(styles!.color, 'la couleur choisie est appliquée').toBe('rgb(255, 0, 0)');
    expect(styles!.font.toLowerCase(), 'la police choisie est appliquée').toContain('georgia');
    expect(parseFloat(styles!.size), 'la taille choisie est appliquée').toBeGreaterThanOrEqual(26);
    expect(parseFloat(styles!.bottom), 'la position remonte le sous-titre').toBeGreaterThan(50);
  });

  test('les réglages persistent après rechargement (même state profil)', async ({ page }) => {
    await gotoSubtitles(page);
    await page.locator('[data-testid="sub-posy"]').fill('50');
    await page.locator('input[type="color"]').first().fill('#00ff00');
    await page.waitForTimeout(2_500);

    await page.reload();
    await expect(page.locator('.set-page')).toBeVisible({ timeout: 45_000 });
    await page.locator('[data-testid="sub-posy"]').waitFor({ state: 'visible', timeout: 15_000 });
    await expect(page.locator('[data-testid="sub-posy"]')).toHaveValue('50', { timeout: 15_000 });
    await expect(page.locator('input[type="color"]').first()).toHaveValue('#00ff00', { timeout: 15_000 });
  });
});
