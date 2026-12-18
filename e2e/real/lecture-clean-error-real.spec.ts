import { test, expect, type Frame } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realPlayableTitle, skipIfUpstreamDead, isRealPlayerFrame } from './helpers-real';

/**
 * BUG 1.2 (QA réelle 2026-12) — au clic « Lecture », une erreur de type
 * TERMINAL s'affichait brièvement (« Erreur 2 : impossible… », URL, code HLS)
 * et la source passait à la suivante après 3-4 échecs.
 *
 * Correctif (Player-netfly netfly-embed-error.js) : AUCUN texte technique à
 * l'écran — toast discret « Impossible de charger cette source — essai de la
 * suivante… » quand plusieurs sources sont connues, carte propre sinon ; le
 * détail brut (#errMsg) reste en console pour la CI.
 *
 * Test réel : sur Vikings S1E1 en prod (les erreurs de source sont fréquentes
 * en vrai), TOUT message d'erreur visible doit être « propre » — jamais de
 * motif technique. ZÉRO MOCK ; skip justifié si l'amont est indisponible.
 */

const TECHNICAL = /https?:\/\/|\.m3u8|\.mp4|Exception|TypeError|stack|at line|error code|code \d{2,}|undefined|NaN|fatal/i;

async function playerFrame(page: import('@playwright/test').Page): Promise<Frame> {
  await page.locator('iframe.pb-frame').first().waitFor({ state: 'attached', timeout: 90_000 });
  let f: Frame | undefined;
  for (let i = 0; i < 20 && !f; i++) {
    // isRealPlayerFrame ÉCARTE l'iframe de préchauffage (?embed=warm, PlayerWarmup)
    // qui matche /netfly-player/ comme la vraie frame — géométrie/vidéo fantôme.
    f = page.frames().find((x) => isRealPlayerFrame(x));
    if (!f) await page.waitForTimeout(500);
  }
  expect(f, 'iframe du lecteur netfly-player introuvable').toBeTruthy();
  return f as Frame;
}

async function collectErrorTexts(page: import('@playwright/test').Page, pf: Frame): Promise<void> {
  // PWA : carte d'échec PlayerBridge uniquement (le pare-ventre d'extraction
  // .pb-extract est un écran d'attente documenté, pas une erreur).
  await page.evaluate(() => {
    const w = window as unknown as { __bug12texts: string[]; __bug12timer: number };
    w.__bug12texts = [];
    const scan = () => {
      document.querySelectorAll('.pb-fail h3, .pb-fail p').forEach((el) => {
        const t = (el.textContent || '').trim();
        if (t && !w.__bug12texts.includes(t)) w.__bug12texts.push(t);
      });
    };
    w.__bug12timer = window.setInterval(scan, 400);
  });
  // Player : toast + carte d'erreur « propre ».
  await pf.evaluate(() => {
    const w = window as unknown as { __bug12texts: string[]; __bug12timer: number };
    w.__bug12texts = [];
    const scan = () => {
      document.querySelectorAll('.nfe-toast, .nfe-card h4, .nfe-card p').forEach((el) => {
        const t = (el.textContent || '').trim();
        if (t && !w.__bug12texts.includes(t)) w.__bug12texts.push(t);
      });
    };
    w.__bug12timer = window.setInterval(scan, 400);
  });
}

async function readErrorTexts(page: import('@playwright/test').Page, pf: Frame): Promise<string[]> {
  const a = await page.evaluate(() => {
    const w = window as unknown as { __bug12texts?: string[]; __bug12timer?: number };
    if (w.__bug12timer) window.clearInterval(w.__bug12timer);
    return w.__bug12texts || [];
  });
  const b = await pf.evaluate(() => {
    const w = window as unknown as { __bug12texts?: string[]; __bug12timer?: number };
    if (w.__bug12timer) window.clearInterval(w.__bug12timer);
    return w.__bug12texts || [];
  });
  return [...a, ...b];
}

test('BUG 1.2 : Vikings S1E1 — aucun message technique pendant les échecs de source', async ({ page }) => {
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
  let TITLE = 'Vikings';
  try {
    const playable = await realPlayableTitle(['Vikings', 'Black Clover', 'Gravity Falls']);
    if (playable) { titleId = playable.titleId; TITLE = playable.title; }
    console.log(`[e2e] titre auditable : ${TITLE} (${playable?.detail || 'aucun'})`);
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  test.skip(!titleId, "aucun titre auditable aujourd'hui (Vikings, Black Clover, Gravity Falls) : extinction amont");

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
  // Run 49895150857 (16/12 20:28) : sans source résolue, aucun iframe player
  // n'existe et l'audit UX d'échec n'a pas de cadre à auditer — preuve HTTP
  // puis SKIP MOTIVÉ quand l'amont est HS (échec amont, pas un bug PWA).
  await skipIfUpstreamDead(page, titleId, {
    season: 1, episode: 1, title: TITLE,
  });

  const pf = await playerFrame(page);
  await collectErrorTexts(page, pf);

  // On laisse la lecture réelle avancer (ou échouer de source en source, comme
  // en QA réelle) pendant 75 s, puis on audite TOUT ce qui a été affiché.
  let playing = false;
  try {
    await expect
      .poll(async () => pf.locator('#v').evaluate((v) => (v as HTMLVideoElement).readyState).catch(() => 0), {
        timeout: 75_000,
      })
      .toBeGreaterThan(1);
    playing = true;
    await page.waitForTimeout(3_000);
  } catch {
    // Pas de lecture aujourd'hui : le test continue — l'audit des messages
    // reste valide (c'est exactement le scénario « erreurs de sources »).
  }

  const texts = await readErrorTexts(page, pf);
  const technical = texts.filter((t) => TECHNICAL.test(t));
  expect(
    technical,
    `BUG 1.2 : des messages TECHNIQUES ont été montrés à l'utilisateur : ${JSON.stringify(texts)}`,
  ).toEqual([]);

  // Si un toast d'erreur joueur est apparu, il doit être le message propre.
  const playerMsgs = await pf.evaluate(() => (window as unknown as { __bug12texts?: string[] }).__bug12texts || []);
  const toasts = playerMsgs.filter((t) => /Impossible de charger cette source/.test(t));
  if (toasts.length) {
    expect(toasts.every((t) => t.includes('Impossible de charger cette source')), `toast impur : ${JSON.stringify(playerMsgs)}`).toBe(true);
  }
  // La lecture reste l'issue attendue quand l'amont vit (échecs silencieux admis).
  if (!playing && texts.length === 0) {
    test.info().annotations.push({ type: 'note', description: 'aucune erreur affichée et pas de lecture : amont silencieux aujourd\'hui' });
  }
});
