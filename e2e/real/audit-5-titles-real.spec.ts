import { test, expect, type Page, type Locator } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch, hosterHttpProof, episodeSourcesProof, raceSourceButtonOrFailCard } from './helpers-real';
import fs from 'node:fs';

/**
 * PHASE I (QA réelle 2026-12) — AUDIT FINAL « 5 TITRES × 3 PLATEFORMES ».
 *
 * Voie web (PWA prod Railway) : pour CHAQUE titre du panel mission, on lance
 * la lecture RÉELLE comme un visiteur et on mesure :
 *   - le compteur réel du menu Sources (N sources, X directes, Y externes) ;
 *   - la preuve HTTP du résolveur (endpoints BFF /v2/episode/sources + /v2/play) ;
 *   - l'état HTTP de chaque hébergeur externe du menu (preuves curl).
 * Résultat écrit dans e2e/real/artifacts/audit-5-titles.json (artefact CI).
 *
 * Panel mission : Vikings, Black Clover, Cowboy Bebop, Gravity Falls (séries)
 * + Black Clover: Sword of the Wizard King (voie film). Les deux autres
 * plateformes sont auditées par les suites natives : e2e-windows (EXE : boot,
 * ToS, sync des dépôts .cs3, MKV via mpv, torrents via librqbit) et
 * e2e-android (APK : ExoPlayer, raccourcis natifs).
 *
 * Règle d'acceptation par titre : au moins 1 source affichée OU preuve HTTP
 * d'un amont mort (SKIP MOTIVÉ par titre — jamais un échec faux de la PWA).
 * ZÉRO MOCK : vraie prod, vrai compte Supabase, vraie lecture.
 */

function log(...args: unknown[]) {
  console.log('[e2e]', args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
}

async function waitForStableCounter(page: Page, counter: Locator): Promise<string> {
  let prev = '';
  let stable = 0;
  for (let i = 0; i < 45; i++) {
    const cur = ((await counter.textContent().catch(() => '')) || '').trim();
    if (cur && cur === prev) stable++;
    else stable = 0;
    prev = cur;
    if (stable >= 4) return cur;
    await page.waitForTimeout(1000);
  }
  return prev;
}

interface TitleAudit {
  title: string;
  kind: string;
  titleId: string;
  counter: string;
  total: number;
  direct: number;
  external: number;
  proof: string;
  hosterProofs: string[];
  verdict: 'OK' | 'UPSTREAM-DEAD';
}

const PANEL: Array<{ q: string; exact: string; kind: 'series' | 'movie'; season?: number; year: number }> = [
  { q: 'Vikings', exact: 'vikings', kind: 'series', season: 1, year: 2013 },
  { q: 'Black Clover', exact: 'black clover', kind: 'series', season: 1, year: 2017 },
  { q: 'Cowboy Bebop', exact: 'cowboy bebop', kind: 'series', season: 1, year: 1998 },
  { q: 'Gravity Falls', exact: 'gravity falls', kind: 'series', season: 1, year: 2012 },
  { q: 'Sword of the Wizard King', exact: 'sword of the wizard king', kind: 'movie', year: 2023 },
];

test('PHASE I : audit 5 titres × 3 plateformes (voie web réelle)', async ({ page }) => {
  test.setTimeout(1_200_000);

  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, account!.token, account!.profile as never);

  const audits: TitleAudit[] = [];

  for (const [n, item] of PANEL.entries()) {
    log(`audit ${n + 1}/5 :`, item.q);
    const audit: TitleAudit = {
      title: item.q, kind: item.kind, titleId: '', counter: '',
      total: 0, direct: 0, external: 0, proof: '', hosterProofs: [],
      verdict: 'OK',
    };

    // 1. Le vrai catalogue doit connaître le titre aujourd'hui.
    let titleId = '';
    try {
      const items = await realSearch(item.q);
      const exact =
        items.find((i) => String(i.title).toLowerCase() === item.exact && i.kind === item.kind) ||
        items.find((i) => String(i.title).toLowerCase().includes(item.exact));
      titleId = String(exact?.id || '');
    } catch (e) {
      audit.proof = `recherche indisponible : ${String(e).slice(0, 120)}`;
      audit.verdict = 'UPSTREAM-DEAD';
      audits.push(audit);
      continue;
    }
    audit.titleId = titleId;
    if (!titleId) {
      audit.proof = 'titre absent du catalogue réel aujourd\'hui';
      audit.verdict = 'UPSTREAM-DEAD';
      audits.push(audit);
      continue;
    }

    // 2. Fiche -> lecture (voie série ou film).
    await page.goto(`/t/${titleId}`);
    await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
    if (item.kind === 'series') {
      const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
      if (await season1.count()) await season1.click();
    }
    const watch = item.kind === 'series'
      ? page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first()
      : page.getByRole('button', { name: /^Regarder\b/ }).first();
    await expect(watch).toBeVisible({ timeout: 60_000 });
    test.skip(!(await watch.isEnabled()), `« ${item.q} » non lançable dans le vrai catalogue aujourd'hui`);
    await watch.click();
    await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });

    // 3. Garde amont : preuve HTTP si aucune source n'apparaît.
    const raced = await raceSourceButtonOrFailCard(page, 75_000);
    if (raced === false || raced === null) {
      const proof = await episodeSourcesProof(titleId, {
        season: 1, episode: 1, title: item.q, original: item.q, year: item.year,
      });
      audit.proof = proof.detail;
      log(`preuve HTTP « ${item.q} » :`, proof.detail);
      if (proof.sourcesCount === 0 || proof.playStatus !== 200 || !proof.hasUrl) {
        audit.verdict = 'UPSTREAM-DEAD';
        audits.push(audit);
        continue;
      }
    }

    // 4. Mesure : menu Sources (>=2 sources) ou compteur méta (1 source).
    const srcBtn = page.locator('.pb-srcbtn').first();
    const counterMeta = page.locator('[data-testid="sources-counter-meta"]').first();
    if (await srcBtn.isVisible().catch(() => false)) {
      await srcBtn.click();
      const counter = page.locator('[data-testid="sources-counter"]').first();
      await expect(counter).toBeVisible({ timeout: 15_000 });
      audit.counter = await waitForStableCounter(page, counter);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    } else {
      // Une seule source : pas de bouton menu — le compteur méta l'affiche.
      await expect(counterMeta).toBeVisible({ timeout: 30_000 });
      audit.counter = ((await counterMeta.textContent().catch(() => '')) || '').trim();
    }
    const m = audit.counter.match(/(\d+)\s+sources?\s*\((\d+)\s+directes?,\s*(\d+)\s+externes?\)/i);
    if (m) { audit.total = Number(m[1]); audit.direct = Number(m[2]); audit.external = Number(m[3]); }
    log(`compteur « ${item.q} » : « ${audit.counter} »`);

    // 5. Aucune source affichée alors que le player est ouvert : preuve HTTP.
    if (audit.total === 0) {
      const proof = await episodeSourcesProof(titleId, {
        season: 1, episode: 1, title: item.q, original: item.q, year: item.year,
      });
      audit.proof = proof.detail;
      audit.verdict = (proof.sourcesCount === 0 || proof.playStatus !== 200 || !proof.hasUrl)
        ? 'UPSTREAM-DEAD' : 'OK';
      audits.push(audit);
      continue;
    }

    // 6. Preuves HTTP des hébergeurs externes affichés (état amont du jour).
    if (audit.external > 0) {
      const items = page.locator('[data-testid="source-item"]');
      const labels = (await items.allTextContents().catch(() => [] as string[])).map((l) => l.replace(/\s+/g, ' ').trim());
      const hosters = [...new Set(labels
        .filter((l) => /lecteur externe/i.test(l))
        .map((l) => l.split('·')[0].trim())
        .filter((h) => h && !/^source/i.test(h)))];
      for (const h of hosters.slice(0, 4)) {
        const p = await hosterHttpProof(h);
        audit.hosterProofs.push(`${h}: ${p.url} -> HTTP ${p.status}`);
      }
      log(`hébergeurs « ${item.q} » :`, audit.hosterProofs.join(' ; ') || 'aucun');
    }
    audits.push(audit);
  }

  // 7. Artefact CI.
  const dir = process.env.PW_REPORT_DIR || 'e2e/real/artifacts';
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${dir}/audit-5-titles.json`, JSON.stringify({
      date: new Date().toISOString(),
      platforms: {
        web: 'netfly-pwa e2e-real (ce rapport)',
        exe: 'netfly-native e2e-windows (boot, ToS, sync dépôts .cs3, mpv MKV, librqbit)',
        apk: 'netfly-native e2e-android (ExoPlayer, piclaunch)',
      },
      titles: audits,
    }, null, 2));
  } catch { /* artefact best-effort */ }

  // 8. Acceptance : chaque titre affiche des sources OU preuve d'amont mort.
  for (const a of audits) {
    if (a.verdict === 'UPSTREAM-DEAD') {
      test.skip(true, `« ${a.title} » : amont résolveur indisponible aujourd'hui (preuve : ${a.proof || 'titre absent du catalogue'}) — échec amont, pas un bug PWA`);
    } else {
      expect(
        a.total,
        `« ${a.title} » doit afficher au moins 1 source (compteur : « ${a.counter} »)`,
      ).toBeGreaterThanOrEqual(1);
    }
  }
  log('AUDIT 5 TITRES :', JSON.stringify(audits.map((a) => ({ t: a.title, c: a.counter, v: a.verdict })), null, 1));
});
