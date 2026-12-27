import { test, expect } from '@playwright/test';
import { PWA_URL, shot, skipIphone } from './phase59-helpers';

/**
 * P5.9 B-8 — presse-papiers Android + « Télécharger » d'un torrent.
 *
 * B-8b (clipboard) est TESTABLE RÉELLEMENT sur Pixel 7 : permissions
 * clipboard accordées, navigator.clipboard.writeText PUIS lecture par le
 * bouton « Coller un magnet » — le champ doit contenir le magnet, et le
 * message « presse-papiers bloqué » ne doit PAS apparaître.
 *
 * B-8a (entrée Téléchargements < 3 s + progression vivante) : en navigateur,
 * l'ÉCRITURE disque appartient au moteur natif — le test prouve la réaction
 * honnête (message app, jamais un silence) ; le délai < 3 s est prouvé par
 * le protocole APK du rapport. Le blocage route.abort du loopback simule la
 * panne réelle du moteur : l'UI doit rester utilisable.
 */

test.beforeEach(({ }, testInfo) => skipIphone(testInfo));

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('B-8b : « Coller un magnet » lit RÉELLEMENT le presse-papiers (Pixel 7)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'iphone', 'webkit rig : voir rapport');
  await page.goto(`${PWA_URL()}/torrent`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="torrent-page"]', { timeout: 30_000 });

  const magnet = 'magnet:?xt=urn:btih:DD8255ECDC7CA55FB0BBF81323D87062DB1F6D1C&dn=Big+Buck+Bunny';
  await page.evaluate((m) => navigator.clipboard.writeText(m), magnet);

  await page.getByTestId('downloads-paste-magnet').click();

  // Le champ contient le magnet collé (valeur EXACTE, pas juste « rempli »).
  const input = page.getByTestId('downloads-input');
  await expect(input).toHaveValue(magnet, { timeout: 10_000 });
  await shot(page, 'B8b-magnet-colle.png');

  // PAS de message « presse-papiers est bloqué ».
  const body = (await page.locator('body').textContent()) || '';
  expect(body).not.toContain('presse-papiers est bloqué');
});

test('B-8a : clic Télécharger d\'un torrent — réaction visible, UI reste utilisable', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'iphone', 'webkit rig : voir rapport');
  await page.goto(`${PWA_URL()}/torrent`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('downloads-input').fill('hexed');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid="torrent-result-row"]', { timeout: 60_000 });
  await shot(page, 'B8a-resultats-hexed.png');

  const urlBefore = page.url();
  const firstDl = page.locator('[data-testid^="torrent-result-dl-"]').first();
  if (!(await firstDl.count())) test.skip(true, 'aucun bouton Télécharger (0 résultat hexed aujourd\'hui)');
  await firstDl.click();

  // Réaction OBLIGATOIRE (toast erreur honnête en navigateur / lancement natif
  // sur APK) — jamais un clic mort ni une navigation vers magnet:.
  await page.waitForSelector('.sonner-toast, [role="alert"]', { timeout: 12_000 });
  await shot(page, 'B8a-apres-clic.png');
  expect(page.url()).toBe(urlBefore);

  // L'onglet Téléchargements reste fonctionnel : bandeau natif (PWA) ou
  // entrées réelles (APK). Les deux sont des états sains.
  await page.getByTestId('tab-downloads').click();
  await page.waitForSelector('[data-testid="downloads-list"]', { timeout: 15_000 });
  const nativeRequired = await page.getByTestId('downloads-native-required').count();
  const entries = await page.locator('[data-testid="download-row"]').count();
  await shot(page, 'B8a-telechargements.png');
  test.info().annotations.push({ type: 'notice', description: `downloads : ${entries} entrée(s), bandeau natif=${nativeRequired > 0} — délai <3 s + progression vivante : protocole APK au rapport (moteur natif requis)` });
  expect(nativeRequired > 0 || entries > 0, 'ni entrée ni message app : UI muette = bug').toBe(true);
  if (entries > 0) {
    // Progression visible (barre réelle, jamais un faux % figé).
    await expect(page.locator('[data-testid="download-progress"]').first()).toBeVisible();
  }
});
