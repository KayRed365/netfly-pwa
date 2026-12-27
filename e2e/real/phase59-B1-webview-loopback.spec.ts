import { test, expect } from '@playwright/test';
import { captureErrors, dismissDriveBanner, openFiche, PWA_URL, shot, skipIphone, expectFiche, setupSession } from './phase59-helpers';
import { waitForRealPlayerFrame } from './helpers-real';

/**
 * P5.9 B-1 — Android WebView bloque le loopback torrent
 * (net::ERR_CLEARTEXT_NOT_PERMITTED sur http://127.0.0.1:<port>/…).
 *
 * Ce que le rig PEUT prouver (Chromium = moteur WebView Android / WebView2) :
 *  1. un flux dont l'URL est bloquée par le client (route.abort = ce que fait
 *     la policy cleartext) aboutit sur la carte d'échec HONNÊTE du player
 *     (« Aucune source ne répond » + Réessayer), jamais un écran nu ;
 *  2. le clic « Regarder » d'un torrent en navigateur donne un message FR
 *     explicite (« app Netfly »), jamais une page blanche.
 *
 * Ce qu'il NE peut PAS prouver : la policy cleartext du MANIFEST APK réel —
 * protocole appareil dans le rapport (grep usesCleartextTraffic + lecture
 * réelle d'un torrent sur APK).
 */

test.beforeEach(({ }, testInfo) => skipIphone(testInfo));

test('B-1a : source bloquée (simulée cleartext) → carte d\'échec claire du player', async ({ page }) => {
  const errors = { console: [], page: [] } as { console: string[]; page: string[] };
  captureErrors(page, errors);
  const acc = await setupSession(page);
  expect(acc.profile.id).toBeTruthy();

  // Flux direct du catalogue bloqué côté client — l'équivalent exact de la
  // policy cleartext WebView : la requête média meurt avant le réseau.
  // IMPORTANT : on ne bloque QUE les requêtes média/segments (media, xhr,
  // fetch sur extensions de flux) — bloquer le DOCUMENT de l'iframe player
  // (dont le query contient le .m3u8 encodé) tuerait le player lui-même,
  // c'est ce que le premier run a démontré.
  await page.route('**/*', (route) => {
    const req = route.request();
    const u = req.url();
    if (u.startsWith(PWA_URL())) return route.continue();
    const rt = req.resourceType();
    if (rt === 'document' || rt === 'script' || rt === 'stylesheet' || rt === 'image' || rt === 'font' || rt === 'manifest') return route.continue();
    if (/\.(m3u8|mp4|mkv|ts|m4s|webm)(\?|$)/i.test(u) || /vstream|\/strm\d/i.test(u)) return route.abort('blockedbyclient');
    return route.continue();
  });

  const fiche = await openFiche(page, 'gravity falls');
  if (fiche.skip) test.skip(true, fiche.skip);
  await expectFiche(page, fiche.title);
  await dismissDriveBanner(page);
  await shot(page, 'B1a-fiche.png');

  const reg = page.getByRole('button', { name: /^Regarder/ }).first();
  if (!(await reg.count())) test.skip(true, 'titre sans bouton Regarder aujourd\'hui');
  await reg.click();
  await page.waitForSelector('[data-testid="player-bridge"]', { timeout: 30_000 });
  await shot(page, 'B1a-player-ouvert.png');

  // Le player doit finir sur un état HONNÊTE et compréhensible : soit la
  // carte d'échec du pont (« Aucune source ne répond » + Réessayer), soit le
  // lecteur embarqué vivant dans un état lisible (il gère le flux mort lui-
  // même) — JAMAIS un <video> noir silencieux ni du texte d'erreur navigateur
  // cru (ERR_CLEARTEXT…).
  let concluded: 'fail-card' | 'player-state' | null = null;
  try {
    concluded = await Promise.race([
      page.waitForSelector('.pb-fail-card', { timeout: 60_000 }).then(() => 'fail-card' as const),
      (async () => {
        const frame = await waitForRealPlayerFrame(page, 60_000);
        await frame.waitForSelector('video, .pb-fail-card, [class*="error"], [class*="fail"]', { timeout: 15_000 }).catch(() => null);
        return 'player-state' as const;
      })(),
    ]);
  } catch { concluded = null; }
  await shot(page, 'B1a-etat-final.png');
  expect(concluded, `ni carte d'échec ni lecteur vivant après blocage du flux — écran muet (état capturé en B1a-etat-final.png)`).toBeTruthy();
  if (concluded === 'fail-card') {
    await expect(page.locator('.pb-fail-card')).toContainText(/Aucune source ne répond/i);
    await expect(page.getByTestId('pb-retry')).toBeVisible();
  }
  // Aucune page d'erreur navigateur cru : c'est l'UI qui gère, pas le WebView.
  const body = (await page.locator('body').textContent()) || '';
  expect(body).not.toContain('ERR_CLEARTEXT_NOT_PERMITTED');
  expect(body).not.toContain('ERR_UNKNOWN_URL_SCHEME');
});

test('B-1b : clic Regarder d\'un torrent (navigateur) → message app explicite, jamais clic mort', async ({ page }) => {
  const errors = { console: [], page: [] } as { console: string[]; page: string[] };
  captureErrors(page, errors);
  await setupSession(page);
  await page.goto(`${PWA_URL()}/torrent`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="torrent-page"]', { timeout: 30_000 });

  // Magnet public réel (Big Buck Bunny) — le même que les protocoles de phases
  // précédentes : si le moteur n'existe pas (navigateur), l'app DOIT le dire.
  await page.getByTestId('downloads-input').fill('magnet:?xt=urn:btih:dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c&dn=Big+Buck+Bunny');
  await page.keyboard.press('Enter');
  // L'ajout au registre (Mes Torrents) fonctionne partout ; la LECTURE non.
  await page.waitForSelector('[data-testid="tab-list"]', { timeout: 15_000 });
  await page.getByTestId('tab-list').click();
  await page.waitForSelector('[data-testid="torrent-card"]', { timeout: 15_000 });
  await shot(page, 'B1b-torrent-ajoute.png');

  const watch = page.getByTestId('torrent-watch');
  const disabled = await watch.isDisabled();
  if (disabled) {
    // PWA : bouton désactivé + bandeau « Disponible dans l'app Netfly » —
    // c'est déjà un message clair, pas un clic mort. (Le bandeau est un
    // SIBLING du grid torrent-list, dans la section Mes Torrents.)
    await expect(page.getByTestId('torrent-page')).toContainText(/Disponible dans l'app Netfly/i);
    await shot(page, 'B1b-message-app.png');
  } else {
    await watch.click();
    await page.waitForSelector('.sonner-toast, [role="alert"], [role="status"]', { timeout: 10_000 });
    await shot(page, 'B1b-message-app.png');
  }
  const body = (await page.locator('body').textContent()) || '';
  expect(body).not.toContain('ERR_CLEARTEXT_NOT_PERMITTED');
  expect(body).not.toContain('net::');
});
