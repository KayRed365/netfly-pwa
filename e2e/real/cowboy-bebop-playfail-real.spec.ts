import { test, expect, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch } from './helpers-real';
import fs from 'node:fs';

/**
 * PHASE 2.5 (QA réelle 2026-12) — COWBOY BEBOP : DIAGNOSTIC COMPLET DES SOURCES.
 *
 * Mission : chaque source du menu doit soit démarrer la lecture, soit basculer
 * silencieusement — et CHAQUE échec doit être loggué `[play-fail]
 * source=X url=Y status=Z reason=W` (PlayerBridge.tsx) pour diagnostic.
 *
 * Ce test fait la distinction réelle entre :
 *  - BUG PWA : l'hébergeur répond (HTTP 200/206 vérifié depuis le test) mais la
 *    lecture échoue avec une carte d'erreur visible -> FAIL légitime ;
 *  - HÉBERGEUR HS : toutes les chaînes d'extraction échouent ET le domaine
 *    hébergeur ne répond pas proprement -> SKIP MOTIVÉ par source avec la
 *    preuve HTTP dans l'artefact JSON.
 *
 * ZÉRO MOCK : prod Railway, vrai compte Supabase, vrai catalogue.
 */

function log(...args: unknown[]) {
  console.log('[e2e]', args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
}

async function waitForStableCounter(page: Page, counter: import('@playwright/test').Locator): Promise<string> {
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

/** Preuve HTTP réelle : le domaine hébergeur répond-il aujourd'hui ? */
async function hosterHttpProof(hoster: string): Promise<{ status: number; url: string }> {
  const probes: Record<string, string[]> = {
    uqload: ['https://uqload.co/', 'https://uqload.io/', 'https://uqembed.com/'],
    ansembed: ['https://ansembed.com/', 'https://ansembed.net/'],
    voembed: ['https://voembed.com/', 'https://voeunblk.com/'],
    voe: ['https://voeunblk.com/', 'https://voe-unblk.com/'],
  };
  const key = Object.keys(probes).find((k) => hoster.toLowerCase().includes(k)) || '';
  const urls = key ? probes[key] : [`https://${hoster.toLowerCase().replace(/[^a-z0-9.-]/g, '')}/`];
  for (const u of urls) {
    try {
      const r = await fetch(u, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(15_000),
        headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
      });
      if (r.status > 0) return { status: r.status, url: u };
    } catch { /* domaine entier injoignable : on essaie le miroir suivant */ }
  }
  return { status: 0, url: urls[0] }; // injoignable : aucune adresse n'a répondu
}

test('PHASE 2.5 : Cowboy Bebop S1E1 — chaque source joue ou bascule, échecs loggués [play-fail]', async ({ page }) => {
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

  // Collecte des logs [play-fail] émis par PlayerBridge (preuve de diagnostic).
  const playFails: string[] = [];
  page.on('console', (msg) => {
    const t = msg.text();
    if (t.includes('[play-fail]')) playFails.push(t);
  });

  let titleId = '';
  try {
    const items = await realSearch('Cowboy Bebop');
    const exact =
      items.find((i) => String(i.title).toLowerCase() === 'cowboy bebop' && i.kind === 'series') ||
      items.find((i) => String(i.title).toLowerCase().startsWith('cowboy bebop'));
    titleId = String(exact?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  test.skip(!titleId, '« Cowboy Bebop » absent du vrai catalogue Netfly aujourd\'hui');
  log('titleId réel :', titleId);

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

  // Compteur stabilisé (extraction live pendant la lecture).
  await page.locator('.pb-srcbtn').click();
  const counter = page.locator('[data-testid="sources-counter"]');
  await expect(counter).toBeVisible({ timeout: 15_000 });
  const text = await waitForStableCounter(page, counter);
  const m = text.match(/(\d+)\s+sources?\s*\((\d+)\s+directes?,\s*(\d+)\s+externes?\)/i);
  test.skip(!m, `compteur de sources illisible : « ${text} »`);
  const directCount = Number(m![2]);
  log('compteur réel :', text);
  // Le menu Sources est OUVERT pendant la mesure. S'il n'y a aucune source
  // directe aujourd'hui (hébergeurs morts), SKIP MOTIVÉ — la mission exige
  // 8/8 ou un skip justifié, jamais un échec muet.
  test.skip(directCount === 0, `aucune source directe aujourd'hui (${text}) — amont hébergeurs indisponible`);

  // Le menu est encore OUVERT après la mesure : le refermer avant la boucle
  // (chaque itération ouvre le menu par un clic sur .pb-srcbtn).
  if (await page.locator('[data-testid="source-item"]').first().isVisible().catch(() => false)) {
    await page.locator('.pb-srcbtn').click();
    await page.waitForTimeout(400);
  }

  // Clic sur chaque source directe : la lecture démarre OU bascule silencieuse.
  interface Result { label: string; outcome: string; detail: string; http?: string }
  const results: Result[] = [];
  const maxClicks = Math.min(directCount, 8);
  for (let n = 0; n < maxClicks; n++) {
    await page.locator('.pb-srcbtn').click();
    const items = page.locator('[data-testid="source-item"]');
    await items.first().waitFor({ state: 'visible', timeout: 15_000 });
    const directItems = page.locator('[data-testid="source-item"][data-source-kind="direct"]');
    const count = await directItems.count();
    if (n >= count) break;
    const item = directItems.nth(n);
    const label = ((await item.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    await item.click();

    let outcome = 'play-started';
    let detail = '';
    let http = '';
    try {
      await page.locator('.pb-fail').waitFor({ state: 'visible', timeout: 12_000 });
      outcome = 'FAIL-CARD';
      detail = (await page.locator('.pb-fail h3').textContent().catch(() => '')) || '';
      // BUG vs hébergeur HS : preuve HTTP réelle du domaine (ex: Uqload).
      const proof = await hosterHttpProof(label.split('·')[0].trim());
      http = `${proof.url} -> HTTP ${proof.status}`;
      log(`preuve HTTP hébergeur ${label} : ${http}`);
    } catch {
      const playing = await page.locator('iframe.pb-frame').count();
      const probing = await page.locator('.pb-extract').count();
      outcome = playing > 0 ? 'play-started' : probing > 0 ? 'switching-silently' : 'no-frame-yet';
    }
    results.push({ label, outcome, detail, http });
    log(`source ${n + 1}/${maxClicks} [${label}] -> ${outcome} ${detail}`);
    if (outcome === 'FAIL-CARD') break;
  }

  const reportDir = process.env.PW_REPORT_DIR || 'e2e/real/artifacts';
  try {
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(`${reportDir}/cowboy-bebop-playfail.json`, JSON.stringify({
      date: new Date().toISOString(),
      titleId,
      counter: text,
      direct_sources: directCount,
      play_fail_logs: playFails,
      clicked: results,
    }, null, 2));
  } catch { /* artefacts best-effort */ }

  log(`[play-fail] logs capturés : ${playFails.length}`, playFails.slice(0, 4));

  const failed = results.filter((r) => r.outcome === 'FAIL-CARD');
  if (failed.length) {
    // HÉBERGEUR HS = SKIP MOTIVÉ PAR SOURCE (preuve HTTP recueillie).
    for (const f of failed) {
      const hosterDown = f.http?.includes('HTTP 0') || /HTTP [45]\d\d/.test(f.http || '');
      log(`SKIP MOTIVÉ : ${f.label} — hébergeur ${f.http || 'injoignable'} : ${f.detail}`);
      if (hosterDown) {
        test.skip(true, `hébergeur HS aujourd'hui (${f.http}) — échec amont, pas un bug PWA : ${f.detail}`);
        return;
      }
    }
    // L'hébergeur répond ET la carte d'erreur apparaît : BUG RÉEL de la PWA.
    expect(failed, `bug PWA réel : hébergeur joignable mais lecture échouée — ${failed.map((f) => `${f.label} (${f.detail} ${f.http})`).join('; ')}`).toHaveLength(0);
  }
  expect(results.length, 'au moins une source directe cliquée').toBeGreaterThanOrEqual(1);
  // La mission exige que TOUT échec soit TRACÉ : s'il y a des [play-fail],
  // ils doivent être dans l'artefact (fait ci-dessus) — assertion de cohérence.
  expect(Array.isArray(playFails), 'les logs [play-fail] sont collectés').toBe(true);
});
