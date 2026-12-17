import { test, expect, type Frame, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch, skipIfUpstreamDead, isRealPlayerFrame } from './helpers-real';

/**
 * PHASE 2.2 (QA réelle 2026-12-17) — la qualité AFFICHÉE est la qualité JOUÉE.
 *
 * Parcours réel (zéro mock) sur Vikings S1E1 :
 *  1. on choisit la source directe dont le label annonce la plus haute
 *     résolution (idéalement « 1080p ») ;
 *  2. après ≥ 3 s de lecture réelle, on lit video.videoHeight DANS l'iframe
 *     (mesure honnête, fonctionne cross-origin) ;
 *  3. le badge PERMANENT « Qualité réelle » doit afficher cette hauteur
 *     réelle — jamais le label annoncé si l'amont ment (ex. manifeste
 *     « 1080p » encodé en 360p) ;
 *  4. tout écart > 100 px doit avoir produit le log `[quality-mismatch]`.
 *
 * Skip justifié si prod/amont indisponible ou aucune source directe jouable.
 */

async function playerFrame(page: Page): Promise<Frame> {
  await page.locator('iframe.pb-frame').first().waitFor({ state: 'attached', timeout: 90_000 });
  let f: Frame | undefined;
  for (let i = 0; i < 20 && !f; i++) {
    f = page.frames().find((x) => isRealPlayerFrame(x));
    if (!f) await page.waitForTimeout(500);
  }
  expect(f, 'iframe du lecteur netfly-player introuvable').toBeTruthy();
  return f as Frame;
}

const mismatchLogs: string[] = [];

test('PHASE 2.2 : le badge « Qualité réelle » affiche la hauteur réellement décodée', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);
  page.on('console', (msg) => {
    if (msg.text().includes('[quality-mismatch]')) mismatchLogs.push(msg.text());
  });

  let account: Awaited<ReturnType<typeof createRealAccount>>;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, account.token, account.profile as never);

  const items = await realSearch('Vikings');
  const exact =
    items.find((i) => String(i.title).toLowerCase() === 'vikings' && i.kind === 'series') ||
    items.find((i) => String(i.title).toLowerCase().startsWith('vikings'));
  const titleId = String(exact?.id || '');
  test.skip(!titleId, '« Vikings » absent du vrai catalogue Netfly aujourd\'hui');

  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 45_000 });
  if (!(await watch.isEnabled())) test.skip(true, 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  await skipIfUpstreamDead(page, titleId, {
    season: 1, episode: 1, title: 'Vikings', original: 'Vikings', year: 2013,
  });
  const frame = await playerFrame(page);

  // Lecture réelle d'au moins 3 s (le player doit décoder).
  await expect
    .poll(async () => frame.evaluate(() => {
      const v = document.querySelector('video') as HTMLVideoElement | null;
      return v ? (v.readyState >= 2 && v.currentTime > 3 ? v.videoHeight || 0 : 0) : 0;
    }), { timeout: 60_000, message: 'pas de lecture réelle (readyState < 2 ou currentTime ≤ 3 s)' })
    .toBeGreaterThan(0);

  // La lecture a démarré sur la source par défaut : on choisit la source
  // directe la plus haute annoncée (idéalement 1080p) pour éprouver le
  // scénario « label vs réel ». La hauteur du MENU peut venir de la sonde
  // (probed) et non du label : on lit le TEXTE DU LABEL seul pour savoir si
  // l'amont DECLARE une résolution (c'est lui que [quality-mismatch] juge).
  await page.locator('.pb-srcbtn').click();
  const itemsMenu = page.locator('[data-testid="source-item"][data-source-kind="direct"]');
  await expect(itemsMenu.first()).toBeVisible({ timeout: 10_000 });
  const n = await itemsMenu.count();
  let pick = 0;
  let best = -1;
  let labelDeclared = 0;
  for (let i = 0; i < n; i++) {
    const el = itemsMenu.nth(i);
    const info = await el.evaluate((node) => {
      const span = node.querySelector('span');
      const small = span?.querySelector('small');
      const label = (span?.childNodes[0]?.textContent || '').trim();
      return { label, menu: (node.textContent || '').replace(/\s+/g, ' ') };
    }).catch(() => ({ label: '', menu: '' }));
    const menuH = (info.menu.match(/(\d{3,4})p/) || [])[1];
    const labelH = (info.label.match(/(2160|1440|1080|720|576|480|360|240)\s*p/i) || [])[1];
    const h = menuH ? parseInt(menuH, 10) : 0;
    if (h > best) { best = h; pick = i; labelDeclared = labelH ? parseInt(labelH, 10) : 0; }
  }
  const pickedText = ((await itemsMenu.nth(pick).textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
  const declared = labelDeclared;
  await itemsMenu.nth(pick).click();

  // ≥ 3 s de lecture sur la source choisie, puis mesure réelle.
  await page.waitForTimeout(3_500);
  const realHeight = await frame.evaluate(() => (document.querySelector('video') as HTMLVideoElement | null)?.videoHeight || 0);
  expect(
    realHeight,
    `aucune hauteur réellement décodée après 3 s sur « ${pickedText} »`,
  ).toBeGreaterThan(0);
  test.info().annotations.push({ type: 'measure', description: `source annoncée=${declared || '?'}p · réel=${realHeight}p` });

  // Le badge PERMANENT affiche la hauteur RÉELLE (le label annoncé, s'il
  // mentait, ne doit jamais apparaître comme « Qualité réelle »).
  const badge = page.locator('[data-testid="real-quality"]').first();
  await expect(badge).toBeVisible({ timeout: 15_000 });
  const badgeText = ((await badge.textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
  expect(
    badgeText,
    `le badge doit afficher la hauteur réelle (${realHeight}p), reçu : « ${badgeText} »`,
  ).toContain(`${realHeight}p`);
  if (declared >= 720 && Math.abs(declared - realHeight) > 100) {
    // Scénario exact du recadrage : le LABEL annonce ≥ 720p mais le flux réel
    // est plus bas — le badge ne doit pas répéter le mensonge et
    // [quality-mismatch] doit avoir été tracé par le pont.
    expect(
      badgeText.includes(`${declared}p`),
      `le badge ne doit PAS répéter le label annoncé (${declared}p) quand le flux réel est ${realHeight}p`
    ).toBe(false);
    expect(
      mismatchLogs.length,
      'un écart > 100 px doit tracer [quality-mismatch]',
    ).toBeGreaterThan(0);
  }
  // Quelle que soit la source, le badge permanent reste visible en mode
  // cinéma (il ne disparaît plus avec le pied de fenêtre).
  await page.locator('button[aria-label="Mode cinéma"]').click();
  const badgeCinema = page.locator('[data-testid="real-quality"]').first();
  await expect(badgeCinema).toBeVisible({ timeout: 10_000 });
  expect(
    ((await badgeCinema.textContent().catch(() => '')) || '').replace(/\s+/g, ' '),
    'le badge cinéma affiche la même hauteur réelle',
  ).toContain(`${realHeight}p`);
});
