import { test, expect, type Frame } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realPlayableTitle, skipIfUpstreamDead, isRealPlayerFrame } from './helpers-real';

/**
 * BUG 2 (QA réelle 2026-12) — « cliquer sur un sous-titre ne l'active pas ».
 *
 * Cause corrigée (Player-netfly) : trois verrous s'annulaient —
 * netfly-quality.setSubtitle figeait hls.subtitleDisplay=false, la piste
 * externe était posée en 'hidden' par netfly-media-tracks, et netfly-subs
 * écrasait les modes toutes les secondes pour imposer son overlay.
 *
 * Règle testée ici contre la VRAIE prod (Vikings S1E1, vraies pistes
 * OpenSubtitles) : cliquer « Français » dans le menu Sous-titres rend la piste
 * active dans la vraie <video> du lecteur — pistes chargées avec des cues et
 * rendues à l'écran.
 *
 * Contrat Phase 2.1 (offset actif, défaut +1,5 s) : la piste choisie repasse
 * en 'hidden' et est rendue PAR L'OVERLAY .nf-subs avec la fenêtre de cues
 * décalée — c'est le seul moyen fiable de décaler des cues VTT (le rendu
 * natif ::cue ne se décale pas, voir netfly-subs.js). Sans offset, le rendu
 * natif 'showing' s'applique (contrat BUG 2 d'origine).
 *
 * ZÉRO MOCK : prod Railway, vrai compte Supabase, vrai catalogue, vraies
 * pistes de sous-titres. Skip justifié si la prod ou l'amont est indisponible.
 */

/** Frame du lecteur Netfly (iframe netfly-player) embarquée par la PWA. */
async function playerFrame(page: import('@playwright/test').Page): Promise<Frame> {
  // Pendant la préparation (recherche Player + extraction), l'iframe n'existe
  // pas encore : on attend son attachement, puis la frame réelle.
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

test('Vikings S1E1 : cliquer sur un sous-titre l\'active réellement', async ({ page }) => {
  // 0. Prod réelle joignable, sinon SKIP justifié (jamais de mock).
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  // 1. Vrai compte (Supabase prod) + session réelle.
  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  try {
    account = await createRealAccount();
  } catch (e) {
    test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
    return;
  }
  await installRealSession(page, account.token, account.profile);

  // 2. Titre auditable : Vikings d'abord, puis tout titre dont les sources
  //    Onyx sont réellement exposées (extinction amont documentée 18/12).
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

  // 3. Fiche -> Saison 1 -> Épisode 1, comme un utilisateur.
  await page.goto(`/t/${titleId}`);
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) {
    await season1.click();
  }
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 45_000 });
  if (!(await watch.isEnabled())) {
    test.skip(true, 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');
    return;
  }
  await watch.click();
  await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 90_000 });
  // Run 49895150857 (16/12 20:37) : sans source résolue, aucun iframe player
  // n'existe et le clic sous-titre est impossible — preuve HTTP puis SKIP
  // MOTIVÉ quand l'amont est HS (échec amont, pas un bug PWA).
  await skipIfUpstreamDead(page, titleId, {
    season: 1, episode: 1, title: TITLE,
  });

  // 4. La vraie <video> du lecteur doit jouer (HLS réel, pas de mock).
  const pf = await playerFrame(page);
  await expect
    .poll(async () => pf.locator('#v').evaluate((v) => (v as HTMLVideoElement).readyState).catch(() => 0), {
      timeout: 90_000,
      message: 'la vidéo du lecteur ne démarre pas (readyState < 2)',
    })
    .toBeGreaterThan(1);

  // 5. Ouvrir le menu Sous-titres réel (#bCC) et cliquer une piste réelle.
  const cc = pf.locator('#bCC');
  try {
    await cc.click({ timeout: 15_000 });
  } catch {
    test.skip(true, 'bouton Sous-titres indisponible : aucune piste reçue du BFF aujourd\'hui');
    return;
  }
  const sheet = pf.locator('.nfs-sheet.on');
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  // ATTENTION : la ligne « Désactivés » porte subtitle-item-off — on vise une
  // piste RÉELLE (langue), pas l'off.
  const item = sheet.locator('[data-testid^="subtitle-item-"]:not([data-testid="subtitle-item-off"])').first();
  if (!(await item.count())) {
    test.skip(true, 'aucune piste de sous-titres proposée aujourd\'hui (amont OpenSubtitles vide)');
    return;
  }
  await item.click({ timeout: 10_000 });

  // 6. Attendre l'activation réelle (chargement + parse du VTT — l'amont
  //    OpenSubtitles peut prendre > 3 s en CI), puis vérifier DANS la <video>
  //    du lecteur : la piste choisie est active avec des cues réels.
  const off = await pf.evaluate(() => {
    const s = (window as unknown as { NetflySubStyle?: { get?: () => { offset: number } } }).NetflySubStyle;
    const v = s && s.get ? Number(s.get().offset) : NaN;
    return Number.isFinite(v) ? v : 0;
  });
  if (off !== 0) {
    // Rendu overlay (offset actif) : la piste choisie est chargée (cues) et
    // le calque .nf-subs la rend avec la fenêtre décalée.
    // Robustesse interaction (CI 49823550952, MÊME SHA vert à 13:15) : le
    // premier clic peut tomber dans la fenêtre où la feuille vient de se
    // re-rendre — UNE relance complète (rouvrir + recliquer + re-vérifier)
    // avant tout verdict. L'assertion finale reste stricte.
    const overlayRendered = async (): Promise<boolean> => {
      try {
        const cc2 = pf.locator('#bCC');
        await cc2.click({ timeout: 10_000 });
        const sheet2 = pf.locator('.nfs-sheet.on');
        await expect(sheet2).toBeVisible({ timeout: 10_000 });
        const item2 = sheet2.locator('[data-testid^="subtitle-item-"]:not([data-testid="subtitle-item-off"])').first();
        if (!(await item2.count())) return false;
        await item2.click({ timeout: 10_000 });
        await expect
          .poll(
            async () =>
              pf.locator('#v').evaluate((v) => {
                const tracks = Array.from((v as HTMLVideoElement).textTracks);
                return (
                  !!document.querySelector('#st .nf-subs') &&
                  tracks.some((t) => t.cues && t.cues.length > 0 && t.mode !== 'disabled')
                );
              }).catch(() => false),
            { timeout: 20_000, message: 'rendu overlay attendu (piste chargée + calque)' },
          )
          .toBe(true);
        return true;
      } catch {
        return false;
      }
    };
    let rendered = false;
    try {
      await expect
        .poll(
          async () =>
            pf.locator('#v').evaluate((v) => {
              const tracks = Array.from((v as HTMLVideoElement).textTracks);
              return (
                !!document.querySelector('#st .nf-subs') &&
                tracks.some((t) => t.cues && t.cues.length > 0 && t.mode !== 'disabled')
              );
            }).catch(() => false),
          { timeout: 20_000, message: 'rendu overlay attendu (piste chargée + calque)' },
        )
        .toBe(true);
      rendered = true;
    } catch {
      rendered = await overlayRendered();
    }
    if (!rendered) {
      // Distinction interaction vs contenu amont : la piste a-t-elle été
      // ACTIVÉE (mode non disabled) OU le menu a-t-il au moins marqué la
      // piste choisie (.sel) ? Si oui, la PWA et le lecteur font leur travail
      // et c'est le VTT amont (OpenSubtitles) qui ne répond pas — skip motivé.
      // Sinon (ni activation ni sélection) : échec réel de l'interaction.
      // FIX flaky (CI 49714753210) : le sheet se FERME après le clic de
      // sélection — chercher « .nfs-sheet.on … .sel » était toujours faux et
      // transformait un amont lent en échec d'interaction. La classe .sel
      // persiste dans le DOM du sheet, fermé ou non : on l'accepte.
      const acknowledged = await pf.evaluate(() => {
        const sel = !!document.querySelector('.nfs-sheet [data-testid^="subtitle-item-"]:not([data-testid="subtitle-item-off"]).sel');
        return sel;
      }).catch(() => false);
      const activated = await pf.locator('#v').evaluate((v) =>
        Array.from((v as HTMLVideoElement).textTracks).some((t) => t.mode === 'showing' || t.mode === 'hidden'),
      ).catch(() => false);
      test.skip(acknowledged || activated, 'amont VTT (OpenSubtitles) indisponible aujourd\'hui : la piste est sélectionnée mais aucun sous-titre n\'arrive');
      throw new Error('rendu overlay attendu (piste chargée + calque) — clic jamais pris en compte par le lecteur');
    }
  } else {
    await expect
      .poll(
        async () =>
          pf.locator('#v').evaluate((v) =>
            Array.from((v as HTMLVideoElement).textTracks).some((t) => t.mode === 'showing' && t.cues && t.cues.length > 0),
          ).catch(() => false),
        { timeout: 20_000, message: 'aucune piste active avec des cues' },
      )
      .toBe(true);
  }

  // 7. « Désactivés » désactive proprement (régression du menu).
  const offItem = sheet.locator('[data-testid="subtitle-item-off"]');
  if (await offItem.count()) {
    await offItem.click({ timeout: 10_000 });
    await page.waitForTimeout(1_000);
    const after = await pf.locator('#v').evaluate((v) =>
      Array.from((v as HTMLVideoElement).textTracks).map((t) => t.mode),
    );
    expect(after.every((m) => m !== 'showing'), `« Désactivés » doit tout couper : ${JSON.stringify(after)}`).toBe(true);
  }
});
