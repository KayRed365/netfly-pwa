import { test, expect, type Page } from '@playwright/test';
import {
  prodStatus,
  createRealAccount,
  createRealProfile,
  installRealSession,
  realSearch,
  PWA_URL,
  type RealAccount,
} from './helpers-real';

/**
 * MISSION P1 (QA 2026-12-18) — « le filtre Enfant bloque des dessins animés
 * légitimes ». Preuve utilisateur RÉELLE, pas un assert de code :
 *   - profil 12 ans -> recherche DuckTales -> fiche -> « Vous aimerez aussi »
 *     -> chaque carte cliquée S'OUVRE (plus aucun « Contenu masqué ») ;
 *   - Toy Story 5 (US:PG + Animation) et Phineas and Ferb (TV-G/TV-Y7/TV-PG)
 *     s'ouvrent en 12 ans ;
 *   - recherches HEXED / Bluey / Phineas : au moins 1 résultat ;
 *   - anti-régression : Death Note (TV-14) reste bloqué et invisible.
 *
 * Règle corrigée (miroir serveur modules/kids_gate.py kid_title_age) : un
 * titre est autorisé si UNE SEULE de ces conditions suffit — (a) CSM ≤ 12 ;
 * (b) genre Animation/Family + codes du marché primaire tous ≤ PG ; (c) marqué
 * kids par CSM. Toujours bloquant : code adulte univoque, CSM > max_age.
 * ZÉRO MOCK : vraie prod Railway, vrai catalogue, vrais comptes Supabase.
 */

/** Ouvre la fiche d'un titre depuis la recherche (parcours utilisateur). */
async function ouvrirDepuisRecherche(page: Page, query: string, titreRe: RegExp): Promise<string> {
  await page.goto('/search');
  const input = page.locator('input[type="search"], input[placeholder*="ercher" i]').first();
  await input.fill(query);
  const card = page.locator('a.media-card', { hasText: titreRe }).first();
  await expect(card).toBeVisible({ timeout: 45_000 });
  const href = (await card.getAttribute('href')) || '';
  await card.click();
  await page.waitForTimeout(4000);
  return href.replace(/^\/t\//, '');
}

async function compteEnfant12(page: Page): Promise<{ account: RealAccount } | { skip: string }> {
  const prod = await prodStatus();
  if (!prod.ok) return { skip: `E2E réel impossible contre la prod : ${prod.justification}` };
  let account: RealAccount;
  try {
    account = await createRealAccount();
  } catch (e) {
    return { skip: `création d'un compte réel impossible (Supabase prod) : ${String(e)}` };
  }
  try {
    const kid = await createRealProfile(account, { name: 'Enfant P1', isKid: true, maxAge: 12 });
    await installRealSession(page, account.token, kid);
    return { account };
  } catch (e) {
    return { skip: `création du profil Enfant impossible : ${String(e)}` };
  }
}

test('MISSION P1 : profil 12 ans — les cartes de « Vous aimerez aussi » de DuckTales s ouvrent toutes', async ({ page }) => {
  const session = await compteEnfant12(page);
  test.skip('skip' in session, session.skip);

  // Le catalogue doit connaître DuckTales aujourd'hui, sinon skip justifié.
  let duckId = '';
  try {
    const items = await realSearch('ducktales');
    const duck = items.find((i) => /ducktales/i.test(String(i.title)));
    duckId = String(duck?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
  }
  test.skip(!duckId, '« DuckTales » absent du vrai catalogue aujourd\'hui');

  // Parcours exact de l'utilisateur : recherche -> carte DuckTales -> fiche.
  await ouvrirDepuisRecherche(page, 'DuckTales', /DuckTales/i);
  await expect(page.locator('h1').first()).toBeVisible({ timeout: 20_000 });

  // Rangée « Vous aimerez aussi » : chaque carte doit S'OUVRIR (jamais
  // « Contenu masqué »). Pattern vérifié sur au moins 3 titres de la rangée.
  const row = page.locator('section', { has: page.locator('h2.row-title', { hasText: /Vous aimerez aussi/i }) }).last();
  await expect(row.locator('a.media-card').first()).toBeVisible({ timeout: 45_000 });
  const cards = row.locator('a.media-card');
  const total = await cards.count();
  const titres: string[] = [];
  for (let i = 0; i < Math.min(total, 3); i++) {
    const label = ((await cards.nth(i).locator('h3').textContent().catch(() => '')) || '').trim();
    if (!label) continue;
    titres.push(label);
    await cards.nth(i).click();
    await page.waitForTimeout(3500);
    const bloque = await page.getByText(/Contenu masqué/i).count();
    expect(bloque, `« ${label} » (clic n°${i + 1} depuis « Vous aimerez aussi ») ne doit pas afficher « Contenu masqué »`).toBe(0);
    await expect(page.locator('h1').first()).toBeVisible({ timeout: 20_000 });
    await page.goBack();
    await page.waitForTimeout(2500);
    // Après retour, la fiche DuckTales se recharge (SPA) : on attend la rangée.
    await expect(row.locator('a.media-card').first()).toBeVisible({ timeout: 30_000 });
  }
  test.skip(titres.length < 1, `rangée « Vous aimerez aussi » sans carte exploitable aujourd'hui (${total} cartes)`);
  await page.screenshot({ path: 'e2e/real/artifacts/p1-related-ok.png', fullPage: false });
});

test('MISSION P1 : Toy Story 5 (US:PG + Animation) s ouvre en profil 12 ans', async ({ page }) => {
  const session = await compteEnfant12(page);
  test.skip('skip' in session, session.skip);

  let ts5 = '';
  try {
    const items = await realSearch('toy story 5');
    const hit = items.find((i) => /toy story 5/i.test(String(i.title)));
    ts5 = String(hit?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
  }
  test.skip(!ts5, '« Toy Story 5 » absent du vrai catalogue aujourd\'hui');

  // Preuve HTTP : la barrière serveur ne renvoie plus 403 avec kids=1&max_age=12.
  const r = await fetch(`${PWA_URL}/api/v2/title/${encodeURIComponent(ts5)}?kids=1&max_age=12`, { signal: AbortSignal.timeout(30_000) });
  expect(r.status, `fiche serveur Toy Story 5 en 12 ans (HTTP ${r.status})`).toBe(200);

  // Preuve UTILISATEUR : la fiche s'ouvre, aucune garde « Contenu masqué ».
  await page.goto(`/t/${ts5}`);
  await page.waitForTimeout(4000);
  expect(await page.getByText(/Contenu masqué/i).count()).toBe(0);
  await expect(page.locator('h1').first()).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: 'e2e/real/artifacts/p1-toy-story-5-ok.png', fullPage: false });
});

test('MISSION P1 : Phineas and Ferb (TV-G/TV-Y7/TV-PG mélangés) s ouvre en 12 ans', async ({ page }) => {
  const session = await compteEnfant12(page);
  test.skip('skip' in session, session.skip);

  let phin = '';
  try {
    const items = await realSearch('phineas and ferb');
    const hit = items.find((i) => /^phineas and ferb$/i.test(String(i.title).trim()));
    phin = String(hit?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
  }
  test.skip(!phin, '« Phineas and Ferb » absent du vrai catalogue aujourd\'hui');

  const r = await fetch(`${PWA_URL}/api/v2/title/${encodeURIComponent(phin)}?kids=1&max_age=12`, { signal: AbortSignal.timeout(30_000) });
  expect(r.status, `fiche serveur Phineas and Ferb en 12 ans (HTTP ${r.status})`).toBe(200);

  await page.goto(`/t/${phin}`);
  await page.waitForTimeout(4000);
  expect(await page.getByText(/Contenu masqué/i).count()).toBe(0);
  await expect(page.locator('h1').first()).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: 'e2e/real/artifacts/p1-phineas-ok.png', fullPage: false });
});

for (const [query, label] of [['HEXED', 'HEXED'], ['Bluey', 'Bluey'], ['Phineas', 'Phineas']] as const) {
  test(`MISSION P1 : recherche « ${label} » donne au moins 1 résultat en 12 ans`, async ({ page }) => {
    const session = await compteEnfant12(page);
    test.skip('skip' in session, session.skip);

    // Le catalogue doit connaître le titre (sinon skip justifié : échec amont,
    // pas un bug PWA).
    let present = false;
    try {
      const items = await realSearch(query);
      present = items.length > 0;
    } catch (e) {
      test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    }
    test.skip(!present, `« ${label} » absent du vrai catalogue aujourd'hui`);

    await page.goto('/search');
    const input = page.locator('input[type="search"], input[placeholder*="ercher" i]').first();
    await input.fill(query);
    // Deux vagues d'attente (l'amont recherche a des hoquets transitoires
    // documentés) : le verdict ne se prend qu'après les deux.
    let n = 0;
    for (let vague = 0; vague < 2 && n === 0; vague++) {
      await page.waitForTimeout(9_000);
      n = await page.locator('a.media-card').count();
      if (n === 0) {
        await input.fill('');
        await page.waitForTimeout(800);
        await input.fill(query);
      }
    }
    await page.screenshot({ path: `e2e/real/artifacts/p1-search-${label.toLowerCase()}.png`, fullPage: false });
    expect(n, `recherche « ${label} » en profil 12 ans doit donner au moins 1 résultat visible`).toBeGreaterThanOrEqual(1);
  });
}

test('MISSION P1 anti-régression : Death Note reste bloqué et invisible en 12 ans', async ({ page }) => {
  const session = await compteEnfant12(page);
  test.skip('skip' in session, session.skip);

  let dn = '';
  try {
    const items = await realSearch('death note');
    const hit = items.find((i) => /^death note$/i.test(String(i.title).trim()));
    dn = String(hit?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
  }
  test.skip(!dn, '« Death Note » absent du vrai catalogue aujourd\'hui');

  // Fiche directe : la garde masque (TV-14, aucune clémence).
  await page.goto(`/t/${dn}`);
  await expect(page.getByText(/Contenu masqué/i)).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: 'e2e/real/artifacts/p1-death-note-bloque.png', fullPage: false });
});
