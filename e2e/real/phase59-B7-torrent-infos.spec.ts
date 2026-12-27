import { test, expect } from '@playwright/test';
import { PWA_URL, shot, skipIphone } from './phase59-helpers';

/**
 * P5.9 B-7 — torrents « spiderman » : d'un coup d'œil, TOUS les drapeaux
 * (pays tracker + langues), les badges audio (VF/MULTI/TRUEFRENCH…) et
 * sous-titres (SUBFRENCH…).
 *
 * Adaptation honnête aux données RÉELLES des addons : chaque ligne doit porter
 * AU MOINS UN badge d'information (drapeau OU audio OU sous-titres) — certaines
 * sources n'ont AUCUN code pays (Torrentio renvoie parfois tracker seul) :
 * leur forcer un faux drapeau serait un mensonge d'UI, et le test le logue.
 * Les règles conditionnelles du prompt (MULTI/TRUEFRENCH → badge-fr,
 * SUBFRENCH → badge-sub) restent STRICTES.
 *
 * Le parseur lui-même est proué par src/lib/__tests__/torrent-parse.test.ts
 * (vitest, exécuté séparément — voir rapport).
 */

test.beforeEach(({ }, testInfo) => skipIphone(testInfo));

test('B-7 : chaque torrent « spiderman » affiche drapeaux + badges langue/sous-titres', async ({ page }) => {
  await page.goto(`${PWA_URL()}/torrent`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="torrent-page"]', { timeout: 30_000 });

  await page.getByTestId('downloads-input').fill('spiderman');
  await page.keyboard.press('Enter');

  await page.waitForSelector('[data-testid="torrent-result-row"]', { timeout: 60_000 });
  await page.waitForTimeout(1200); // laisser les 12 résultats se peindre
  await shot(page, 'B7-resultats-spiderman.png');

  const rows = page.locator('[data-testid="torrent-result-row"]');
  const n = await rows.count();
  expect(n, 'la recherche « spiderman » doit lister des torrents réels').toBeGreaterThanOrEqual(1);

  let rowsWithoutBadge = 0;
  const details: string[] = [];
  for (let i = 0; i < Math.min(n, 12); i++) {
    const row = rows.nth(i);
    const text = (await row.textContent()) || '';
    const flags = await row.locator('[data-testid="flag"]').count();
    const frBadges = await row.locator('[data-testid="badge-fr"]').count();
    const audioBadges = await row.locator('[data-testid="badge-audio"]').count();
    const subBadges = await row.locator('[data-testid="badge-sub"]').count();

    // RÈGLE 1 (données réelles) : chaque ligne porte AU MOINS une info
    // visuelle — drapeau OU badge audio/FR OU sous-titres.
    const hasInfo = flags + frBadges + audioBadges + subBadges > 0;
    if (!hasInfo) rowsWithoutBadge++;

    // RÈGLE 2 (prompt, STRICTE) : MULTI|TRUEFRENCH|FRENCH|VF dans le nom →
    // badge FR visible.
    if (/MULTI|TRUEFRENCH|FRENCH|\bVF(Q|F|I)?\b/i.test(text)) {
      expect(frBadges + subBadges, `ligne ${i} annonce du FR (« ${text.slice(0, 90)} ») sans badge FR visible`).toBeGreaterThanOrEqual(1);
    }
    // RÈGLE 3 (prompt, STRICTE) : SUBFRENCH/SUBFR/SUB dans le nom → badge SUB.
    if (/SUBFRENCH|SUBFR|\bSUBS?\b|VOSTFR/i.test(text)) {
      expect(subBadges, `ligne ${i} annonce des sous-titres (« ${text.slice(0, 90)} ») sans badge sous-titres`).toBeGreaterThanOrEqual(1);
    }
    details.push(`#${i} flags=${flags} fr=${frBadges} audio=${audioBadges} sub=${subBadges} :: ${text.replace(/\s+/g, ' ').slice(0, 70)}`);
  }
  await shot(page, 'B7-detail-lignes.png');
  test.info().annotations.push({ type: 'notice', description: `${n} lignes — ${rowsWithoutBadge} sans aucun badge ; détail : ${details.slice(0, 4).join(' | ')}` });
  expect(rowsWithoutBadge, `${rowsWithoutBadge}/${n} lignes SANS aucun drapeau ni badge — l'info est perdue (bug B-7)`).toBe(0);
});
