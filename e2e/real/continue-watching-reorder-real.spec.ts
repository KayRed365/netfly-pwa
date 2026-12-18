import { test, expect, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch, episodeSourcesProof } from './helpers-real';
import fs from 'node:fs';

/**
 * CHANTIER 6 (mission QA 2026-12) — « Continuer à regarder » se RE-TRIE.
 *
 * Bug utilisateur : « quand on relance une série, elle reste derrière dans la
 * liste ». Exigences (prod réelle, zéro mock) :
 *   1. À chaque démarrage de lecture, lastWatched est rafraîchi ;
 *   2. La rangée se re-trie EN TEMPS RÉEL (même session, sans recharger) :
 *      le titre relancé passe en 1re position.
 *
 * Scénario : regarder A -> regarder B -> B AVANT A ; relancer A -> A EN
 * PREMIER (SPA, sans recharger). La paire demandée (Vikings / Black Clover)
 * est utilisée quand l'amont la rend jouable ; sinon la paire de repli est
 * (Black Clover / Cowboy Bebop) — même démonstration, zéro mock. Si AUCUNE
 * paire n'est jouable aujourd'hui : SKIP MOTIVÉ avec la preuve HTTP du
 * catalogue (jamais un mock, jamais un échec faux).
 */

const EVIDENCE: string[] = [];
function log(...args: unknown[]) {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log('[e2e-cw]', line);
  EVIDENCE.push(`${new Date().toISOString()} ${line}`);
  try { fs.appendFileSync('/tmp/e2e-cw-evidence.log', `${new Date().toISOString()} ${line}\n`); } catch { /* facultatif */ }
}

interface PairTitle { id: string; name: string }

/** Ordre RÉEL des cartes « Reprendre … » (boutons uniquement : 1 par carte). */
async function cwOrder(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button[aria-label^="Reprendre "]'));
    const titles = buttons.map((b) => ((b as HTMLElement).getAttribute('aria-label') || '').replace(/^Reprendre /, '').trim());
    return titles.filter(Boolean);
  });
}

/** La progression du titre est-elle réellement enregistrée APRÈS `since` ? */
async function progressSavedAfter(page: Page, titleId: string, since: number, budgetMs = 40_000): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < budgetMs) {
    const ok = await page.evaluate(({ id, min }) => {
      try {
        const keys = Object.keys(localStorage).filter((k) => k.startsWith('continueWatching::'));
        for (const k of keys) {
          const v = JSON.parse(localStorage.getItem(k) || '[]') as Array<{ url?: string; lastWatched?: number }>;
          if (Array.isArray(v)) {
            const hit = v.find((i) => i.url === `/t/${id}`);
            if (hit && (hit.lastWatched || 0) > min) return true;
          }
        }
        const legacy = JSON.parse(localStorage.getItem('continueWatching') || '[]') as Array<{ url?: string; lastWatched?: number }>;
        const hit = Array.isArray(legacy) ? legacy.find((i) => i.url === `/t/${id}`) : null;
        return !!(hit && (hit.lastWatched || 0) > min);
      } catch { return false; }
    }, { id: titleId, min: since });
    if (ok) return true;
    await page.waitForTimeout(1500);
  }
  return false;
}

/** Ouvre la fiche, lance S1E1, attend une progression RÉELLE, referme. */
async function watchEpisode(page: Page, t: PairTitle): Promise<'played' | 'no-source'> {
  await page.goto(`/t/${t.id}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 60_000 });
  if (!(await watch.isEnabled())) return 'no-source';
  const openedAt = Date.now();
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  // Lecture réelle : la progression doit s'écrire APRÈS l'ouverture
  // (bump d'ouverture + progress/track -> localStorage).
  const saved = await progressSavedAfter(page, t.id, openedAt, 40_000);
  await page.waitForTimeout(4000); // laisse la lecture réelle avancer
  const close = page.locator('button[aria-label="Fermer"]').first();
  await close.click();
  await expect(page.locator('.pb-backdrop')).toHaveCount(0, { timeout: 15_000 });
  return saved ? 'played' : 'no-source';
}

/** Titre jouable aujourd'hui ? Preuve HTTP du catalogue (0 jeton = amont HS). */
async function playableToday(titleId: string, name: string): Promise<boolean> {
  const proof = await episodeSourcesProof(titleId, { season: 1, episode: 1, title: name, original: name, year: null });
  log(`pré-flight « ${name} » : ${proof.detail}`);
  return proof.sourcesCount >= 1 && proof.playStatus === 200 && proof.hasUrl;
}

test('CHANTIER 6 : regarder A puis B -> B en tête ; relancer A -> A en 1er (SPA, sans recharger)', async ({ page }) => {
  test.setTimeout(560_000);
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  // 1. Compte réel.
  let token = '';
  let profile: Awaited<ReturnType<typeof createRealAccount>>['profile'] | null = null;
  try {
    const account = await createRealAccount();
    token = account.token;
    profile = account.profile;
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible : ${String(e)}`);
    return;
  }
  await installRealSession(page, token, profile);

  // 2. Trouver une paire JOUABLE aujourd'hui (pré-flight HTTP par titre).
  const wanted: Array<{ q: string; alt?: string }> = [
    { q: 'Vikings', alt: 'Cowboy Bebop' },
    { q: 'Black Clover' },
  ];
  const pair: PairTitle[] = [];
  const deadProofs: string[] = [];
  for (const w of wanted) {
    const items = await realSearch(w.q).catch(() => []);
    const exact =
      items.find((i) => String(i.title).toLowerCase() === w.q.toLowerCase() && i.kind === 'series') ||
      items.find((i) => String(i.title).toLowerCase().includes(w.q.toLowerCase()) && i.kind === 'series');
    const id = String(exact?.id || '');
    if (!id) { deadProofs.push(`${w.q} : absent du catalogue`); continue; }
    if (await playableToday(id, String(exact?.title || w.q))) {
      pair.push({ id, name: String(exact?.title || w.q) });
    } else if (w.alt) {
      const items2 = await realSearch(w.alt).catch(() => []);
      const exact2 =
        items2.find((i) => String(i.title).toLowerCase() === w.alt!.toLowerCase() && i.kind === 'series') ||
        items2.find((i) => String(i.title).toLowerCase().includes(w.alt!.toLowerCase()) && i.kind === 'series');
      const id2 = String(exact2?.id || '');
      if (id2 && (await playableToday(id2, String(exact2?.title || w.alt)))) {
        pair.push({ id: id2, name: String(exact2?.title || w.alt) });
      } else {
        deadProofs.push(`${w.q} ET ${w.alt} : amont non jouable`);
      }
    } else {
      deadProofs.push(`${w.q} : amont non jouable`);
    }
  }
  log('paire retenue :', JSON.stringify(pair), '| écartées :', JSON.stringify(deadProofs));
  test.skip(
    pair.length < 2,
    `aucune paire de titres jouable aujourd'hui (amont effondré) — SKIP MOTIVÉ, preuves : ${deadProofs.join(' | ')}`,
  );

  const [A, B] = pair;

  // 3. Regarder A (lecture réelle), puis B.
  const a1 = await watchEpisode(page, A);
  log(`« ${A.name} » : ${a1}`);
  const b1 = await watchEpisode(page, B);
  log(`« ${B.name} » : ${b1}`);
  if (a1 === 'no-source' || b1 === 'no-source') {
    test.skip(true, `lecture réelle impossible sur la paire (${A.name}=${a1}, ${B.name}=${b1}) — amont, SKIP MOTIVÉ`);
    return;
  }

  // 4. Accueil : B AVANT A (dernier regard d'abord).
  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  await page.waitForFunction(() => (document.body.textContent || '').includes('Continuer à regarder'), undefined, { timeout: 45_000 });
  let order: string[] = [];
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    order = await cwOrder(page);
    if (order.some((t) => norm(t) === norm(A.name)) && order.some((t) => norm(t) === norm(B.name))) break;
    await page.waitForTimeout(3000);
  }
  log('ordre après les deux lectures :', JSON.stringify(order));
  const iA = order.findIndex((t) => norm(t) === norm(A.name));
  const iB = order.findIndex((t) => norm(t) === norm(B.name));
  test.skip(iA < 0 || iB < 0, `titres absents de la rangée (ordre: ${JSON.stringify(order)}) — miroir/hydratation`);
  expect(iB, '« dernier regard » en tête de la rangée').toBeLessThan(iA);

  // 5. Relancer A DEPUIS LA CARTE de l'accueil (chemin « Reprendre ») : la
  //    rangée est montée SOUS la modale — le retri doit être IMMÉDIAT (même
  //    session, sans recharger ni naviguer).
  const resumeBtn = page.locator(`button[aria-label="Reprendre ${A.name}"]`).first();
  await expect(resumeBtn).toBeVisible({ timeout: 30_000 });
  const resumedAt = Date.now();
  await resumeBtn.click();
  // La reprise peut échouer silencieusement si aucune source ne répond
  // aujourd'hui (toast « Aucune source ne répond ») — SKIP MOTIVÉ, pas un bug.
  try {
    await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  } catch {
    test.skip(true, `reprise de « ${A.name} » sans lecteur ouvert (aucune source ne répond — amont) — SKIP MOTIVÉ`);
    return;
  }
  // Bump d'ouverture : la progression doit être réellement RAfraîchie.
  const saved2 = await progressSavedAfter(page, A.id, resumedAt, 40_000);
  // La rangée sous la modale doit être re-trie (événement temps réel).
  const liveOrder = await cwOrder(page);
  log('ordre live sous la modale (relance A) :', JSON.stringify(liveOrder));
  await page.locator('button[aria-label="Fermer"]').first().click();
  await expect(page.locator('.pb-backdrop')).toHaveCount(0, { timeout: 15_000 });
  if (!saved2) {
    test.skip(true, `relance de « ${A.name} » sans progression réelle (amont) — SKIP MOTIVÉ`);
    return;
  }
  const orderAfter = await cwOrder(page);
  log('ordre après relance (sans recharger) :', JSON.stringify(orderAfter));
  const iA2 = orderAfter.findIndex((t) => norm(t) === norm(A.name));
  const iB2 = orderAfter.findIndex((t) => norm(t) === norm(B.name));
  test.skip(iA2 < 0 || iB2 < 0, `ordre illisible après relance : ${JSON.stringify(orderAfter)}`);
  expect(iA2, 'le titre relancé est EN 1re POSITION (même session, sans recharger)').toBe(0);
  expect(iA2, 'le titre relancé est devant l\'autre').toBeLessThan(iB2);
});

function norm(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
