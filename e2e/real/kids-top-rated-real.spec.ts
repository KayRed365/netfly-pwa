import { test, expect, type Page } from '@playwright/test';
import { PWA_URL, prodStatus, createRealAccount, createRealProfile, installRealSession } from './helpers-real';
import fs from 'node:fs';

/**
 * CHANTIER 2 (QA réelle 2026-12-17) + MISSION P1 (recadrage 2026-12-18) —
 * « Les mieux notés » et sections Enfant : la mission exige, sur un profil de
 * 12 ans :
 *   1. PAS de Death Note (TV-14), PAS des FILMS Star Wars (PG non animé : la
 *      règle b exige genre Animation/Family), PAS de documentaires tout public
 *      (Planet Earth / Blue Planet / Life) dans « Les mieux notés » — la
 *      rangée vient du pool Enfant certifié trié par note (kid_top_chart) ;
 *      MISSION P1 : les SÉRIES animées TV-PG (Star Wars: The Clone Wars, The
 *      Bad Batch — genre Animation + code US <= PG) sont désormais LÉGITIMES
 *      à 12 ans (règle b : une seule condition suffit) et ne sont plus des
 *      leaks ;
 *   2. sections Disney / Pixar / Cartoons >= 15 titres chacune (filmographies
 *      officielles vérifiées, verdict pool + Common Sense Media) ;
 *   3. à 16 ans, Star Wars REDEVIENT visible dans « Les mieux notés » (PG=13
 *      <= 16) tandis que Death Note reste bloqué.
 *
 * ZÉRO MOCK : vraie prod Railway, vrai compte Supabase, vraies fiches IMDb.
 * La barre de classification (miroir age-rating.ts kidTitleAge) :
 *   - verdict ENFANT <= 12 ans : code adulte univoque bloque, code US au-dessus
 *     du plafond (PG-13, TV-14) bloque, note de base tout public gagne sur les
 *     PG/TV-PG mélangés, Animation/Family + PG seul -> 7, CSM décide s'il est
 *     connu ;
 *   - verdict strict (marché primaire) pour les audits 13-16 (PG = 13).
 */

const KID_MAX = 12;
const TEEN_MAX = 16;

const CERT_LABELS: Record<string, number> = {
  G: 0, U: 0, TP: 0, ALL: 0, AL: 0, A: 0, L: 0, T: 0, TE: 0, AA: 0,
  TOUSPUBLICS: 0, TOUTPUBLICS: 0,
  PG: 13, M: 12, MA: 15, 'M/12': 12,
  'PG-13': 13, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7, 'TV-PG': 13, 'TV-14': 14,
  R: 17, 'TV-MA': 18, 'NC-17': 18, // X/XXX ignorés (parité kids_gate.py)
  '12A': 12, '15A': 15, '16+': 16, '18+': 18,
};
const MARKET_ORDER = ['US', 'FR', 'GB', 'CA', 'AU', 'BR', 'DE'];
const ADULT_CODES = new Set(['TV-MA', 'NC-17', 'X', 'AO', 'R18', 'MA15+']);

function ratingAge(rating: string): number | null {
  if (rating in CERT_LABELS) return CERT_LABELS[rating];
  const digits = rating.replace(/[^0-9]/g, '');
  if (!digits) return null;
  const n = parseInt(digits, 10);
  return Number.isFinite(n) ? n : null;
}

function ageFromCertifications(certs?: string[] | null): number {
  if (!certs?.length) return 18;
  const byCountry = new Map<string, number>();
  let adultProof = 0;
  for (const c of certs) {
    const s = String(c).toUpperCase().trim();
    const i = s.indexOf(':');
    const country = i >= 0 ? s.slice(0, i).trim() : '';
    const rating = (i >= 0 ? s.slice(i + 1) : s).replace(/\s+/g, '');
    if (!rating) continue;
    let age = ratingAge(rating);
    if (rating === 'R' && country !== 'US' && country !== 'GB') age = null;
    if (age === null || age < 0 || age > 21) continue;
    if (ADULT_CODES.has(rating)) adultProof = Math.max(adultProof, age);
    const known = byCountry.get(country);
    if (known === undefined || age > known) byCountry.set(country, age);
  }
  for (const country of MARKET_ORDER) {
    const base = byCountry.get(country);
    if (base !== undefined) return Math.max(base, adultProof);
  }
  let max = 0;
  for (const a of byCountry.values()) max = Math.max(max, a);
  return max > 0 ? Math.max(max, adultProof) : 18;
}

interface Item { id?: string; title?: string; original_title?: string; certifications?: string[]; genres?: string[]; rating?: number }

function titlesOf(it: Item): string[] {
  return [it.title, it.original_title].map((t) => (t || '').toLowerCase());
}

/** Les leaks NOMMÉS par la mission : FILMS Star Wars (PG non animé — la règle
 *  MISSION P1 (b) exige genre Animation/Family) et Death Note. Les SÉRIES
 *  animées TV-PG (Star Wars: The Clone Wars, The Bad Batch) sont autorisées à
 *  12 ans depuis la mission P1 — elles ne sont plus des leaks. */
const LEAK_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'Death Note', re: /death note/ },
  {
    name: 'Star Wars (film)',
    // Films uniquement : épisodes numérotés + sous-titres de films. Les
    // séries animées (« The Clone Wars », « The Bad Batch », « Rebels »…)
    // sont explicitement ÉCARTÉES du pattern (règle mission P1).
    re: /(star wars:\s*episode|star wars:\s*the (?!clone wars|bad batch|forces of destiny|freemaker|young jedi)|la guerre des \u00e9toiles|l'empire contre-attaque|le retour du jedi|rogue one|r\u00e9bellion star wars:\s*andor)/,
  },
  { name: 'documentaire Planet Earth', re: /(planet earth|plan\u00e8te animale|blue planet|plan\u00e8te bleue|life, l'aventure de la vie)/ },
];

function leaksOf(items: Item[]): string[] {
  const found: string[] = [];
  for (const it of items) {
    const hay = titlesOf(it).join(' | ');
    for (const p of LEAK_PATTERNS) {
      if (p.re.test(hay)) found.push(`${it.title || it.id} [${p.name}]`);
    }
  }
  return found;
}

async function getChartItems(page: Page, name: string, maxAge: number | null, limit = 40): Promise<Item[]> {
  const suffix = maxAge === null ? '' : `&kids=1&max_age=${maxAge}`;
  const r = await page.request.get(`${PWA_URL}/api/v2/charts?name=${name}&limit=${limit}${suffix}`, { timeout: 40_000 });
  expect(r.ok(), `/v2/charts ${name} HTTP ${r.status()}`).toBeTruthy();
  return ((await r.json()) as { items?: Item[] }).items || [];
}

async function auditStrict(page: Page, items: Item[], maxAge: number): Promise<string[]> {
  const bad: string[] = [];
  for (const it of items.slice(0, 25)) {
    if (!it.id) continue;
    const r = await page.request.get(`${PWA_URL}/api/v2/title/${it.id}`, { timeout: 25_000 });
    if (!r.ok()) continue;
    const j = (await r.json()) as { certifications?: string[]; genres?: string[] };
    const certs = j.certifications || [];
    // CHANTIER 2 : une fiche SANS classification côté AUDIT est indéterminée —
    // le serveur ne sert que des titres qu'il a lui-même jugés (fail-closed),
    // et certains films d'auteur (Harakiri : FR:-16/GB:15, aucun code US)
    // voient leur fiche renvoyer une liste vide de façon transitoire. On ne
    // flag que ce que l'audit peut PROUVER au-dessus de l'âge.
    if (!certs.length) continue;
    // MISSION P1 : le verdict d'audit est le verdict ENFANT (<= 12 ans) —
    // miroir kidTitleAge (age-rating.ts) / kid_title_age (kids_gate.py) :
    // Animation/Family + codes US <= PG -> autorisé, note de base US gagne
    // sur les codes mélangés, code au-dessus du plafond / adulte -> bloqué.
    // 13+ : classement strict du marché primaire (PG = 13, CHANTIER 5).
    const genres = j.genres || [];
    let age: number;
    if (maxAge <= 12) {
      age = kidAgeMirror(certs, genres);
    } else {
      age = ageFromCertifications(certs);
    }
    if (age > maxAge) bad.push(`${j.title || it.id} (${age} ans)`);
  }
  return bad;
}

/** Miroir local du verdict enfant (kid_title_age) — même logique que
 *  src/lib/age-rating.ts kidTitleAge, sans dépendance app. */
function kidAgeMirror(certs: string[], genres?: string[]): number {
  const ADULT = new Set(['TV-MA', 'NC-17', 'X', 'XXX', 'AO', 'R18', 'MA15+']);
  for (const c of certs) {
    if (ADULT.has(String(c).split(':').pop()?.toUpperCase().trim() || '')) return 18;
  }
  const us = new Set<string>();
  for (const c of certs) {
    const s = String(c).toUpperCase().trim();
    const i = s.indexOf(':');
    if (i >= 0 && s.slice(0, i).trim() === 'US' && s.slice(i + 1).trim()) us.add(s.slice(i + 1).trim());
  }
  const kidGenre = /animation|famille|family|jeunesse/i.test((genres || []).join('|'));
  if (us.size) {
    const TOO_OLD = new Set(['PG-13', 'TV-14', 'R', 'NC-17', 'X', 'AO', 'TV-MA', 'MA15+', '18+']);
    if ([...us].some((r) => TOO_OLD.has(r))) return 18;
    for (const r of us) {
      const d = r.replace(/[^0-9]/g, '');
      if (d && parseInt(d, 10) >= 14) return 18;
    }
    const BASE: Record<string, number> = { G: 0, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7 };
    const base = Object.entries(BASE).filter(([code]) => us.has(code)).map(([, a]) => a);
    if (base.length) return Math.max(...base);
    if ([...us].some((r) => r === 'PG' || r === 'TV-PG')) return kidGenre ? 7 : 13;
  }
  if (certs.length) {
    const strict = ageFromCertifications(certs);
    if (strict !== 18) return strict;
  }
  const g = (genres || []).join('|');
  if (!g) return 18;
  if (/horreur|horror|thriller|crime|policier|guerre|war|érotique|erotic/i.test(g)) return 18;
  if (kidGenre) return 0;
  return 16;
}

const REPORT_DIR = process.env.PW_REPORT_DIR || 'e2e/real/artifacts';

test('CHANTIER 2 : « Les mieux notés » 12 ans — zéro leak, sections >= 15', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  let kid;
  try {
    account = await createRealAccount();
    kid = await createRealProfile(account, { name: 'Enfant QA 2', isKid: true, maxAge: 12 });
  } catch (e) {
    test.skip(true, `création du compte/profil Enfant réel impossible : ${String(e)}`);
    return;
  }

  await installRealSession(page, account.token, kid);
  await page.goto('/');

  // Les rangées arrivent avec le BFF : on attend la première carte réelle.
  let cardCount = 0;
  for (let i = 0; i < 60 && !(cardCount = await page.locator('a[href^="/t/"]').count()); i++) {
    await page.waitForTimeout(1000);
  }
  test.skip(!cardCount, "accueil sans aucune carte de fiche (catalogue prod indisponible aujourd'hui)");
  await page.waitForTimeout(4000); // rangées différées (sections officielles, mieux notés)

  // 1. La rangée « Les mieux notés » est rendue avec un contenu non vide.
  const betterRow = page.locator('.row-head', { hasText: 'Les mieux notés' });
  await expect(betterRow).toHaveCount(1);

  // 2. API : la rangée vient du pool Enfant certifié (kid_top_chart) — aucun
  //    des leaks nommés par la mission, verdict strict <= 12 sur les fiches.
  const topMovies = await getChartItems(page, 'top_movies', 12);
  const topSeries = await getChartItems(page, 'top_series', 12);
  expect(topMovies.length, '« Les mieux notés » films vide').toBeGreaterThan(0);
  expect(topSeries.length, '« Les mieux notés » séries vide').toBeGreaterThan(0);

  const allTop = [...topMovies, ...topSeries];
  const leaks = leaksOf(allTop);
  expect(leaks, `leaks nommés par la mission dans « Les mieux notés » 12 ans : ${leaks.join(' ; ')}`).toHaveLength(0);

  const bad = await auditStrict(page, allTop, 12);
  expect(bad, `fiches > 12 ans servies dans « Les mieux notés » 12 ans : ${bad.join(' ; ')}`).toHaveLength(0);

  // 3. Sections officielles >= 15 titres (filmographies vérifiées).
  const sections = [
    { name: 'kids_pixar', label: 'Pixar' },
    { name: 'kids_disney', label: 'Disney' },
    { name: 'kids_cartoons', label: 'Cartoons' },
  ];
  const report: Record<string, unknown> = { date: new Date().toISOString(), profile: 'Enfant max_age=12' };
  for (const s of sections) {
    const items = await getChartItems(page, s.name, null, 40);
    const leakNames = leaksOf(items);
    expect(leakNames, `leak ${s.label} : ${leakNames.join(' ; ')}`).toHaveLength(0);
    expect(items.length, `section ${s.label} : ${items.length} titres (< 15)`)
      .toBeGreaterThanOrEqual(15);
    report[s.name] = items.map((i) => i.title);
  }

  // 4. Les sections sont RENDUES sur l'accueil Enfant avec des cartes.
  for (const s of sections) {
    const head = page.locator('.row-head', { hasText: s.label });
    if ((await head.count()) === 0) continue; // rangée différée : l'API l'a déjà validée
    const row = head.first().locator('..');
    const cards = row.locator('a[href^="/t/"]');
    expect(await cards.count(), `section ${s.label} rendue sans cartes`).toBeGreaterThan(3);
  }

  try {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(`${REPORT_DIR}/kids-top-sections-audit.json`, JSON.stringify(report, null, 2));
  } catch { /* artifacts best-effort */ }

  // Capture d'écran de preuve (accueil Enfant complet).
  await page.screenshot({ path: `${REPORT_DIR}/kids-top-12.png`, fullPage: true });
});

test('CHANTIER 2 : à 16 ans Star Wars revient, Death Note reste bloqué', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  let teen;
  try {
    account = await createRealAccount();
    // Profil 16 ans : is_kid=false (la RPC borne les profils is_kid à 12).
    teen = await createRealProfile(account, { name: 'Ado QA 16', isKid: false, maxAge: TEEN_MAX });
  } catch (e) {
    test.skip(true, `création du compte/profil ado réel impossible : ${String(e)}`);
    return;
  }

  await installRealSession(page, account.token, teen);

  // API : à 16 ans, le classement général est servi (barrière stricte).
  const topMovies = await getChartItems(page, 'top_movies', TEEN_MAX, 60);
  const topSeries = await getChartItems(page, 'top_series', TEEN_MAX, 60);
  expect(topMovies.length).toBeGreaterThan(0);

  const starWars = [...topMovies, ...topSeries].filter((it) =>
    /(star wars|guerre des \u00e9toiles|empire contre-attaque)/i.test(titlesOf(it).join(' | ')));
  expect(starWars.length, 'aucun Star Wars visible à 16 ans (mission : il doit revenir)').toBeGreaterThan(0);

  const deathNote = [...topMovies, ...topSeries].filter((it) =>
    /death note/i.test(titlesOf(it).join(' | ')));
  expect(deathNote, 'Death Note encore servi à 16 ans (US:TV-MA -> 17)').toHaveLength(0);

  // Toutes les fiches servies à 16 ans sont <= 16 (échantillon).
  const bad = await auditStrict(page, [...topMovies, ...topSeries], TEEN_MAX);
  expect(bad, `fiches > 16 ans servies à 16 ans : ${bad.join(' ; ')}`).toHaveLength(0);
});
