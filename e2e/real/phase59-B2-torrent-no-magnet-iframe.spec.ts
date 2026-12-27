import { test, expect } from '@playwright/test';
import { captureErrors, dismissDriveBanner, openFiche, PWA_URL, shot, skipIphone, expectFiche, setupSession, watchAndOpenSources } from './phase59-helpers';

/**
 * P5.9 B-2 — clic sur une source torrent : JAMAIS d'iframe navigant vers
 * magnet:?xt=… (net::ERR_UNKNOWN_URL_SCHEME, capture utilisateur).
 *
 * Deux chemins réels sont testés (android Pixel 7 + desktop-chromium) :
 *  1. fiche Gravity Falls → Regarder → menu Sources → source « Torrent » :
 *     en PWA le modal « Disponible dans l'app Netfly » doit s'ouvrir —
 *     l'URL de la page ne devient JAMAIS magnet: et aucune erreur scheme ;
 *  2. page Téléchargements → résultat de recherche torrent → clic ligne :
 *     message app explicite, URL inchangée.
 */

test.beforeEach(({ }, testInfo) => skipIphone(testInfo));

test('B-2a : source torrent du lecteur → modal app, jamais iframe magnet', async ({ page }) => {
  const errors = { console: [], page: [] } as { console: string[]; page: string[] };
  captureErrors(page, errors);
  await setupSession(page);

  const fiche = await openFiche(page, 'gravity falls');
  if (fiche.skip) test.skip(true, fiche.skip);
  await expectFiche(page, fiche.title);
  await dismissDriveBanner(page);

  const state = await watchAndOpenSources(page);
  if (!state.opened) test.skip(true, state.reason || 'lecteur non ouvert');
  await shot(page, 'B2a-lecteur.png');

  const torrentItems = page.locator('[data-testid="source-item"][data-source-kind="torrent"]');
  if ((await torrentItems.count()) === 0) {
    // Aucune source torrent listée sur ce titre aujourd'hui : le blocage
    // magnet: ne peut pas se reproduire — skip justifié + preuve du menu.
    await shot(page, 'B2a-sans-source-torrent.png');
    test.skip(true, `aucune source torrent dans le menu (sources=${state.sourceCount}) — B-2b couvre le chemin torrent direct`);
  }

  const urlBefore = page.url();
  await torrentItems.first().click();

  // PWA : modal natif attendu. JAMAIS : navigation vers magnet: (URL changée)
  // ni le texte d'erreur cru du WebView.
  await page.waitForTimeout(1500);
  const modalVisible = await page.getByTestId('torrent-native-modal').isVisible().catch(() => false);
  await shot(page, 'B2a-apres-clic-torrent.png');

  expect(page.url()).toBe(urlBefore); // l'iframe n'a PAS navigué vers magnet:
  expect(modalVisible, 'le clic torrent doit ouvrir le modal « Disponible dans l\'app Netfly » (PWA)').toBe(true);
  await expect(page.getByTestId('torrent-native-modal')).toContainText(/Disponible dans l'app Netfly/i);

  const body = (await page.locator('body').textContent()) || '';
  expect(body).not.toContain('ERR_UNKNOWN_URL_SCHEME');
  expect(body).not.toContain('magnet:?xt=');
});

test('B-2b : ligne résultat torrent (Téléchargements) → message app, URL inchangée', async ({ page }) => {
  const errors = { console: [], page: [] } as { console: string[]; page: string[] };
  captureErrors(page, errors);
  await setupSession(page);

  await page.goto(`${PWA_URL()}/torrent`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('downloads-input').fill('spiderman');
  await page.keyboard.press('Enter');

  await page.waitForSelector('[data-testid="torrent-result-row"]', { timeout: 45_000 });
  await shot(page, 'B2b-resultats.png');

  const urlBefore = page.url();
  // PWA : la LIGNE ENTIÈRE est cliquable (P56 P1-2) — comme un utilisateur.
  await page.locator('[data-testid="torrent-result-row"]').first().click();

  // Réaction OBLIGATOIRE : toast d'erreur sonner OU message d'erreur inline —
  // jamais un clic mort, jamais une navigation magnet:.
  await page.waitForSelector('.sonner-toast, [role="alert"], .sonner-toast-error', { timeout: 10_000 });
  await shot(page, 'B2b-apres-clic.png');

  expect(page.url()).toBe(urlBefore);
  const body = (await page.locator('body').textContent()) || '';
  expect(body).not.toContain('ERR_UNKNOWN_URL_SCHEME');
  expect(page.url()).not.toMatch(/^magnet:/);
});
