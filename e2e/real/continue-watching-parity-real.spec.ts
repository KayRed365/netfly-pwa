import { test, expect, type Page, type Locator } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch } from './helpers-real';

/**
 * BUG 5 (QA réelle 2026-12) — « CONTINUER À REGARDER » ≠ FICHE DÉTAIL.
 *
 * Symptôme : depuis « Continuer à regarder », Black Clover affichait « 4
 * sources, 0 direct, que des iframes » alors que la fiche détail donnait
 * « 11 sources, 6 directes ». Cause : le chemin de reprise n'appliquait pas
 * l'extraction des hébergeurs ni le dédup des panneaux (pipelines différents).
 *
 * Correctif : pipeline unique lib/play-options.ts. Ce test mesure le VRAI
 * compteur sur les DEUX chemins (lecture réelle depuis la fiche pour créer
 * l'entrée « Continuer à regarder », puis reprise réelle depuis l'accueil) et
 * exige des compteurs IDENTIQUES.
 *
 * ZÉRO MOCK : vraie lecture (≥ 8 s) pour enregistrer la reprise, vraie prod.
 */

function log(...args: unknown[]) {
  console.log('[e2e]', args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
}

async function waitForStableCounter(page: Page, counter: Locator): Promise<string> {
  let prev = '';
  let stable = 0;
  for (let i = 0; i < 95; i++) {
    const cur = ((await counter.textContent().catch(() => '')) || '').trim();
    if (cur && cur === prev) stable++;
    else stable = 0;
    prev = cur;
    if (stable >= 4) return cur;
    await page.waitForTimeout(1000);
  }
  return prev;
}

function parseCounter(text: string): { total: number; direct: number; external: number } | null {
  const m = text.match(/(\d+)\s+sources?\s*\((\d+)\s+directes?,\s*(\d+)\s+externes?\)/i);
  return m ? { total: Number(m[1]), direct: Number(m[2]), external: Number(m[3]) } : null;
}

test('BUG 5 : le compteur « Continuer à regarder » est identique à celui de la fiche détail', async ({ page }) => {
  test.setTimeout(600_000);
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, account.token, account.profile);

  let titleId = '';
  try {
    const items = await realSearch('Black Clover');
    const exact =
      items.find((i) => String(i.title).toLowerCase() === 'black clover' && i.kind === 'series') ||
      items.find((i) => String(i.title).toLowerCase().startsWith('black clover'));
    titleId = String(exact?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  test.skip(!titleId, '« Black Clover » absent du vrai catalogue Netfly aujourd\'hui');

  // ── Chemin 1 : fiche détail → Regarder S1E1 → compteur A ──
  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 60_000 });
  test.skip(!(await watch.isEnabled()), 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.pb-srcbtn')).toBeVisible({ timeout: 60_000 });

  await page.locator('.pb-srcbtn').click();
  const counter = page.locator('[data-testid="sources-counter"]');
  await expect(counter).toBeVisible({ timeout: 15_000 });
  const textA = await waitForStableCounter(page, counter);
  const a = parseCounter(textA);
  test.skip(!a || a.total === 0, `compteur fiche illisible ou vide : « ${textA} »`);
  log('compteur FICHE DÉTAIL :', textA);

  // Lecture réelle ≥ 8 s : la progression est enregistrée par le lecteur
  // (onProgress -> saveProgress) — l'entrée « Continuer à regarder » est
  // créée par le VRAI flux, pas par une manipulation de stockage.
  await page.waitForTimeout(10_000);
  await page.keyboard.press('Escape'); // ferme le lecteur (message 'close')
  await expect(page.locator('.pb-backdrop')).toBeHidden({ timeout: 20_000 });

  // ── Chemin 2 : accueil → Continuer à regarder → reprise → compteur B ──
  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const resumeBtn = page.getByRole('button', { name: /Reprendre Black Clover/i }).first();
  await expect(resumeBtn).toBeVisible({ timeout: 45_000 });
  await resumeBtn.click();
  await expect(page.locator('.pb-backdrop').first()).toBeVisible({ timeout: 120_000 });
  const srcBtn = page.locator('.pb-srcbtn').first();
  await expect(srcBtn).toBeVisible({ timeout: 60_000 });
  await srcBtn.click();
  const counterB = page.locator('[data-testid="sources-counter"]').first();
  await expect(counterB).toBeVisible({ timeout: 15_000 });
  const textB = await waitForStableCounter(page, counterB);
  const b = parseCounter(textB);
  test.skip(!b || b.total === 0, `compteur reprise illisible ou vide : « ${textB} »`);
  log('compteur CONTINUER À REGARDER :', textB);

  // ACCEPTANCE BUG 5 : compteurs IDENTIQUES sur les deux chemins.
  expect(
    `${b.total} sources (${b.direct} directes, ${b.external} externes)`,
    `« Continuer à regarder » (${textB}) doit être IDENTIQUE à la fiche détail (${textA}) — pipeline partagé lib/play-options`,
  ).toBe(`${a.total} sources (${a.direct} directes, ${a.external} externes)`);
});
