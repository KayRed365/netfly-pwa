/**
 * Helpers P5.9 — tests device-simulés contre la prod RÉELLE (zéro mock).
 * Réutilise les comptes jetables réels de helpers-real.ts (Supabase prod).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import {
  createRealAccount,
  installRealSession,
  prodStatus,
  realSearch,
  type RealAccount,
} from './helpers-real';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ART = path.resolve(HERE, '../../artifacts/phase59');

/** Prépare le dossier des captures (une par étape, preuve visuelle obligatoire). */
export function art(): string {
  fs.mkdirSync(ART, { recursive: true });
  return ART;
}

/** Capture nommée — chaque étape d'un test laisse une preuve visuelle. */
export async function shot(page: Page, name: string): Promise<string> {
  const file = path.join(art(), name);
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

/**
 * P5.9 : le projet `iphone` (webkit) ne démarre pas sur ce rig — dépendances
 * système manquantes (vérifié `webkit.launch()` → Error deps). Les specs le
 * sautent avec cette justification ; android (chromium = WebView Android) et
 * desktop-chromium (moteur = WebView2 Windows) couvrent l'appareil réel.
 */
export function skipIphone(testInfo: TestInfo): void {
  test.skip(testInfo.project.name === 'iphone', 'P5.9 rig : webkit sans dépendances système — l\'appareil est couvert par android (Pixel 7, moteur WebView) + desktop-chromium (moteur WebView2)');
}

/* ----------------------------- Compte réel partagé ----------------------------- */

let accountPromise: Promise<RealAccount> | null = null;
/** UN compte jetable réel par runner (créé une fois, réutilisé par les specs du fichier). */
export function sharedAccount(): Promise<RealAccount> {
  accountPromise ??= createRealAccount();
  return accountPromise;
}

/** Session réelle installée dans le navigateur (terms + token + profil actif). */
export async function setupSession(page: Page): Promise<RealAccount> {
  const acc = await sharedAccount();
  await installRealSession(page, acc.token, acc.profile);
  return acc;
}

/**
 * Visiteur réel non connecté : terms acceptés + promo fermée (l'équivalent
 * exact des deux clics que fait un vrai utilisateur à la première visite).
 * Sans ça, la popup AppPromo (1,2 s après le boot) recouvre la page et les
 * clics tombent dans le dialog — comportement observé au run B-8 du 27/12.
 */
export function guestInit(page: Page): void {
  page.addInitScript(() => {
    try {
      localStorage.setItem('netfly.terms.accepted', '2026-12-09');
      localStorage.setItem('nf_app_promo_off', '1');
    } catch { /* stockage indisponible */ }
  });
}

/** Navigation « vraie visite » avec les gates passées comme un utilisateur. */
export async function visit(page: Page, path: string, opts: { wait?: string } = {}): Promise<void> {
  guestInit(page);
  await page.goto(`${PWA_URL()}${path}`, { waitUntil: 'domcontentloaded' });
  if (opts.wait) await page.waitForSelector(opts.wait, { timeout: 45_000 });
}

/**
 * La bannière « Connecter votre Google Drive » recouvre le haut de page au
 * boot d'un compte neuf : un vrai utilisateur clique « Plus tard ». Le test
 * fait pareil — sinon les clics fiche tombent sous la bannière.
 */
export async function dismissDriveBanner(page: Page): Promise<void> {
  const later = page.getByRole('button', { name: /^Plus tard$/ });
  for (let i = 0; i < 3; i++) {
    if ((await later.count()) === 0) return;
    try { await later.first().click({ timeout: 2500 }); } catch { return; }
    await page.waitForTimeout(400);
  }
}

/* ----------------------------- Navigation réelle ----------------------------- */

export interface FicheOpen {
  skip: string;
  token: string;
  title: string;
}

/** Ouvre la fiche du premier résultat RÉEL du catalogue (le même chemin qu'un
 *  clic utilisateur : recherche → résultat → /t/<token>). */
export async function openFiche(page: Page, query: string): Promise<FicheOpen> {
  const st = await prodStatus();
  if (!st.ok) return { skip: st.justification, token: '', title: '' };
  const items = await realSearch(query);
  const first = items[0];
  if (!first?.id) return { skip: `« ${query} » absent du catalogue du jour`, token: '', title: '' };
  const title = String(first.title || first.name || query);
  await page.goto(`${PWA_URL()}/t/${first.id}`, { waitUntil: 'domcontentloaded' });
  return { skip: '', token: String(first.id), title };
}

export const PWA_URL = (): string => process.env.PWA_BASE_URL || 'https://netfly-pwa-temp-production.up.railway.app';

/** La fiche est rendue (h1 présent) — sinon skip justifié (prod dégradée). */
export async function expectFiche(page: Page, title: string): Promise<void> {
  await page.waitForSelector('h1', { timeout: 30_000 });
  const h1 = (await page.locator('h1').first().textContent()) || '';
  expect.soft(h1.length, 'fiche sans titre (page noire — le bug P0-2 des phases précédentes)').toBeGreaterThan(0);
}

/* ----------------------------- Flux lecteur réel ----------------------------- */

export interface PlayerState {
  opened: boolean;
  reason?: string;
  sourceCount: number;
  menuOpened: boolean;
}

/**
 * Clic « Regarder » → PlayerBridge monté → menu Sources ouvert.
 * Le clic « Regarder » d'une série s'appelle « Regarder S1 É1 » — regex
 * ^Regarder couvre film et série.
 */
export async function watchAndOpenSources(page: Page, opts: { waitSourcesMs?: number } = {}): Promise<PlayerState> {
  const reg = page.getByRole('button', { name: /^Regarder/ }).first();
  if (!(await reg.count())) return { opened: false, reason: 'aucun bouton « Regarder » sur la fiche (titre sans source)', sourceCount: 0, menuOpened: false };
  await reg.click();
  // Le lecteur s'ouvre IMMÉDIATEMENT (PHASE A) — PlayerBridge monté.
  await page.waitForSelector('[data-testid="player-bridge"]', { timeout: 30_000 });
  // Les sources arrivent au fil de l'eau (cascade plugins + cache 24 h) :
  // on attend la première, borné.
  const budget = opts.waitSourcesMs ?? 45_000;
  const t0 = Date.now();
  let sources = 0;
  while (Date.now() - t0 < budget) {
    sources = await page.locator('[data-testid="source-item"]').count();
    if (sources > 0) break;
    // Le compteur live texte suffit à conclure « cascade terminée, 0 source »
    const counter = page.locator('[data-testid="sources-live-counter"]');
    if ((await counter.count()) === 0) {
      // le loader est parti sans source-item : le menu peut déjà être rempli
      sources = await page.locator('[data-testid="source-item"]').count();
      if (sources > 0) break;
    }
    await page.waitForTimeout(600);
  }
  // Ouvre le menu Sources (présent dès 2 sources ; à 1 seule, la source
  // courante est déjà visible via sources-counter-meta).
  const srcBtn = page.locator('button.pb-srcbtn');
  let menuOpened = false;
  if ((await srcBtn.count()) > 0) {
    await srcBtn.first().click();
    menuOpened = await page.locator('[data-testid="sources-menu"]').isVisible().catch(() => false);
  }
  return { opened: true, sourceCount: sources, menuOpened };
}

/* ----------------------------- Diagnostic réseau ----------------------------- */

/** Capture console errors + page errors pendant un test (preuve du rapport). */
export function captureErrors(page: Page, into: { console: string[]; page: string[] }): void {
  page.on('console', (m) => { if (m.type() === 'error') into.console.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => into.page.push(String(e).slice(0, 200)));
}

/** Nombre de torrents RÉELS d'un épisode via le BFF prod (diagnostic B-4). */
export async function stremioCount(token: string, season: number, episode: number): Promise<{ count: number; http: number }> {
  const r = await fetch(`${PWA_URL()}/stremio-streams?token=${encodeURIComponent(token)}&season=${season}&episode=${episode}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) return { count: 0, http: r.status };
  const j = (await r.json()) as { count?: number; streams?: unknown[] };
  return { count: j.count ?? j.streams?.length ?? 0, http: r.status };
}
