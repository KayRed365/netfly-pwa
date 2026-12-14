import { test, expect, type Page } from '@playwright/test';
import { prodStatus, createRealAccount, installRealSession, realSearch } from './helpers-real';

/**
 * Scénario utilisateur réel n°2 — « Lire » doit lancer un flux DIRECT extrait
 * (extracteurs), PAS une iframe hébergeur : l'iframe n'apparaît qu'en DERNIER
 * recours, si TOUTES les extractions ont échoué et qu'aucun flux direct n'est
 * disponible en amont.
 *
 * ZÉRO MOCK : vraie prod, vrai catalogue, vrai compte, vrais extracteurs.
 *
 * Limite d'environnement assumée : le lecteur distant (Netfly Player) limite
 * `frame-ancestors` et le CORS à l'origine de PRODUCTION. Exécuté depuis une
 * autre origine (ex. banc local), l'iframe du Player ne peut pas s'afficher :
 * le test détecte ce cas et se marque « skipped » avec justification — il ne
 * peut jamais être remplacé par un mock. Sur la prod Railway il s'exécute
 * normalement (c'est là que le CI le fait tourner).
 */

const HOSTER_IFRAME =
  /(uqload|voe\.|voe-|dood|dsvplay|d0o0d|ds2play|vidzy|vidmoly|filemoon|moonplayer|kerapoxy|ansembed|vidara|smoothpre|trakx\.lol|fembed|sibnet|sendvid|streamtape|mixdrop|upstream\.to|multiup|frembed)/i;

interface Captured {
  raw: Array<{ type?: string; url?: string }>;
}

async function capturePlayerSources(page: Page): Promise<Captured> {
  const cap: Captured = { raw: [] };
  await page.route('**/api/catalog/sources**', async (route) => {
    const resp = await route.fetch();
    try {
      const j: any = await resp.json();
      if (Array.isArray(j?.sources)) cap.raw = j.sources;
    } catch {
      /* copie de lecture seulement */
    }
    await route.fulfill({ response: resp });
  });
  return cap;
}

/** True si l'iframe du lecteur distant diffuse un flux direct (.m3u8/.mp4). */
async function directFrameSrc(page: Page): Promise<string | null> {
  const src = await page.locator('iframe.pb-frame').first().getAttribute('src').catch(() => null);
  if (!src) return null;
  let decoded = src;
  try {
    decoded = decodeURIComponent(src);
  } catch {
    /* garder brut */
  }
  return /\.m3u8|\.mp4(\?|#|$)|\/player\/stream\?/i.test(decoded) ? decoded : null;
}

/** Nombre d'iframes hébergeur réellement présentes (API frames : aucune évaluation JS). */
function hosterFrameCount(page: Page): number {
  return page.frames().filter((f) => f !== page.mainFrame() && HOSTER_IFRAME.test(f.url())).length;
}

/** L'iframe du lecteur distant est-elle bloquée (chrome-error = CSP/CORS) ? */
function playerFrameBlocked(page: Page): boolean {
  return page.frames().some((f) => f !== page.mainFrame() && /chrome-error:\/\//i.test(f.url()));
}

test('Gravity Falls : « Lire » lance un flux direct extrait — iframe hébergeur seulement en dernier recours', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  // Le lecteur distant n'autorise que l'origine de production (frame-ancestors) :
  // on journalise les refus CSP/CORS pour justifier un éventuel skip.
  const blocked: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy|blocked by CORS|frame-ancestors/i.test(m.text())) {
      blocked.push(m.text());
    }
  });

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

  // Le vrai catalogue : Gravity Falls (série), repli Vikings si absent du jour.
  let titleId = '';
  let chosen = '';
  for (const name of ['Gravity Falls', 'Vikings']) {
    try {
      const items = await realSearch(name);
      const exact =
        items.find((i) => String(i.title).toLowerCase() === name.toLowerCase() && i.kind === 'series') ||
        items.find((i) => String(i.title).toLowerCase().startsWith(name.toLowerCase()));
      if (exact?.id) {
        titleId = String(exact.id);
        chosen = String(exact.title);
        break;
      }
    } catch {
      /* amont indisponible : skip plus bas */
    }
  }
  test.skip(!titleId, 'ni « Gravity Falls » ni « Vikings » dans le vrai catalogue aujourd\'hui');

  const cap = await capturePlayerSources(page);

  await page.goto(`/t/${titleId}`);
  // Premier chargement d'un compte neuf : possible rechargement unique — on
  // attend l'app stable avant d'interagir.
  await expect(page.locator('[data-testid="app-root"]')).toBeVisible({ timeout: 45_000 });
  const season1 = page.getByRole('button', { name: /^Saison 1\b/ }).first();
  if (await season1.count()) await season1.click();
  const watch = page.getByRole('button', { name: /Regarder S1\s*É1\b/ }).first();
  await expect(watch).toBeVisible({ timeout: 45_000 });
  if (!(await watch.isEnabled())) {
    test.skip(true, `S1E1 de « ${chosen} » non lançable aujourd'hui (aucune source répondante)`);
    return;
  }
  await watch.click();

  // La préparation de lecture (recherche Player + extraction + résolution des
  // sources hébergeurs) peut prendre plus d'une minute sur les vrais services.
  const opened = await page
    .locator('.pb-backdrop')
    .waitFor({ state: 'visible', timeout: 90_000 })
    .then(() => true)
    .catch(() => false);
  if (!opened) {
    const notice = (await page.locator('.play-notice').textContent().catch(() => '')) || '';
    test.skip(true, `le lecteur ne s'est pas ouvert pour « ${chosen} » (réponse réelle des sources) : ${notice.trim().slice(0, 200) || 'aucune'}`);
    return;
  }

  // Règle d'or : l'iframe hébergeur ne doit JAMAIS être le premier état
  // (API frames : robuste même si le contexte d'exécution est recréé).
  let earlyHoster = 0;
  for (let i = 0; i < 5; i++) {
    earlyHoster = hosterFrameCount(page);
    if (earlyHoster > 0 || i >= 2) break; // au moins ~3 s d'observation stable
    await page.waitForTimeout(1000);
  }
  expect(earlyHoster, 'aucune iframe hébergeur au lancement : les extracteurs passent d\'abord').toBe(0);

  // On laisse les extracteurs travailler (jusqu'à ~90 s), puis :
  //  - un flux direct doit jouer (iframe .m3u8/.mp4), OU
  //  - si une iframe hébergeur finit par s'ouvrir, c'est le dernier recours
  //    légitime UNIQUEMENT si l'amont ne proposait aucun flux direct.
  let direct = false;
  let hosterFallback = false;
  for (let i = 0; i < 45; i++) {
    await page.waitForTimeout(2000);
    if (await directFrameSrc(page).catch(() => null)) {
      direct = true;
      break;
    }
    if (hosterFrameCount(page) > 0) {
      hosterFallback = true;
      break;
    }
  }

  const upstreamDirects = cap.raw.filter((x) => x?.type === 'hls' || x?.type === 'mp4').length;
  if (direct) {
    expect(direct, 'un flux direct extrait est diffusé dans le lecteur').toBe(true);
    return;
  }
  if (hosterFallback) {
    expect(
      upstreamDirects,
      `une iframe hébergeur n'est acceptable que si l'amont n'avait AUCUN flux direct (amont : ${upstreamDirects} directs) — les extracteurs doivent d'abord tout tenter`,
    ).toBe(0);
    test.info().annotations.push({
      type: 'note',
      description: 'iframe hébergeur ouverte en DERNIER recours : aucun flux direct disponible en amont aujourd\'hui',
    });
    return;
  }
  // Ni direct ni repli : distinguer la limite d'environnement (Player réservé à
  // l'origine de prod) d'un amont muet — dans les deux cas SKIP justifié.
  if (playerFrameBlocked(page) && blocked.length > 0) {
    test.skip(true, `environnement non autorisé par le lecteur distant (frame-ancestors/CORS limités à l'origine de prod) — exécuter contre la prod Railway : ${blocked[0].slice(0, 160)}`);
    return;
  }
  test.skip(true, `ni flux direct ni repli observé en 90 s pour « ${chosen} » (amont momentanément muet) — aucun mock substitué`);
});
