import { test, expect } from '@playwright/test';

/**
 * Menu de durée et stickers, pilotés dans un vrai navigateur via /__harness.
 *
 * Les régressions visées : le menu rendu dans le flux (la barre saute), rendu
 * sous l'iframe du lecteur (clics fantômes), ou dont les options sont grisées
 * donc inertes.
 */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.clear(); localStorage.setItem('nf_app_promo_off', '1'); } catch { /* noop */ }
  });
});

test('le menu de durée s’ouvre, est cliquable et passe au-dessus du lecteur', async ({ page }) => {
  await page.goto('/__harness');
  await expect(page.getByTestId('harness-title')).toBeVisible();

  // Le compte à rebours tourne : 30 minutes -> 29:xx ou 30:00.
  const trigger = page.locator('button.wp-timer');
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveText(/\d{2}:\d{2}/);

  await trigger.click();

  const menu = page.locator('.wp-timer-menu');
  await expect(menu).toBeVisible();

  // Rendu dans un portail : enfant direct de <body>, donc hors du flux.
  await expect(menu.evaluate((el) => el.parentElement?.tagName)).resolves.toBe('BODY');
  const fixed = await menu.evaluate((el) => getComputedStyle(el).position);
  expect(fixed).toBe('fixed');

  // L’option « 30 minutes » existe, n’est pas grisée, et reçoit les clics.
  const thirty = menu.getByRole('button', { name: '30 minutes' });
  await expect(thirty).toBeVisible();
  await expect(thirty).toBeEnabled();
  const hits = await thirty.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (top === el || el.contains(top));
  });
  expect(hits, 'le bouton 30 minutes doit être l’élément au premier plan à sa position').toBe(true);

  // Toutes les durées sont proposées, dont « Indéfiniment ».
  await expect(menu.getByRole('button', { name: 'Indéfiniment' })).toBeVisible();
  await expect(menu.locator('.wp-timer-opt')).toHaveCount(8);

  // Escape referme.
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('un sticker .tgs part sur le rendu animé, un .webp sur une image', async ({ page }) => {
  await page.goto('/__harness');

  // .tgs -> conteneur animé (tlottie ou repli lottie), jamais un <img>.
  const tgs = page.getByTestId('sticker-tgs');
  await expect(tgs.locator('.tgs-sticker')).toBeVisible();
  await expect(tgs.locator('img')).toHaveCount(0);

  // .webp -> <img> visible avec une taille réelle.
  const webp = page.getByTestId('sticker-webp').locator('img');
  await expect(webp).toBeVisible();
  const box = await webp.boundingBox();
  expect(box?.width).toBeGreaterThan(0);
  expect(box?.height).toBeGreaterThan(0);
});
