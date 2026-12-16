import { test, expect, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession } from './helpers-real';

/**
 * PHASE 4.1 (QA réelle 2026-12) — /settings : préférences du lecteur.
 *
 * Vérifié ici contre la VRAIE prod (compte Supabase jetable) :
 *  - style des sous-titres (taille, couleur, opacité du fond, police) avec
 *    APERÇU EN DIRECT qui reflète exactement les réglages ;
 *  - position des sous-titres (bas / milieu / haut) ;
 *  - vitesse de lecture par défaut ;
 *  - comportement « Passer l'intro » en trois modes (auto / manuel / jamais).
 *
 * Zéro mock.
 */

test.describe('PHASE 4.1 — /settings : préférences du lecteur', () => {
  test.beforeEach(async ({ page }) => {
    const prod = await prodStatus();
    test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);
    const account = await createRealAccount();
    await installRealSession(page, account.token, account.profile);
    await page.goto('/settings');
    await expect(page.locator('.set-page')).toBeVisible({ timeout: 45_000 });
  });

  test('la page expose les préférences de lecture, de sous-titres et de vitesse', async ({ page }) => {
    await expect(page.getByText('Vitesse de lecture par défaut')).toBeVisible();
    await expect(page.getByText('Qualité par défaut')).toBeVisible();

    await expect(page.getByText('Taille du texte', { exact: false })).toBeVisible();
    await expect(page.getByText('Couleur du texte', { exact: false })).toBeVisible();
    await expect(page.getByText('Opacité du fond', { exact: false })).toBeVisible();
    await expect(page.getByText('Police', { exact: true })).toBeVisible();
    await expect(page.getByText('Position des sous-titres', { exact: false })).toBeVisible();

    await expect(page.getByTestId('subtitle-preview')).toBeVisible();
  });

  test('l’aperçu reflète la couleur, la police, la taille et la position', async ({ page }) => {
    const preview = page.getByTestId('subtitle-preview');

    await page.locator('input[type="color"]').fill('#ff0000');
    await page.getByLabel('Police').selectOption('Georgia');
    await page.locator('input.set-range').first().fill('200');
    await page.getByRole('button', { name: 'Haut' }).click();

    const styles = await preview.evaluate((el) => {
      const p = el.querySelector('p');
      return p
        ? { color: getComputedStyle(p).color, font: getComputedStyle(p).fontFamily, size: getComputedStyle(p).fontSize, bottom: getComputedStyle(p).bottom }
        : null;
    });
    expect(styles, 'le texte de l\u2019aperçu existe').toBeTruthy();
    expect(styles!.color, 'la couleur choisie est appliquée').toBe('rgb(255, 0, 0)');
    expect(styles!.font.toLowerCase(), 'la police choisie est appliquée').toContain('georgia');
    expect(parseFloat(styles!.size), 'la taille choisie est appliquée').toBeGreaterThanOrEqual(24);
    expect(parseFloat(styles!.bottom), 'la position haute remonte le sous-titre').toBeGreaterThan(50);
  });

  test('les réglages persistent après rechargement', async ({ page }) => {
    await page.getByRole('button', { name: 'Milieu' }).click();
    await page.locator('input[type="color"]').fill('#00ff00');
    await page.waitForTimeout(2_500);

    await page.reload();
    await expect(page.locator('.set-page')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('button', { name: 'Milieu' })).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
    await expect(page.locator('input[type="color"]')).toHaveValue('#00ff00', { timeout: 15_000 });
  });

  test('« Passer l’intro » propose les trois modes', async ({ page }) => {
    const select = page.locator('select').filter({ hasText: 'Automatique' }).first();
    await expect(select).toBeVisible();
    expect(await select.locator('option').allTextContents()).toEqual(['Automatique', 'Manuel', 'Jamais']);
  });
});
