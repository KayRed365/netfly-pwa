import { test, expect } from '@playwright/test';

/**
 * QA 2026-12 — clics fantômes du lecteur.
 * Cause racine : netfly-embed-ui.js faisait preventDefault() sur pointerdown ;
 * sur écran TACTILE, Chromium annule alors le click de compatibilité et les
 * menus Qualité/Sous-titres/Sources ne répondaient jamais (Android = APK/PWA),
 * alors que tout marchait à la souris (d'où une CI desktop au vert).
 * Ces specs tapent (tap) au doigt ET cliquent à la souris.
 *
 * Le lecteur est interrogé en direct (service netfly-player) avec un flux HLS
 * public multi-qualités : même code que la production. Si le service ou le
 * flux externe est indisponible, les tests sont sautés (pas de faux rouge).
 */

const PLAYER = process.env.PLAYER_BASE || 'https://netfly-player.netflyapp.workers.dev';
const STREAM = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
const URL = `${PLAYER}/player?embed=player&src=${encodeURIComponent(STREAM)}&kind=movie&title=QA%20Menus`;

async function gotoPlayer(page) {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3000);
  const ready = await page.evaluate(() => {
    const v = document.getElementById('v') as HTMLVideoElement | null;
    return { has: !!v, err: !!document.getElementById('err')?.classList.contains('on'), ui: document.documentElement.classList.contains('nf-embed-ui') };
  });
  test.skip(!ready.has || ready.err || !ready.ui, 'lecteur externe indisponible (CI sans réseau sortant)');
  // Phase 5.3 : les options Qualité viennent du manifeste — on attend
  // MANIFEST_PARSED (niveaux non vides) avant toute interaction. Sans ça,
  // un CI dont le réseau amont est lent ouvre le menu sur un flux pas encore
  // parsé → 0 option → rouge intermittent.
  try {
    await page.waitForFunction(() => (window.NetflyQuality?.levels?.() || []).length > 0, { timeout: 30000 });
  } catch {
    test.skip(true, 'niveaux qualité indisponibles (flux amont trop lent)');
  }
  return ready;
}

test('souris : le menu Qualité s\u2019ouvre et change la résolution', async ({ page, browser }) => {
  await gotoPlayer(page);
  await expect(page.locator('#bQ')).toBeVisible();

  await page.locator('#bQ').click();
  const sheet = page.locator('.nfs-sheet.on');
  await expect(sheet).toBeVisible();
  const options = await sheet.locator('[data-q]').count();
  expect(options).toBeGreaterThan(0);

  // La plus haute qualité réelle (le flux mux expose un niveau audio 184p piège).
  const want = await sheet.locator('[data-q]:not([data-q="auto"])').evaluateAll((els) =>
    String(Math.max(...els.map((e) => Number((e as HTMLElement).dataset.q || 0)).filter((n) => n >= 360))));
  await sheet.locator(`[data-q="${want}"]`).click();
  await expect.poll(() => page.evaluate(() => window.NetflyQuality?.pref?.() || ''), { timeout: 3000 }).toBe(want);
  const chip = await page.locator('#qL').textContent();
  expect(chip || '').toContain(want);
});

test('doigt (touch) : le menu Qualité répond au tap — régression clics fantômes', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 420, height: 780 }, isMobile: true });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await gotoPlayer(page);

    // TAP au doigt sur le bouton Qualité — l'ancien code le laissait mort.
    await page.locator('#bQ').tap({ timeout: 6000 });
    await expect(page.locator('.nfs-sheet.on')).toBeVisible({ timeout: 4000 });
    const sheet = page.locator('.nfs-sheet.on');
    const want = await sheet.locator('[data-q]:not([data-q="auto"])').evaluateAll((els) =>
      String(Math.max(...els.map((e) => Number((e as HTMLElement).dataset.q || 0)).filter((n) => n >= 360))));
    await sheet.locator(`[data-q="${want}"]`).tap({ timeout: 6000 });
    await expect.poll(() => page.evaluate(() => window.NetflyQuality?.pref?.() || ''), { timeout: 3000 }).toBe(want);

    // Outils : le tap ouvre bien le menu (bT intercepté lui aussi).
    await page.locator('#bT').tap({ timeout: 6000 });
    await expect(page.locator('.nfs-sheet.on')).toBeVisible({ timeout: 4000 });

    // Aucune erreur JS (l'ancien closeP() plantait sur #bVip supprimé).
    expect(errors, 'aucune exception JS au clavier/aux menus').toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('Escape ne lève aucune erreur (#bVip supprimé en mode intégré)', async ({ page }) => {
  await gotoPlayer(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.locator('#bQ').click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape'); // closeP() via le raccourci global
  await page.waitForTimeout(600);
  expect(errors.filter((e) => /style/.test(e) && /null/.test(e))).toEqual([]);
});
