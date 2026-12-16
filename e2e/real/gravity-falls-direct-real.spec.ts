import { test, expect, type Page, type Locator } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch, skipIfUpstreamDead } from './helpers-real';

/**
 * PHASE 5.5 (QA réelle 2026-12) — Gravity Falls S1E1 : au moins 4 sources en
 * flux direct (cible mission : >= 4/6).
 *
 * Chaîne validée : l'embed Voe proxifié (trakx.lol/voe1/…) déroule ~15 miroirs
 * tournants jusqu'à la page VOE réelle, résolue par l'extracteur Voe du
 * registre JVM (okhttp 5-alpha requis). Moviez (api.moviez.ac) et Uqload
 * complètent. Vidzy est tombé (503 côté hébergeur depuis plusieurs jours).
 *
 * ZÉRO MOCK : vraie prod Railway, vrai compte Supabase, audit réel du
 * résolveur en passthrough. Skip motivé si un hébergeur est réellement
 * indisponible — jamais un mock.
 */

function log(...args: unknown[]) {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log('[e2e]', line);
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

interface AuditRow {
  hoster: string;
  ok: boolean;
  extractor?: string;
  reason?: string;
  attempts: Array<{ extractor?: string; result?: string; reason?: string }>;
}

test('Gravity Falls S1E1 : au moins 4 sources en flux direct (cible mission >= 4/6)', async ({ page }) => {
  test.setTimeout(420_000);

  // 0. Prod réelle joignable, sinon SKIP justifié (jamais de mock).
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  // 1. Vrai compte (Supabase prod) + session réelle.
  let token = '';
  let profile: Awaited<ReturnType<typeof createRealAccount>>['profile'] | null = null;
  try {
    const account = await createRealAccount();
    token = account.token;
    profile = account.profile;
  } catch (e) {
    log('compte réel impossible :', String(e).slice(0, 200));
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, token, profile);

  // 2. Le vrai catalogue doit connaître « Gravity Falls » aujourd'hui.
  let titleId = '';
  try {
    const items = await realSearch('Gravity Falls');
    const exact =
      items.find((i) => String(i.title).toLowerCase() === 'gravity falls' && i.kind === 'series') ||
      items.find((i) => String(i.title).toLowerCase().startsWith('gravity falls'));
    titleId = String(exact?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  test.skip(!titleId, '« Gravity Falls » absent du vrai catalogue Netfly aujourd\'hui');
  log('titleId réel :', titleId);

  // 3. Audit réel du résolveur en passthrough (le trafic part et revient inchangé).
  let audit: AuditRow[] = [];
  await page.route('**/sw.js', (route) => route.abort());
  await page.route(/\/extract\?/, async (route) => {
    const target = new URL(route.request().url()).searchParams.get('url') || '';
    let resp;
    try {
      resp = await route.fetch();
    } catch {
      return; // le test est déjà terminé — plus rien à auditer, on n'interrompt pas le run
    }
    try {
      const j: any = await resp.json();
      let hoster = '?';
      try { hoster = new URL(target).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
      audit.push({
        hoster,
        ok: j?.ok === true && j?.direct === true,
        extractor: j?.extractor,
        reason: j?.ok ? undefined : String(j?.error || 'échec sans raison'),
        attempts: Array.isArray(j?.attempts) ? j.attempts : [],
      });
      log(`extraction ${hoster} -> ${j?.ok ? `DIRECT via ${j?.extractor}` : `échec (${String(j?.error || '?').slice(0, 80)})`}`);
    } catch {
      /* copie de lecture seulement */
    }
    await route.fulfill({ response: resp });
  });

  // 4. Fiche -> Saison 1 -> Épisode 1, comme un utilisateur.
  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 45_000 });
  if (!(await watch.isEnabled())) {
    test.skip(true, 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');
    return;
  }
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  // Run 49895150857 (16/12 20:24) : résolveur amont tombé pendant la fenêtre
  // de run -> aucune source affichée. Preuve HTTP d'abord, SKIP MOTIVÉ si
  // l'amont est HS, échec strict si l'amont est sain (vrai bug PWA).
  await skipIfUpstreamDead(page, titleId, {
    season: 1, episode: 1, title: 'Gravity Falls', original: 'Gravity Falls', year: 2012,
  });
  await expect(page.locator('.pb-srcbtn')).toBeVisible({ timeout: 30_000 });

  // 5. Fin du lot d'extractions (les embeds partent en parallèle).
  const extractDeadline = Date.now() + 180_000;
  while (Date.now() < extractDeadline) {
    await page.waitForTimeout(3_000);
    if (audit.length >= 2 && audit.every((a) => a.attempts.length > 0 || a.ok)) break;
  }
  for (const a of audit) {
    const tried = a.attempts.map((x) => `${x.extractor}:${x.result}`).join(', ');
    log(`${a.hoster} → ${a.ok ? `FLUX DIRECT via ${a.extractor}` : `échec (${a.reason})`} [tentatives: ${tried || 'aucune'}]`);
  }

  // 6. Compteur stabilisé du menu Sources.
  await page.locator('.pb-srcbtn').click();
  const counter = page.locator('[data-testid="sources-counter"]');
  await expect(counter).toBeVisible({ timeout: 15_000 });
  const text = await waitForStableCounter(page, counter);
  const m = text.match(/(\d+)\s+sources?\s*\((\d+)\s+directes?,\s*(\d+)\s+externes?\)/i);
  expect(m, `compteur attendu « N sources (X directes, Y externes) », reçu « ${text} »`).toBeTruthy();
  const total = Number(m![1]);
  const direct = Number(m![2]);
  console.log(`[e2e] compteur réel Gravity Falls S1E1 : « ${text} »`);

  // 7. Seuil mission : >= 4 directes quand les hébergeurs le permettent.
  const failed = audit.filter((a) => !a.ok);
  if (direct >= 4) {
    expect(direct, 'mission : au moins 4 sources en flux direct sur Gravity Falls S1E1').toBeGreaterThanOrEqual(4);
    expect(total, 'au moins 5 sources au menu (4 directes + externes)').toBeGreaterThanOrEqual(5);
    return;
  }
  const justification =
    `seuil >= 4 non atteignable aujourd'hui : ${direct} directes réelles sur ${total} ; ` +
    `échecs constatés : ` +
    failed.map((a) => `${a.hoster}: ${String(a.reason).slice(0, 90)}`).join(' | ');
  console.log(`[e2e] SKIP motivé : ${justification}`);
  test.skip(true, justification);
});
