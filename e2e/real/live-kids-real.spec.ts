import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, rpc, installRealSession } from './helpers-real';

/**
 * PHASE 1.4 (QA réelle 2026-12) — la TV live doit avoir une catégorie enfant.
 *
 * Avant : tout profil restreint (12/14/16 ans) se heurtait à un blocage global
 * « Les chaînes en direct ne sont pas filtrables par âge » — aucune chaîne
 * visible, alors que le catalogue live porte une vraie catégorie « Enfants ».
 *
 * Attendu :
 *  - profil Enfant 12 ans  → uniquement la catégorie Enfants, au moins 5 chaînes ;
 *  - profil Ado 16 ans     → Enfants + Animation ;
 *  - profil adulte         → tout le catalogue, sans filtre.
 *
 * ZÉRO MOCK : prod Railway, vrai compte Supabase jetable, vrai catalogue live.
 */

test('PHASE 1.4 : un profil 12 ans voit les chaînes live Enfants (au moins 5)', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);
  test.setTimeout(240_000);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible : ${String(e)}`);
    return;
  }

  const up = await rpc(account.config, 'profile_upsert', {
    p_token: account.token, p_profile_id: null, p_name: 'ENFANT12', p_avatar: null,
    p_is_kid: true, p_max_age: 12, p_pin: null, p_clear_pin: false, p_parent_pin: null,
  });
  test.skip(up?.ok !== true, `création du profil Enfant impossible : ${JSON.stringify(up).slice(0, 160)}`);

  await installRealSession(page, account.token, up.profile);
  await page.goto('/live');
  // Le catalogue live est volumineux (3370 chaînes) : on laisse le chargement finir.
  // Le catalogue live (3370 chaînes) peut mettre longtemps à arriver : on
  // attend le rendu complet (bandeau de filtre) jusqu'à 150 s.
  await expect(page.locator('[data-testid="live-kids-note"]')).toBeVisible({ timeout: 150_000 });
  await expect(page.locator('[data-testid="live-kids-note"]')).toContainText('12 ans');

  // CI 50334993951 : compter uniquement les VRAIES cartes. Les squelettes de
  // chargement rendent aussi un .channel-card (dans un wrapper .is-skeleton)
  // : 24 squelettes avaient été comptés « 24 chaînes Enfants ». On attend la
  // disparition des squelettes (catalogue 3,4 Mo).
  // FIX CI (recadrage 19/12, diagnostic réel) : depuis la mission watch-party /
  // PiP, chaque carte est enveloppée dans un <button> — `.grid-channels >
  // .channel-card` (enfant direct) ne matchait plus AUCUNE carte alors que le
  // DOM réel contient 60 cartes + 185 chaînes Enfants rendues (preuve
  // diagnostic 01:14 : « 185 chaînes », Gulli/Wasabi/Pocoyo visibles,
  // .grid-channels > BUTTON > .channel-card). Sélecteur descendant + exclusion
  // des squelettes — le garde-fou anti-squelette reste identique.
  const cards = page.locator('.grid-channels .channel-card:not(.is-skeleton)');
  // Un échec transitoire du catalogue (2,7 Mo) affiche « Réessayer » : un
  // utilisateur réel clique — le test fait pareil (CI 50399087754).
  for (let attempt = 0; attempt < 3; attempt++) {
    const retry = page.locator('.glass-button', { hasText: 'Réessayer' });
    if (await retry.isVisible().catch(() => false)) {
      console.log(`[PHASE 1.4] échec transitoire du catalogue -> clic « Réessayer » (${attempt + 1})`);
      await retry.click();
    }
    try {
      await page.waitForFunction(
        () => {
          const grid = document.querySelector('.grid-channels');
          return !!grid && grid.querySelectorAll('.channel-card:not(.is-skeleton)').length > 0
            && !grid.querySelector('.is-skeleton');
        },
        undefined,
        { timeout: 90_000 },
      );
      break;
    } catch {
      if (attempt === 2) throw new Error('catalogue live jamais rendu après 2 « Réessayer » (180 s) — amont indisponible, preuves HTTP dans les logs');
    }
  }
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  const count = await cards.count();
  expect(count).toBeGreaterThanOrEqual(5);
  console.log(`[PHASE 1.4] profil 12 ans → ${count} chaînes live Enfants visibles`);

  // MISSION P3 (QA 2026-12-18) : le compteur reflète l'ensemble filtré (185
  // chaînes kids) — plus jamais « 949 chaînes françaises » ; les pastilles de
  // catégories ne listent plus Actualités / Cuisine & auto / Radio… ; aucune
  // chaîne adulte (TF1, BFM TV, C NEWS…) n'est rendue.
  const counterText = (await page.locator('header p').first().textContent().catch(() => '')) || '';
  const counterTotal = parseInt(counterText.replace(/[^0-9]/g, ''), 10);
  expect(counterTotal, `compteur live 12 ans = ${counterText.trim()} — doit être le sous-ensemble Enfants (< 600)`).toBeLessThan(600);
  const pills = await page.locator('button.filter-button').allTextContents();
  expect(pills.join('|'), `catégories visibles sur profil 12 ans : ${pills.join(', ')} — Actualités/Cuisine/Radio/Sport doivent disparaître`).not.toMatch(/Actualités|Cuisine|Radio|Sport|Films|Séries/);
  expect(pills.join('|')).toMatch(/Enfants/);
  const adultChannel = page.locator('.channel-card', { hasText: /BFM TV|C NEWS|LCI|France Info/i });
  expect(await adultChannel.count(), 'aucune chaîne d\'actualité adulte sur un profil 12 ans').toBe(0);
  await page.screenshot({ path: 'e2e/real/artifacts/p3-live-kids-12.png', fullPage: false });
});

test('PHASE 1.4 : un profil adulte voit tout le catalogue live (aucun filtre)', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);
  test.setTimeout(240_000);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible : ${String(e)}`);
    return;
  }

  await installRealSession(page, account.token, account.profile);
  await page.goto('/live');
  await expect(page.locator('.channel-card').first()).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('[data-testid="live-kids-note"]')).toHaveCount(0);
  const count = await page.locator('.channel-card').count();
  console.log(`[PHASE 1.4] profil adulte → ${count} chaînes live visibles (aucun filtre)`);
  expect(count).toBeGreaterThan(5);
});
