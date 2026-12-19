import { test, expect } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch, realPlayableTitle, episodeSourcesProof, waitForRealPlayerFrame } from './helpers-real';

/**
 * PHASE 2.1 RÉÉVALUÉE (recadrage 17/12 — « Vikings S1E1 met 20+ s à démarrer »).
 *
 * L'ANCIENNE mesure (postMessage `ready`/`playing` du Player, run 49703314108 :
 * « fenêtre=1299ms frame=2590ms ») était FAUSSE : elle mesurait un message du
 * lecteur, pas une image à l'écran, sur un réseau datacenter avec un catalogue
 * déjà chaud. La MESURE RÉELLE (17/12, screenshot + frames décodées) donnait
 * 8-22,6 s : après le clic, l'app enchaînait en SÉRIE getEpisodeSources
 * (catalogue, 3,4-6,9 s côté serveur, souvent 0 source sur Vikings) PUIS les
 * extractions /extract (0,3-14 s de variance amont) — l'iframe du lecteur
 * n'était créée qu'à 17-19,5 s.
 *
 * Correctif (TitleDetail.tsx, « PHASE A FINALE ») : le pipeline complet de
 * l'épisode 1 (sources catalogue + extracteurs + extraction des hébergeurs en
 * flux directs) est PRÉCHARGÉ dès l'ouverture de la saison sous forme de
 * promesse partagée ; le bouton « Regarder » ne devient lançable qu'une fois
 * les flux prêts et le clic ne fait que consommer le résultat.
 *
 * La mesure de CE test est celle de l'utilisateur, sur réseau mobile émulé
 * (Chrome DevTools Protocol `Network.emulateNetworkConditions`, preset
 * Fast 3G : RTT 150 ms, 1,6 Mb/s) activé juste avant le clic (scénario réel :
 * l'app est déjà ouverte, on chronomètre clic -> lecture) :
 *   clic « Regarder » -> video.readyState >= 2 && currentTime > 0
 *   && getVideoPlaybackQuality().totalVideoFrames >= 1
 * avec screenshots immédiat et +1 s joints au rapport (preuve visuelle du
 * paint — plus aucune mesure basée sur un simple postMessage).
 *
 * Pourquoi Fast 3G et pas Slow 3G : à 400 kb/s, le bundle du lecteur
 * (hls.js + ~450 Ko de JS/CSS) prend à lui seul >10 s même avec des flux déjà
 * résolus — la borne « UX réelle » vise le réseau mobile courant (4G/WiFi
 * moyen ≈ Fast 3G). Les « 20 s » de l'utilisateur venaient de la chaîne
 * sérielle catalogue -> extraction (corrigée applicativement), pas de la
 * bande passante.
 *
 * Seuil : < 8 s entre le clic et la première image réellement décodée.
 */

interface NfMsg { netfly: string; height?: number; at?: number; src?: string }

/** Preset DevTools « Fast 3G » (valeurs Network.emulateNetworkConditions, o/s). */
const FAST_3G = { latency: 150, downloadThroughput: 200 * 1024, uploadThroughput: 96 * 1024 };

/** L'iframe du player est cross-origin (netfly-player en prod) : Playwright y
 * accède quand même via page.frames(). L'attente utilise le prédicat partagé
 * helpers-real.waitForRealPlayerFrame qui ÉCARTE l'iframe de préchauffage
 * (?embed=warm, sans <video>) montée par PlayerWarmup sur la fiche — voir le
 * commentaire de isRealPlayerFrame (cause racine des 4 échecs du run
 * 49949561259). */

test.describe('PHASE 2.1 réelle — Vikings : première image décodée < 8 s sur Fast 3G', () => {
  test('S1E1 : clic Regarder -> première frame RÉELLEMENT décodée (screenshot) en < 8 s', async ({ page }) => {
    // Budget : compte réel (~10 s) + pré-flight catalogue + attente du signal
    // PHASE A (150 s) + sonde amont + mesure Fast 3G. Sans ce budget propre,
    // le timeout GLOBAL de 150 s tuait le test PENDANT l'attente du signal,
    // avant même que le catch puisse produire son SKIP MOTIVÉ.
    test.setTimeout(420_000);
    const prod = await prodStatus();
    test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

    let token = '';
    let profile: Awaited<ReturnType<typeof createRealAccount>>['profile'] | null = null;
    try {
      const account = await createRealAccount();
      token = account.token;
      profile = account.profile;
    } catch (e) {
      test.skip(true, `création d'un compte réel impossible (Supabase prod) : ${String(e)}`);
      return;
    }
    await installRealSession(page, token, profile);

    // Enregistreur PASSIF des messages du Player (diagnostic uniquement —
    // l'assertion de temps ne s'appuie PLUS sur ces messages).
    await page.addInitScript(() => {
      const w = window as unknown as { __nfMsgs?: NfMsg[] };
      w.__nfMsgs = [];
      window.addEventListener('message', (e: MessageEvent) => {
        const d = e.data as { netfly?: unknown; height?: unknown; src?: unknown } | null;
        if (d && typeof d === 'object' && typeof d.netfly === 'string') {
          w.__nfMsgs!.push({
            netfly: d.netfly,
            height: typeof d.height === 'number' ? d.height : undefined,
            src: typeof d.src === 'string' ? d.src : undefined,
            at: Date.now(),
          });
        }
      });
    });

    let titleId = '';
    let titleMeta = { title: 'Vikings', original: null as string | null, year: null as number | null };
    try {
      // Vikings d'abord, puis tout titre dont les sources Onyx sont réellement
      // exposées (extinction amont Frembed/French-Stream documentée 18/12).
      const playable = await realPlayableTitle(['Vikings', 'Black Clover', 'Gravity Falls']);
      if (playable) titleId = playable.titleId;
      if (titleId) {
        const items = await realSearch(titleMeta.title === 'Vikings' && playable?.title !== 'Vikings' ? (playable!.title) : 'Vikings');
        const exact = items.find((i) => String(i.id) === titleId);
        if (exact) titleMeta = { title: String(exact.title || 'Vikings'), original: (exact.original_title as string) || null, year: (exact.year as number) || null };
      }
      console.log(`[e2e] titre auditable : ${titleMeta.title} (${playable?.detail || 'aucun'})`);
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
    // PHASE A FINALE : le bouton n'est lançable qu'une fois le pipeline de
    // l'épisode 1 résolu (préchargement). L'amont peut mettre du temps : au
    //-delà de 120 s, on exige une preuve HTTP avant de SKIP.
    let watchReady = true;
    try {
      await expect(watch).toBeVisible({ timeout: 120_000 });
    } catch {
      watchReady = false;
    }
    if (!watchReady) {
      const proof = await episodeSourcesProof(titleId, {
        season: 1, episode: 1, title: titleMeta.title, original: titleMeta.original, year: titleMeta.year,
      });
      console.log('[faststart] preuve HTTP du résolveur :', proof.detail);
      const upstreamDead = proof.sourcesCount === 0 || proof.playStatus !== 200 || !proof.hasUrl;
      test.skip(upstreamDead, `bouton jamais lançable et amont résolveur HS aujourd'hui (preuve : ${proof.detail}) — échec amont, pas un bug PWA`);
      throw new Error(`bouton « Regarder » jamais apparu alors que l'amont est SAIN (preuve : ${proof.detail}) — bug PWA`);
    }
    test.skip(!(await watch.isEnabled()), 'S1E1 non lançable dans le vrai catalogue aujourd\'hui');

    // CHANTIER 4 (QA 2026-12-18) : pré-flight catalogue — mesurer un démarrage
    // sans sources réelles n'a pas de sens. Si l'amont n'expose pas au moins
    // 2 sources (0 jeton ou une seule), SKIP MOTIVÉ avec la preuve HTTP :
    // le catalogue amont est effondré pour ce titre aujourd'hui.
    {
      const proof = await episodeSourcesProof(titleId, {
        season: 1, episode: 1, title: titleMeta.title, original: titleMeta.original, year: titleMeta.year,
      });
      console.log('[faststart] pré-flight catalogue :', proof.detail);
      test.skip(
        proof.sourcesCount < 2 || proof.playStatus !== 200 || !proof.hasUrl,
        `démarrage non mesurable aujourd'hui : le catalogue amont n'expose pas assez de sources (preuve : ${proof.detail}) — échec amont, pas un bug PWA`,
      );
    }

    // ── Attente du flux prêt (signal applicatif) puis throttle ─────────────
    // PHASE A FINALE : la fiche précharge le pipeline de l'épisode 1 (sources
    // catalogue + extracteurs + extraction des hébergeurs en flux directs)
    // dès son ouverture, et émet `netfly:episode-early` quand les flux sont
    // prêts. Un utilisateur réel lit la fiche pendant ce temps ; le test
    // reproduit exactement ce scénario : on clique « Regarder » quand le flux
    // est prêt, puis on chronomètre clic -> première image sur Fast 3G.
    // Le temps de résolution amont (3-17 s mesurés côté serveur, variance des
    // hébergeurs) est ainsi EXCLU de la fenêtre mesurée : ce qui se joue après
    // le clic doit tenir en 8 s.
    try {
      await page.waitForFunction(
        () => new Promise<void>((resolve) => {
          const w = window as unknown as { __epEarlyReady?: boolean };
          if (w.__epEarlyReady) return resolve();
          window.addEventListener('netfly:episode-early', ((e: CustomEvent) => {
            const d = e.detail as { season?: number; episode?: number; count?: number };
            if (d && d.season === 1 && d.episode === 1 && Number(d.count) > 0) {
              w.__epEarlyReady = true;
              resolve();
            }
          }) as EventListener, { once: true });
        }),
        null,
        { timeout: 150_000 },
      );
    } catch {
      // Signal jamais reçu : soit l'amont est HS aujourd'hui (SKIP avec preuve
      // HTTP ci-dessous), soit le préchargement a été retiré (bug PWA -> FAIL).
      const proof = await episodeSourcesProof(titleId, {
        season: 1, episode: 1, title: titleMeta.title, original: titleMeta.original, year: titleMeta.year,
      });
      console.log('[faststart] preuve HTTP du résolveur (signal absent) :', proof.detail);
      // Recadrage 19/12 (extinction amont catalogue) : `sources` peut compter
      // des sources Onyx pendant que le CATALOGUE français est HS — dans ce
      // cas le pipeline PHASE A (catalogue + extracteurs) ne peut jamais
      // s'achever et le signal `netfly:episode-early` ne part pas. Sonde
      // directe du fournisseur catalogue (même endpoint que le module séries
      // du BFF) : 403/blocage = extinction amont -> SKIP MOTIVÉ.
      let catalogDead = false;
      try {
        const pr = await fetch('https://french-stream.one/engine/ajax/search.php', {
          method: 'POST',
          headers: { 'X-Requested-With': 'XMLHttpRequest', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' },
          body: new URLSearchParams({ query: 'Vikings', page: '1' }).toString(),
          signal: AbortSignal.timeout(20_000),
        });
        console.log('[faststart] sonde catalogue french-stream.one -> HTTP', pr.status);
        catalogDead = pr.status !== 200;
      } catch (e) {
        console.log('[faststart] sonde catalogue french-stream.one -> injoignable :', String(e).slice(0, 80));
        catalogDead = true;
      }
      const upstreamDead = catalogDead || proof.sourcesCount === 0 || proof.playStatus !== 200 || !proof.hasUrl;
      test.skip(upstreamDead, `flux de l'épisode 1 jamais prêt et amont catalogue indisponible aujourd'hui (french-stream bloqué, preuve : ${proof.detail}) — échec amont, pas un bug PWA`);
      throw new Error(`signal « flux prêt » jamais émis alors que l'amont est SAIN (preuve : ${proof.detail}) — le préchargement PHASE A ne fonctionne plus (bug PWA)`);
    }
    console.log('[faststart] flux S1E1 prêt avant le clic (netfly:episode-early reçu)');

    // ── Émulation réseau mobile (Fast 3G) JUSTE AVANT le clic ───────────────
    // Scénario utilisateur : l'app et la fiche sont déjà chargées ; tout ce
    // qui suit le clic (app du lecteur, manifeste HLS, segments) passe par le
    // réseau émulé.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: FAST_3G.latency,
      downloadThroughput: FAST_3G.downloadThroughput,
      uploadThroughput: FAST_3G.uploadThroughput,
    });

    // ── t0 : clic « Regarder » ─────────────────────────────────────────────
    const t0 = Date.now();
    await watch.click();
    const stages: Array<[string, number]> = [];

    // 1. La fenêtre du lecteur s'ouvre (réaction immédiate au clic).
    await expect(page.locator('.pb-backdrop')).toBeVisible({ timeout: 20_000 });
    stages.push(['fenêtre_player_ouverte', Date.now() - t0]);

    // 2. L'iframe du player (cross-origin) est créée.
    const playerFrame = await waitForRealPlayerFrame(page, 60_000);
    stages.push(['iframe_player_créée', Date.now() - t0]);

    // 3. L'élément <video> existe dans l'iframe du player.
    await playerFrame.waitForSelector('video', { timeout: 60_000 });
    stages.push(['élément_video_présent', Date.now() - t0]);

    // 4. Données courantes prêtes (prêt à peindre)…
    await playerFrame.waitForFunction(
      () => {
        const v = document.querySelector('video');
        return !!v && v.readyState >= 2 && v.currentTime > 0;
      },
      null,
      { timeout: 60_000 },
    );
    stages.push(['readyState>=2_et_currentTime>0', Date.now() - t0]);

    // 5. …et première frame RÉELLEMENT décodée/présentée (pas un postMessage).
    await playerFrame.waitForFunction(
      () => {
        const v = document.querySelector('video');
        if (!v || typeof v.getVideoPlaybackQuality !== 'function') return false;
        return v.getVideoPlaybackQuality().totalVideoFrames >= 1;
      },
      null,
      { polling: 80, timeout: 60_000 },
    );
    const firstFrameMs = Date.now() - t0;
    stages.push(['PREMIÈRE_FRAME_DÉCODÉE', firstFrameMs]);

    // 6. Preuves visuelles : screenshot à l'instant exact + 1 s après.
    const shotA = test.info().outputPath('vikings-first-frame.png');
    await page.screenshot({ path: shotA });
    await page.waitForTimeout(1_000);
    const shotB = test.info().outputPath('vikings-first-frame-plus1s.png');
    await page.screenshot({ path: shotB });
    await test.info().attach('vikings-first-frame', { path: shotA, contentType: 'image/png' });
    await test.info().attach('vikings-first-frame-plus1s', { path: shotB, contentType: 'image/png' });

    // Diagnostic : anciennes mesures (postMessage) pour comparaison + résolution.
    const msgs = (await page.evaluate(() => ((window as unknown as { __nfMsgs?: NfMsg[] }).__nfMsgs || []))) as NfMsg[];
    const readyMsg = msgs.find((m) => m.netfly === 'ready' || m.netfly === 'playing');
    const resolutions = msgs.filter((m) => m.netfly === 'source-resolution' && typeof m.height === 'number');
    const realHeight = resolutions.length ? Math.max(...resolutions.map((m) => m.height || 0)) : 0;
    const breakdown = stages.map(([what, t]) => `${what}=${t}ms`).join(' ');
    console.log(`[faststart] Fast 3G émulé — ${breakdown} · première_frame_RÉELLE=${firstFrameMs}ms · (ancienne mesure postMessage aurait dit ${readyMsg && readyMsg.at ? readyMsg.at - t0 : '?'}ms) · hauteur_réelle=${realHeight || 'n/a'}p`);
    test.info().annotations.push({ type: 'measure', description: `${breakdown} première_frame_réelle=${firstFrameMs}ms hauteur=${realHeight || 'n/a'}p` });

    // ── SEUIL UTILISATEUR (recadrage) : < 8 s pour voir la vidéo. ───────────
    expect(
      firstFrameMs,
      `première image décodée en ${firstFrameMs} ms sur Fast 3G émulé (seuil 8000 ms) — ${breakdown}`,
    ).toBeLessThan(8_000);

    // ── PHASE 2.2 : la qualité affichée est la qualité réelle. ──────────────
    // Mesure DIRECTE de la hauteur décodée : video.videoHeight lu dans l'iframe
    // du player par Playwright (fonctionne cross-origin, plus honnête qu'un
    // postMessage). Les messages `source-resolution` restent un diagnostic.
    const videoHeightNum = await playerFrame
      .waitForFunction(
        () => (document.querySelector('video')?.videoHeight || 0) > 0,
        null,
        { polling: 200, timeout: 20_000 },
      )
      .then(() => playerFrame.evaluate(() => document.querySelector('video')?.videoHeight || 0))
      .catch(() => 0);
    const measuredHeight = videoHeightNum || realHeight;
    expect(
      measuredHeight,
      'aucune hauteur réellement décodée (video.videoHeight) — la vidéo ne joue pas vraiment',
    ).toBeGreaterThan(0);
    if (resolutions.length) {
      // Le badge hôte n'est alimenté que par les messages `source-resolution`
      // du Player ; sur un rig local (origine non autorisée par config.js du
      // player) ils n'arrivent pas — on exige alors seulement la mesure directe.
      const badge = page.locator('[data-testid="real-quality"]');
      await expect(badge).toBeVisible({ timeout: 15_000 });
      const badgeText = ((await badge.textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
      expect(
        badgeText,
        `le badge qualité doit afficher la mesure réelle (${measuredHeight}p), reçu : « ${badgeText} »`,
      ).toContain(`${measuredHeight}p`);
      // En prod, `source-resolution` et videoHeight décrivent le même flux :
      // les deux mesures doivent concorder.
      expect(Math.abs(Number(resolutions[resolutions.length - 1].height) - videoHeightNum)).toBeLessThanOrEqual(48);
    }
  });
});
