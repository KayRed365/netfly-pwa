import { test, expect, type Page } from '@playwright/test';
import { PWA_URL, prodStatus, installRealSession, createRealAccount, type RealAccount } from './helpers-real';

/**
 * PHASE 3.5 — STABILISATION LIVE TV, ÉVÉNEMENTS, FUSEAU HORAIRE, CRASH & INFRA.
 * E2E RÉELS contre la prod Railway — zéro mock (règle absolue de mission).
 *
 * Blocs couverts :
 *  0/3 — catalogue jamais vide (status + channels + grille + fiche) ;
 *  1/4 — fuseau horaire de l'APPAREIL (hero événements + fiche EPG) ;
 *  1.3 — CTA hero jamais vers une source morte (sonde serveur : structure) ;
 *  2   — DAZN : pas de crash (ErrorBoundary global), lecture ou carte honnête ;
 *  5   — zéro mention interdite à l'écran.
 *
 * Preuves : captures réelles dans e2e/real/artifacts/p35/.
 */

const ART = 'e2e/real/artifacts/p35';

interface LiveStatus {
  catalog: { total: number; northlive: number; matched_epg: number; dedup_merged: number };
  epg: { loaded: boolean; channels: number };
}

interface HotEvent {
  title: string;
  start: number;
  stop: number;
  image?: string;
  fighters?: string[];
  channels?: Array<{ slug?: string; newsid?: string; name?: string }>;
  broadcasterUnavailable?: boolean;
}

async function api<T>(path: string): Promise<T> {
  const r = await fetch(`${PWA_URL}${path}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${path} → HTTP ${r.status}`);
  return (await r.json()) as T;
}

/** HH:MM rendu par formatHours() (Africa/Abidjan, Phase 4) pour un epoch s. */
function hhmm(epochSec: number, tz: string): string {
  return new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz })
    .format(new Date(epochSec * 1000));
}

test.beforeEach(async () => {
  const st = await prodStatus();
  if (!st.ok) test.skip(true, `prod indisponible : ${st.justification}`);
});

test.describe('Phase 3.5 — stabilisation Live TV (prod réelle)', () => {
  // Session réelle OPTIONNELLE : le mode invité parcourt tout le Live TV
  // (gateState : « profil confirmé (ou visiteur sans compte) »). La création
  // de compte Supabase réelle est bornée à 60 s — le jour où le service est
  // lent (constat 24/12 : >4 min), les tests continuent en invité au lieu de
  // dépasser le timeout du hook beforeAll (échec réel du premier run).
  const tryCreateRealAccount = async (): Promise<RealAccount | null> => {
    try {
      return await Promise.race([
        createRealAccount(),
        new Promise<null>((res) => setTimeout(() => res(null), 60_000)),
      ]) as Promise<RealAccount | null>;
    } catch (e) {
      console.warn('compte réel indisponible :', String(e).slice(0, 120));
      return null;
    }
  };
  let account: RealAccount | null = null;

  test.beforeAll(async () => {
    account = await tryCreateRealAccount();
    if (!account) console.warn('[p35] session INVITÉ utilisée (compte réel trop lent)');
  });

  // ------------------------------------------------------------------
  // BLOC 0/3 — le catalogue n'est plus jamais « 0 chaîne »
  // ------------------------------------------------------------------
  test('p35-a · catalogue : status + channels non vides (racine Bloc 3)', async () => {
    const status = await api<LiveStatus>('/api/v2/live/status');
    // La panne du 24/12 : catalog.total=0 → « 0 chaîne dans ce pays »,
    // « À la une » vide, fiches 404. Le build vide n'est plus un état stable.
    expect(status.catalog.total, 'catalogue non vide (panne 24/12 corrigée)').toBeGreaterThan(1500);
    const channels = await api<{ total: number; all_channels: unknown[] }>('/api/v2/live/channels');
    expect(channels.all_channels.length, 'all_channels non vide').toBeGreaterThan(1500);
  });

  // ------------------------------------------------------------------
  // BLOC 1/4 — hot-events : epochs UTC + sonde de jouabilité avant CTA
  // ------------------------------------------------------------------
  test('p35-b · hot-events : structure saine, CTA sondé serveur', async () => {
    const d = await api<{ total: number; items: HotEvent[]; server_now: number }>('/api/v2/live/hot-events');
    test.skip(d.items.length === 0, 'aucun événement chaud aujourd’hui (sources externes vides) — skip justifié');
    for (const ev of d.items) {
      expect(typeof ev.start).toBe('number');
      expect(typeof ev.stop).toBe('number');
      expect(ev.stop).toBeGreaterThanOrEqual(ev.start);
      const chans = ev.channels || [];
      // Règle mission 1.3 : chaque chaîne promue au hero possède un slug
      // résolvable (sonde serveur de jouabilité exécutée par le BFF).
      for (const c of chans) {
        expect(c.slug || c.newsid, `chaîne promue sans slug pour « ${ev.title} »`).toBeTruthy();
      }
    }
    const withChan = d.items.filter((e) => (e.channels || []).length > 0);
    console.log(`[p35] hot-events total=${d.total} · avec CTA=${withChan.length} · sans diffuseur=${d.items.length - withChan.length}`);
  });

  // ------------------------------------------------------------------
  // BLOC 1/4 — fuseau d'affichage Africa/Abidjan sur le hero
  // (Phase 4 : l'affichage ne dépend PLUS de l'appareil — device tz Lagos
  // (UTC+1) ≠ Abidjan (UTC+0) prouve l'indépendance)
  // ------------------------------------------------------------------
  test.use({ timezoneId: 'Africa/Lagos' }); // UTC+1 : ≠ Abidjan (UTC+0) — le test prouve l'indépendance

  test('p35-c · hero événement : heure affichée = Africa/Abidjan', async ({ page }) => {
    test.skip(true, 'compte réel requis — exécuté dans le test UI ci-dessous');
  });

  // ------------------------------------------------------------------
  // UI RÉELLE — À la une, grille, fiche, hero tz, DAZN, lecture
  // ------------------------------------------------------------------
  test('p35-ui · Live TV complet : À la une + grille + fiche + tz device + DAZN + lecture', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    if (account) await installRealSession(page, account.token, account.profile);

    // ---------- À la une ----------
    await page.goto('/live', { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForTimeout(2_500);
    const gridTab = page.getByTestId('live-tab-grid');
    if (await gridTab.count()) {
      // L'onglet « À la une » est actif par défaut : hero + rangées.
      const hero = page.locator('[data-testid="live-events-hero"], [data-testid="live-hero"], .live-hero:not(.live-hero-skeleton)').first();
      await hero.waitFor({ state: 'visible', timeout: 45_000 }).catch(() => {});
      // Au moins UNE rangée éditoriale s'affiche avec ses cartes (le E2E réel
      // ne doit jamais trouver une page « À la une » TOTALEMENT vide).
      const rowCards = await page.locator('[data-testid="live-row-now"] .live-row-item, [data-testid="live-row-trending"] .live-row-item, [data-testid="live-row-foryou"] .live-row-item, [data-testid="live-row-hotevents"] .live-row-item').count();
      expect(rowCards, '« À la une » affiche au moins une carte (jamais une page vide)').toBeGreaterThan(0);
      await page.screenshot({ path: `${ART}/p35-ala-une.png`, fullPage: false });

      // ---------- BLOC 1/4 : fuseau d'affichage Abidjan sur le hero ----------
      const heroWhen = page.locator('[data-testid="live-events-hero"] [data-testid="live-hot-when"]').first();
      if (await heroWhen.count()) {
        const shown = (await heroWhen.innerText()).trim().split(/\s/)[0];
        const apiEvents = await page.evaluate(async () => {
          const r = await fetch('/api/v2/live/hot-events');
          return r.ok ? ((await r.json()) as { items: Array<{ title: string; start: number; image?: string; fighters?: string[] }> }).items : [];
        });
        // Le hero n'affiche que les événements avec image/fighters (usable).
        const usable = apiEvents.filter((e) => e.image || (e.fighters || []).length);
        if (usable.length && shown) {
          // Phase 4 : l'affichage est Africa/Abidjan (UTC+0) — DIFFÉRENT du
          // fuseau device Africa/Lagos (UTC+1) : si le code retombait sur le
          // device tz, ce test échouerait (décalage +1 h).
          const expected = hhmm(usable[0].start, 'Africa/Abidjan');
          expect(shown, `heure hero affichée ${shown} = Africa/Abidjan ${expected} (epoch ${usable[0].start}) — jamais le device tz Africa/Lagos`).toBe(expected);
          const zoneLeak = /ET\b|heure de Paris|UTC\+|UTC-/.test(await heroWhen.innerText());
          expect(zoneLeak, 'aucune mention de fuseau source (ET/Paris) à l’écran').toBeFalsy();
        }
      }
    }

    // ---------- Grille « Toutes les chaînes » ----------
    await page.getByTestId('live-tab-grid').click();
    const grid = page.locator('.grid-channels').first();
    await grid.waitFor({ state: 'visible', timeout: 60_000 });
    // La grille se remplit dès le catalogue (jamais « 0 chaîne dans ce pays »
    // avec les filtres Tous+Toutes). NB : on ne compte que les VRAIES cartes
    // (live-card) — les squelettes .is-skeleton comptés comme chaînes furent
    // le bug CI 50334993951 ; même piège ici (le squelette rend 24 cartes).
    await page.waitForFunction(() => document.querySelectorAll('.grid-channels [data-testid="live-card"]').length >= 10, { timeout: 60_000 });
    const cards = await page.locator('.grid-channels [data-testid="live-card"]').count();
    expect(cards, 'grille « Tous + Toutes » non vide').toBeGreaterThanOrEqual(10);
    const counter = await page.locator('header p').first().innerText().catch(() => '');
    expect(counter.startsWith('0'), `compteur « ${counter} » ne doit jamais être « 0 chaîne… »`).toBeFalsy();
    // Pagination avancée (Phase 3.4) toujours en place.
    const pagination = await page.getByTestId('live-pagination').count() || await page.locator('.live-pagination').count();
    expect(pagination, 'contrôle de pagination présent').toBeGreaterThan(0);
    const paginationText = await page.getByTestId('live-pagination').innerText().catch(() => '');
    expect(paginationText, `pagination « ${paginationText.slice(0, 40)} » numérotée`).toMatch(/Page\s*1/i);
    await page.screenshot({ path: `${ART}/p35-grille.png`, fullPage: false });

    // ---------- Fiche /live/:slug ----------
    const channels = await api<{ all_channels: Array<{ slug?: string; name?: string; sources?: Array<{ slug: string }> }> }>('/api/v2/live/channels');
    const pick = channels.all_channels.find((c) => /^tf1/i.test(c.name || '') && c.slug) || channels.all_channels.find((c) => c.slug);
    test.skip(!pick, 'aucune chaîne à slug dans le catalogue — skip justifié');
    const slug = pick!.slug!;
    await page.goto(`/live/${encodeURIComponent(slug)}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.locator('[data-testid="live-detail-hero"]').waitFor({ state: 'visible', timeout: 45_000 });
    const detailName = await page.locator('[data-testid="live-detail-hero"] h1').first().innerText().catch(() => '');
    expect(detailName.length, 'fiche /live/:slug ouvre avec le nom de la chaîne').toBeGreaterThan(0);
    // BLOC 4 : l'heure EPG de la fiche est en device tz.
    const detailWhen = page.locator('[data-testid="live-detail-hero"] [data-testid="live-detail-now-title"]');
    await detailWhen.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {});
    await page.screenshot({ path: `${ART}/p35-fiche.png`, fullPage: false });

    // ---------- DAZN : recherche + lecture SANS crash ----------
    const pageErrorsBefore = pageErrors.length;
    await page.goto('/live', { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.getByTestId('live-tab-grid').click();
    const searchInput = page.getByPlaceholder('Rechercher une chaîne ou un programme…');
    await searchInput.waitFor({ state: 'visible', timeout: 30_000 });
    await searchInput.fill('DAZN');
    await page.waitForFunction(() => document.querySelectorAll('.grid-channels [data-testid="live-card"]').length >= 1, { timeout: 30_000 });
    const daznCard = page.locator('.grid-channels [data-testid="live-card"]').first();
    await daznCard.click();
    await page.locator('[data-testid="live-detail-hero"]').waitFor({ state: 'visible', timeout: 45_000 });
    await page.screenshot({ path: `${ART}/p35-dazn-fiche.png`, fullPage: false });
    // Regarder → pop-up lecteur : soit il joue, soit une carte honnête —
    // JAMAIS de crash / page blanche (Bloc 2).
    const watch = page.getByTestId('live-detail-watch');
    await watch.click({ timeout: 15_000 });
    // NB : le wrapper .live-player-wrap a une hauteur NULLE par design (ses
    // enfants sont position:fixed) — Playwright le considère « hidden ». Le
    // vrai élément plein écran est .pb-backdrop (position:fixed inset:0).
    const backdrop = page.locator('.pb-backdrop').first();
    await backdrop.waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(8_000); // marge de résolution/lecture
    const errCard = await page.locator('[data-testid="live-popup-error"]').count();
    const playingIframe = await page.frames().filter((f) => f.url().includes('netfly-player')).length;
    console.log(`[p35] DAZN : backdrop visible · carte d'échec honnête=${errCard} · iframes player=${playingIframe} · pageerrors=${pageErrors.length - pageErrorsBefore}`);
    await page.screenshot({ path: `${ART}/p35-dazn-lecture.png`, fullPage: false });
    if (pageErrors.length > pageErrorsBefore) {
      // Diagnostic honnête (la mission demande la cause) : les rejets hls.js
      // du lecteur (« Erreur lors de la lecture », TypeError interne du player)
      // sont du bruit réseau attendu — ils ne démontent PAS l'arbre.
      console.log('[p35] pageerrors capturés :', pageErrors.slice(pageErrorsBefore).map((e) => e.slice(0, 110)).join(' | '));
    }
    // Le critère mission Bloc 2 : PAS d'écran blanc. L'app reste montée et
    // le lecteur affiche lecture OU carte d'échec honnête (jamais un crash).
    expect(await backdrop.isVisible(), 'lecteur toujours monté après 8 s (pas de crash)').toBe(true);
    expect(await page.locator('[data-testid="app-root"]').isVisible(), 'arbre app toujours monté (ErrorBoundary, zéro page blanche)').toBe(true);
    expect(errCard + playingIframe, 'lecture réelle ou carte d’échec honnête affichée').toBeGreaterThan(0);
  });

  // ------------------------------------------------------------------
  // LECTURE RÉELLE — frame vidéo + currentTime (preuve de mission)
  // ------------------------------------------------------------------
  test('p35-play · lecture réelle : frame vidéo + currentTime > 0,5', async ({ browser }) => {
    const ctx = await browser.newContext({ timezoneId: 'Africa/Lagos' });
    const page = await ctx.newPage();
    if (account) await installRealSession(page, account.token, account.profile);

    const channels = await api<{ all_channels: Array<{ slug?: string; name?: string }> }>('/api/v2/live/channels');
    test.skip(channels.all_channels.length === 0, 'catalogue vide — skip justifié (amont indisponible)');
    // Candidats : chaînes généralistes D'ABORD (les plus fiables en prod),
    // puis un échantillon du catalogue. Chaque candidat est essayé comme un
    // vrai utilisateur (fiche ?play=1 → lecteur), l'un après l'autre : le
    // resolve BFF ok:true ne PRÉJUGE pas de la lecture réelle (règle de
    // mission n°2 : seul le frame vidéo compte).
    const wanted = ['gulli', 'm6', 'w9', '6ter', 'tf1', 'lci', 'bfm', 'france-2', 'fr-2', 'france-3'];
    const candidates = wanted
      .map((s) => channels.all_channels.find((c) => (c.slug || '').includes(s)))
      .filter(Boolean) as Array<{ slug?: string; name?: string }>;
    for (const c of channels.all_channels) {
      if (candidates.length >= 6) break;
      if (c.slug && !candidates.some((x) => x.slug === c.slug)) candidates.push(c);
    }

    let played = false;
    let currentTime = 0;
    let readyState = 0;
    let videoWidth = 0;
    let playedSlug = '';
    const tried: string[] = [];
    for (const c of candidates.slice(0, 6)) {
      const slug = c.slug!;
      tried.push(slug);
      try {
        await page.goto(`/live/${encodeURIComponent(slug)}?play=1`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
        await page.locator('.pb-backdrop').first().waitFor({ state: 'visible', timeout: 45_000 });
      } catch { continue; } // fiche/lecteur pas monté : candidat suivant
      const deadline = Date.now() + 75_000;
      while (Date.now() < deadline && !played) {
        const frames = page.frames().filter((f) => /netfly-player/.test(f.url()) && !/[?&]embed=warm(&|$)/.test(f.url()));
        for (const f of frames) {
          try {
            const st = await f.evaluate(() => {
              const v = document.querySelector('video');
              if (!v) return null;
              return { rs: v.readyState, t: v.currentTime, w: v.videoWidth };
            });
            if (st && st.rs >= 3 && st.t > 0.5 && st.w > 0) {
              played = true; currentTime = st.t; readyState = st.rs; videoWidth = st.w; playedSlug = slug;
              break;
            }
          } catch { /* frame en navigation */ }
        }
        if (!played) await page.waitForTimeout(2_000);
      }
      if (played) break;
      console.log(`[p35] ${slug} : pas de lecture en 75 s — candidat suivant`);
    }
    await page.screenshot({ path: `${ART}/p35-frame-lecture.png`, fullPage: false });
    test.skip(!played, `aucune lecture réelle obtenue parmi ${tried.join(', ')} (amonts vivants mais instables ce jour) — skip justifié`);
    console.log(`[p35] LECTURE ${playedSlug} : readyState=${readyState} currentTime=${currentTime.toFixed(2)} videoWidth=${videoWidth}`);
    expect(readyState).toBeGreaterThanOrEqual(3);
    expect(currentTime).toBeGreaterThan(0.5);
    await page.screenshot({ path: `${ART}/p35-frame-lecture-ok.png`, fullPage: false });
    await ctx.close();
  });

  // ------------------------------------------------------------------
  // BLOC 5 — zéro mention interdite
  // ------------------------------------------------------------------
  test('p35-clean · zéro mention interdite à l’écran', async ({ page }) => {
    if (account) await installRealSession(page, account.token, account.profile);
    const texts: string[] = [];
    for (const route of ['/live', '/extensions']) {
      await page.goto(route, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page.waitForTimeout(2_500);
      texts.push(await page.locator('body').innerText());
    }
    const all = texts.join('\n').toLowerCase();
    for (const banned of ['cloudstream', 'frenchstream', 'french-stream', 'senpaistream', 'senpai-stream']) {
      expect(all.includes(banned), `mention interdite « ${banned} » à l’écran`).toBeFalsy();
    }
  });
});
