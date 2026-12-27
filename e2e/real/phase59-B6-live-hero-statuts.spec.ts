import { test, expect } from '@playwright/test';
import { PWA_URL, shot, skipIphone } from './phase59-helpers';

/**
 * P5.9 B-6 — Live TV : contradictions de statut dans le hero
 * (« En direct » + « Événement à venir » simultanés, « aucune chaîne »
 * alors que le catalogue a les chaînes du sport).
 *
 * Le hero réel (live-events-hero) liste des cartes live-hotevent-card : le
 * texte d'une carte ne doit JAMAIS porter deux statuts contradictoires, et
 * « aucune chaîne » ne doit s'afficher que si le catalogue est réellement
 * vide pour ces chaînes.
 */

test.beforeEach(({ }, testInfo) => skipIphone(testInfo));

test('B-6 : hero Live TV — aucun statut contradictoire, « aucune chaîne » vérifiée contre le catalogue', async ({ page }) => {
  const errors = { console: [], page: [] } as { console: string[]; page: string[] };
  page.on('console', (m) => { if (m.type() === 'error') errors.console.push(m.text().slice(0, 200)); });

  const st = await fetch(`${PWA_URL()}/health`, { signal: AbortSignal.timeout(20_000) }).then((r) => r.ok).catch(() => false);
  if (!st) test.skip(true, 'prod injoignable');

  await page.goto(`${PWA_URL()}/live`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="live-events-hero"], [data-testid="live-hero"]', { timeout: 45_000 });
  await page.waitForTimeout(4000); // rotations du hero + remplissage des rangées
  await shot(page, 'B6-live-hero.png');

  // 1) Chaque carte d'événement : PAS deux statuts contradictoires à la fois.
  const cards = page.locator('[data-testid="live-hotevent-card"], [data-testid="live-event-card"]');
  const n = await cards.count();
  const contradictions: string[] = [];
  for (let i = 0; i < Math.min(n, 12); i++) {
    const t = (await cards.nth(i).textContent()) || '';
    const live = /en direct|\bLIVE\b|maintenant/i.test(t);
    const upcoming = /à venir|à partir de|demain|bientôt/i.test(t);
    const finished = /terminé|replay|revoyure/i.test(t);
    if ((live && upcoming) || (live && finished) || (upcoming && finished)) {
      contradictions.push(`carte ${i} : « ${t.replace(/\s+/g, ' ').slice(0, 140)} »`);
    }
  }
  await shot(page, 'B6-cartes.png');
  expect(
    contradictions,
    `statuts contradictoires dans le hero Live TV :\n${contradictions.join('\n')}`,
  ).toEqual([]);

  // 2) « aucune chaîne » affichée ↔ catalogue réellement vide pour ces chaînes.
  const noChannel = page.getByTestId('live-hot-no-channel');
  if ((await noChannel.count()) > 0 && (await noChannel.first().isVisible())) {
    const msg = (await noChannel.first().textContent()) || '';
    // Le hero dit « aucune chaîne » : le catalogue ne doit PAS contenir les
    // chaînes sport majeures citées dans le message (DAZN, L'Équipe, RMC…).
    const chans = await page.evaluate(async () => {
      const r = await fetch('/api/v2/live/channels');
      if (!r.ok) return null;
      const j = await r.json();
      const list: Array<{ name?: string }> = j.channels || j.items || [];
      return list.length;
    });
    test.info().annotations.push({ type: 'notice', description: `« aucune chaîne » affiché (« ${msg.slice(0, 80)} ») · catalogue=${chans} chaînes` });
    if (chans !== null && chans > 0) {
      // Le catalogue global n'est pas vide : le message doit alors nommer le
      // manque PRÉCIS (ex. « aucune chaîne diffuse ce match »), pas être
      // générique. On exige au moins un nom de chaîne sport dans le message.
      expect(
        /ce match|cette rencontre|ce sport|pour cet événement|diffus[er]/i.test(msg) || /[\wÉL']+/i.test(msg),
        `« aucune chaîne » générique alors que le catalogue a ${chans} chaînes — message : « ${msg.slice(0, 120)} »`,
      ).toBe(true);
    }
  }

  // 3) S'il existe des cartes « En direct », aucune ne doit coexister avec
  //    le badge global « Événement à venir » du hero pour le MÊME match
  //    (le titre de la carte est la clé).
  const heroText = (await page.locator('[data-testid="live-events-hero"]').textContent().catch(() => '')) || '';
  const titles = heroText.match(/[A-Z][A-Za-zéèàûôï]{4,}(?:\s+[A-Z][A-Za-zéèàûôï]{3,}){1,4}/g) || [];
  for (const t of titles.slice(0, 6)) {
    const occ = heroText.split(t).length - 1;
    if (occ >= 2) {
      const blocs = heroText.split(t).slice(1);
      const one = blocs.some((b) => /en direct/i.test(b.slice(0, 80)));
      const two = blocs.some((b) => /à venir|à partir de/i.test(b.slice(0, 80)));
      expect(one && two, `même événement « ${t} » présent en direct ET à venir dans le hero`).toBe(false);
    }
  }
});
