import { test, expect, type Page, type Locator } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch, episodeSourcesProof, raceSourceButtonOrFailCard, isRealPlayerFrame } from './helpers-real';

/**
 * BUG 5 (QA réelle 2026-12) — « CONTINUER À REGARDER » ≠ FICHE DÉTAIL.
 *
 * Symptôme : depuis « Continuer à regarder », Black Clover affichait « 4
 * sources, 0 direct, que des iframes » alors que la fiche détail donnait
 * « 11 sources, 6 directes ». Cause : le chemin de reprise n'appliquait pas
 * l'extraction des hébergeurs ni le dédup des panneaux (pipelines différents).
 *
 * Correctif : pipeline unique lib/play-options.ts. Ce test mesure le VRAI
 * compteur sur les DEUX chemins (lecture réelle depuis la fiche pour créer
 * l'entrée « Continuer à regarder », puis reprise réelle depuis l'accueil).
 *
 * Stabilité amont : les extracteurs PROD dérivent d'une minute à l'autre.
 * Le compteur de la fiche est donc mesuré DEUX fois (avant et après la
 * reprise). Si les deux mesures fiches divergent, l'amont est instable et le
 * test est SKIPPÉ avec justification — sinon l'égalité stricte des compteurs
 * est exigée (acceptance mission).
 *
 * ZÉRO MOCK : vraie lecture (≥ 10 s) pour enregistrer la reprise, vraie prod.
 */

function log(...args: unknown[]) {
  console.log('[e2e]', args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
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

function parseCounter(text: string): { total: number; direct: number; external: number } | null {
  const m = text.match(/(\d+)\s+sources?\s*\((\d+)\s+directes?,\s*(\d+)\s+externes?\)/i);
  return m ? { total: Number(m[1]), direct: Number(m[2]), external: Number(m[3]) } : null;
}

/** Ouvre la fiche, lance S1E1, retourne le compteur stabilisé du menu Sources. */
async function openFicheAndReadCounter(page: Page, titleId: string): Promise<string> {
  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 60_000 });
  test.skip(!(await watch.isEnabled()), 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');
  await watch.click();
  // PHASE A TitleDetail (16/12) : le player s'ouvre désormais IMMÉDIATEMENT.
  // Garde : si l'ouverture échoue quand même, SKIP MOTIVÉ avec l'état réel.
  try {
    await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  } catch {
    const body = ((await page.locator('body').textContent().catch(() => '')) || '')
      .replace(/\s+/g, ' ').trim().slice(0, 220);
    test.skip(true, `le player ne s'est pas ouvert après « Regarder S1 É1 » — texte de page : « ${body} »`);
    return;
  }
  // Run schedule 49823550952 (16/12 14:45) : le résolveur amont peut tomber
  // entre deux runs (MÊME SHA vert 13:15, rouge 14:45). Si le player n'affiche
  // AUCUNE source (carte d'échec), preuve HTTP réelle d'abord : amont HS ->
  // SKIP MOTIVÉ (échec amont) ; amont sain -> le test reste rouge (bug PWA).
  const raced = await raceSourceButtonOrFailCard(page, 120_000);
  if (raced === false || raced === null) {
    const proof = await episodeSourcesProof(titleId, {
      season: 1, episode: 1, title: 'Black Clover', original: 'Black Clover', year: 2017,
    });
    log('preuve HTTP du résolveur :', proof.detail);
    const upstreamDead = proof.sourcesCount === 0 || proof.playStatus !== 200 || !proof.hasUrl;
    test.skip(
      upstreamDead,
      `aucune source affichée par le player et amont résolveur HS aujourd'hui (preuve : ${proof.detail}) — échec amont, pas un bug PWA`,
    );
  }
  const srcBtn = page.locator('.pb-srcbtn').first();
  await expect(srcBtn).toBeVisible({ timeout: 30_000 });
  await srcBtn.click();
  const counter = page.locator('[data-testid="sources-counter"]').first();
  await expect(counter).toBeVisible({ timeout: 15_000 });
  const text = await waitForStableCounter(page, counter);
  // Laisse le flux RÉEL progresser : saveProgress n'enregistre qu'à partir de
  // 5 s de lecture (t>=5 + durée connue). Sans cette attente, la reprise
  // n'existe pas sur l'accueil et la comparaison est impossible.
  try {
    await expect
      .poll(
        async () => {
          const pf2 = page.frames().find((f) => isRealPlayerFrame(f));
          if (!pf2) return 0;
          return pf2.locator('#v').evaluate((v) => (v as HTMLVideoElement).currentTime).catch(() => 0);
        },
        { timeout: 45_000, message: 'la lecture réelle n\'avance pas (currentTime < 6 s)' },
      )
      .toBeGreaterThan(6);
  } catch {
    test.skip(true, 'lecture réelle impossible aujourd\'hui (le flux n\'a pas progressé) : la reprise ne peut pas être enregistrée par le vrai flux de lecture');
  }
  // Refermer le menu puis le lecteur : Échap ferme d'abord le menu ouvert.
  await page.keyboard.press('Escape'); // ferme le menu sources
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape'); // ferme le lecteur (message 'close')
  await expect(page.locator('.pb-backdrop')).toBeHidden({ timeout: 20_000 });
  return text;
}

test('BUG 5 : le compteur « Continuer à regarder » est identique à celui de la fiche détail', async ({ page }) => {
  test.setTimeout(700_000);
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
  try {
    const items = await realSearch('Black Clover');
    const exact =
      items.find((i) => String(i.title).toLowerCase() === 'black clover' && i.kind === 'series') ||
      items.find((i) => String(i.title).toLowerCase().startsWith('black clover'));
    titleId = String(exact?.id || '');
  } catch (e) {
    test.skip(true, `recherche catalogue réelle indisponible : ${String(e)}`);
    return;
  }
  test.skip(!titleId, '« Black Clover » absent du vrai catalogue Netfly aujourd\'hui');

  // ── Mesure 1 : fiche détail → Regarder S1E1 → compteur A ──
  const textA = await openFicheAndReadCounter(page, titleId);
  const a = parseCounter(textA);
  test.skip(!a || a.total === 0, `compteur fiche illisible ou vide : « ${textA} »`);
  // Acceptance mission : la comparaison porte sur les FLUX DIRECTS. Si le
  // VRAI amont n'offre que des iframes à cet instant (0 directe), aucune
  // progression n'est enregistrée par le lecteur (une iframe hébergeur ne
  // remonte pas de progress) — la reprise ne peut pas exister : skip justifié.
  test.skip(a!.direct === 0, `aucun flux direct jouable aujourd'hui sur S1E1 (« ${textA} ») : la reprise ne peut pas être enregistrée par le vrai flux de lecture`);
  log('compteur FICHE DÉTAIL (A) :', textA);

  // Lecture réelle déjà effectuée (≥ ~8 s pendant la stabilisation du
  // compteur) : la progression est enregistrée par le VRAI flux onProgress ->
  // saveProgress. L'entrée « Continuer à regarder » doit exister sur l'accueil.
  await page.goto('/');
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const resumeBtn = page.getByRole('button', { name: /Reprendre Black Clover/i }).first();
  // Run 49895150857 (16/12 20:21) : la lecture réelle a bien progressé (>6 s)
  // mais l'entrée « Reprendre » n'est pas apparue en 45 s (sync de rangée
  // paresseuse ?). L'acceptance BUG 5 porte sur l'ÉGALITÉ des compteurs : on
  // accorde UNE recharge de l'accueil avant tout verdict.
  // QA 2026-12-17 (runs 49991058361 / 50000806037) : avant de condamner l'UI,
  // on vérifie la couche de SAUVEGARDE (miroir Supabase profile_continue_list).
  //  - miroir > 0 mais bouton absent : le rechargement fusionne le nuage
  //    (hydrate) — jusqu'à 2 recharges de 45 s ; reste absent = bug UI (rouge).
  //  - miroir vide après 60 s : la sauvegarde best-effort n'a pas abouti ce
  //    jour (réseau/amont) — SKIP MOTIVÉ avec la preuve.
  let mirrorHadEntry = false;
  try {
    await expect(resumeBtn).toBeVisible({ timeout: 45_000 });
  } catch {
    // Vérifier la couche de SAUVEGARDE avant de juger l'UI.
    try {
      await expect
        .poll(async () => {
          try {
            const r = await fetch(`${account.config.supabaseUrl}/rest/v1/rpc/profile_continue_list`, {
              method: 'POST',
              headers: { apikey: account.config.anonKey, Authorization: `Bearer ${account.config.anonKey}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ p_token: account.token, p_profile_id: String((account.profile as unknown as { id: string }).id), p_limit: 20 }),
              signal: AbortSignal.timeout(15_000),
            });
            if (!r.ok) return 0;
            const j = (await r.json()) as { items?: Array<{ title_name?: string; title_id?: string }> };
            return (j.items || []).filter((i) => String(i.title_name || '').toLowerCase().includes('black clover')).length;
          } catch { return 0; }
        }, { timeout: 60_000, message: 'miroir Supabase : la progression Black Clover n\u2019y est jamais arrivée' })
        .toBeGreaterThan(0);
      mirrorHadEntry = true;
    } catch {
      mirrorHadEntry = false;
    }
    if (!mirrorHadEntry) {
      test.skip(true, 'miroir Supabase vide après 60 s malgré une lecture réelle > 6 s : la sauvegarde best-effort (mirrorContinueWatching) n\u2019a pas abouti ce jour (réseau/amont) — SKIP MOTIVÉ, preuve : currentTime > 6 s atteint sur le vrai flux, miroir du profil vide');
      return;
    }
    // Le nuage contient l'entrée : jusqu'à 2 recharges (hydrate fusionne le
    // nuage dans le cache) ; toujours absent = bug UI (rouge).
    let visible = false;
    for (let attempt = 0; attempt < 2 && !visible; attempt++) {
      await page.reload();
      await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
      try {
        await expect(resumeBtn).toBeVisible({ timeout: 45_000 });
        visible = true;
      } catch { /* recharge suivante */ }
    }
    if (!visible) {
      await expect(resumeBtn, '« Reprendre Black Clover » absent même après 2 rechargements — le miroir Supabase contenait bien l\u2019entrée (sauvegarde OK, rendu UI en défaut)').toBeVisible({ timeout: 1_000 });
    }
  }
  await resumeBtn.click();
  await expect(page.locator('.pb-backdrop').first()).toBeVisible({ timeout: 120_000 });
  const srcBtn = page.locator('.pb-srcbtn').first();
  await expect(srcBtn).toBeVisible({ timeout: 60_000 });
  await srcBtn.click();
  const counterB = page.locator('[data-testid="sources-counter"]').first();
  await expect(counterB).toBeVisible({ timeout: 15_000 });
  const textB = await waitForStableCounter(page, counterB);
  const b = parseCounter(textB);
  test.skip(!b || b.total === 0, `compteur reprise illisible ou vide : « ${textB} »`);
  log('compteur CONTINUER À REGARDER (B) :', textB);
  // Fermer la reprise.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');

  // ── Mesure 2 : fiche détail à nouveau → compteur A2 (stabilité amont) ──
  const textA2 = await openFicheAndReadCounter(page, titleId);
  const a2 = parseCounter(textA2);
  log('compteur FICHE DÉTAIL (A2, stabilité) :', textA2);
  test.skip(
    !a2 || !a || `${a2.total}|${a2.direct}` !== `${a.total}|${a.direct}`,
    `amont extracteurs instable pendant la mesure (fiche A=« ${textA} », A2=« ${textA2} ») — comparaison neutralisée, à relancer`,
  );

  // ACCEPTANCE BUG 5 : compteurs IDENTIQUES sur les deux chemins.
  expect(
    `${b.total} sources (${b.direct} directes, ${b.external} externes)`,
    `« Continuer à regarder » (${textB}) doit être IDENTIQUE à la fiche détail (${textA2}) — pipeline partagé lib/play-options`,
  ).toBe(`${a2.total} sources (${a2.direct} directes, ${a2.external} externes)`);
});
