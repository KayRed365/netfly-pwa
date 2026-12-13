import { test, expect } from '@playwright/test';

/**
 * QA 2026-12 — sélecteur d'icônes de profil (PFP).
 * Bugs reproduits en production avant correctif :
 *  - « Une seule catégorie s'affiche (ex: Rebel Moon), impossible de scroller »
 *    (react-window + fallback tronqué : 6 vignettes, pas de scroll) ;
 *  - « la photo ne change pas instantanément » (avatar vide du profil actif
 *    masquant l'avatar du compte dans la navbar).
 * Le correctif : grille CSS native + scroll natif + priorité avatar réel.
 */

const SESSION = {
  ok: true,
  username: 'qa_pfp',
  avatar: { kind: 'catalog', id: 'a0000000-0000-0000-0000-000000000001', name: 'Avatar compte' },
  totp_confirmed: true,
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem('netfly.terms.accepted', '2026-12-09');
      localStorage.setItem('netfly.account.token', 'e2e-pfp-token');
      localStorage.setItem('nf_app_promo_off', '1');
      // Profil actif SANS avatar : l'ancien code affichait un avatar vide et
      // masquait l'avatar du compte après changement.
      sessionStorage.setItem('netfly.profile.active', JSON.stringify({ id: 'qa-profil', name: 'QA', avatar: {}, has_pin: false, kids: false }));
    } catch { /* noop */ }
  });
  await page.route('**/rest/v1/rpc/account_session', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SESSION) }));
  await page.route('**/rest/v1/rpc/account_set_avatar', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  // Les icônes du catalogue (R2) : une réponse image valide, pour tester l'AFFICHAGE
  // et non la disponibilité du bucket externe.
  await page.route('**/icons/**', (r) => r.fulfill({
    status: 200,
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
  }));
});

test('le catalogue PFP défile et couvre plusieurs catégories', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 20000 });

  await page.locator('.acc-avatar-btn').click();
  await page.getByRole('menuitem', { name: /Changer la photo du compte/i }).click();

  const dlg = page.locator('.pfp-dialog');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.pfp-group-title').first()).toBeVisible({ timeout: 15000 });
  // L'onglet Films n'a qu'un seul show dans le catalogue réel (Rebel Moon) :
  // l'assertion « plusieurs groupes » porte sur Séries (49 groupes au catalogue).
  await dlg.getByRole('button', { name: 'Séries' }).click();
  await page.waitForTimeout(400);
  const groups = await dlg.locator('.pfp-group-title').count();
  expect(groups, 'plusieurs groupes rendus dans l’onglet Séries (plus jamais un seul bloc)').toBeGreaterThan(1);

  const scroll = dlg.locator('.pfp-scroll');
  const box = await scroll.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
  expect(box.sh, 'le contenu dépasse la hauteur -> scroll réel').toBeGreaterThan(box.ch);

  // Rendu COMPLET de l'onglet (pas de plafond à 6 vignettes), et le scroll bas
  // n'ampute rien (grille CSS, pas de virtualisation qui démonte).
  const items = await dlg.locator('.pfp-item').count();
  expect(items, 'l’onglet entier est rendu').toBeGreaterThan(20);
  await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(600);
  expect(items, 'nombre d’items stable après scroll bas').toBe(await dlg.locator('.pfp-item').count());

  // Les images sont en chargement paresseux (surconsommation QA).
  const lazy = await dlg.locator('.pfp-item img[loading="lazy"]').count();
  const imgs = await dlg.locator('.pfp-item img').count();
  expect(lazy, 'toutes les vignettes PFP en loading=lazy').toBe(imgs);
});

test('choisir une icône met la navbar à jour immédiatement', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 20000 });
  await page.locator('.acc-avatar-btn').click();
  await page.getByRole('menuitem', { name: /Changer la photo du compte/i }).click();
  const dlg = page.locator('.pfp-dialog');
  await expect(dlg.locator('.pfp-item').first()).toBeVisible({ timeout: 15000 });

  const first = dlg.locator('.pfp-item').first();
  const beforeSrc = await page.locator('.acc-avatar-btn img').getAttribute('src');
  await first.click();

  // Mise à jour OPTIMISTE (< 1 s) : la navbar n'affiche plus l'ancien avatar.
  // La vignette choisie vient d'être mise en cache IndexedDB -> blob: immédiat ;
  // sinon l'URL catalogue /icons/<uuid>.png. Les deux prouvent l'affichage instantané.
  const nav = page.locator('.acc-avatar-btn img');
  await expect.poll(async () => await nav.getAttribute('src'), { timeout: 1500 }).not.toBe(beforeSrc);
  const after = await nav.getAttribute('src');
  expect(after && (after.startsWith('blob:') || after.includes('/icons/')), 'navbar = icône choisie (blob cache ou URL catalogue)').toBe(true);
  // Le dialogue se ferme après la sauvegarde réussie.
  await expect(dlg).toBeHidden({ timeout: 5000 });
});

test('l\u2019avatar du compte prime sur un avatar de profil vide', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 20000 });
  const nav = page.locator('.acc-avatar-btn img');
  const src = await nav.getAttribute('src');
  // SESSION.avatar.id est un uuid -> avatarUrlOf doit renvoyer l'icône du
  // catalogue, pas l'icône neutre (l'ancien code montrait le profil vide).
  expect(src, 'navbar = avatar du compte').toContain('/icons/a0000000');
});
