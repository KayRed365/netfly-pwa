import { test, expect, type Page } from '@playwright/test';
import { PWA_URL, prodStatus, createRealAccount, createRealProfile, installRealSession } from './helpers-real';
import fs from 'node:fs';

/**
 * BUG 3 (QA réelle 2026-12) — ACCUEIL DU PROFIL ENFANT : zéro contenu > 12 ans.
 *
 * Audit RÉEL de la page d'accueil d'un profil Enfant (max_age = 12) sur la
 * prod Railway : chaque carte affichée dans chaque rangée (Continuer à
 * regarder, rangées Jeunesse, Pour toi, Films du moment, Séries du moment,
 * Les mieux notés) est re-vérifiée contre le VRAI endpoint fiche du BFF.
 *
 * Règle de classification (miroir exact de src/lib/age-rating.ts) :
 *  - marché PRIMAIRE US → FR → GB/CA/AU/BR/DE (pas le max multi-pays) ;
 *  - preuve adulte globale : codes adultes UNIVOQUES uniquement (TV-MA,
 *    NC-17, X, XXX, AO, R18, MA15+, 18+) — un chiffre étranger >= 16 ne
 *    relève plus le marché primaire (BUG 3, miroir age-rating.ts) ;
 *  - sans classification : repli genres (Animation/Famille → 0, Horreur/
 *    Thriller/Crime/Guerre → 18, sinon 16) ; rien → 18.
 *
 * Vérifie AUSSI que le client envoie bien kids=1&max_age=12 au BFF pour
 * trending/charts/search, et que les chaînes TV live sont masquées.
 *
 * ZÉRO MOCK : vrai profil Enfant, vrai catalogue, vrai BFF de prod.
 */

const KID_MAX = 12;

const CERT_LABELS: Record<string, number> = {
  G: 0, U: 0, TP: 0, ALL: 0, AL: 0, A: 0, L: 0, T: 0, TE: 0, AA: 0,
  TOUSPUBLICS: 0, TOUTPUBLICS: 0,
  PG: 13, M: 12, MA: 15, 'M/12': 12,
  'PG-13': 13, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7, 'TV-PG': 13, 'TV-14': 14,
  R: 17, 'TV-MA': 18, 'NC-17': 18, // X/XXX ignorés (parité kids_gate.py)
  '12A': 12, '15A': 15, '16+': 16, '18+': 18,
};
const MARKET_ORDER = ['US', 'FR', 'GB', 'CA', 'AU', 'BR', 'DE'];
const ADULT_CODES = new Set(['TV-MA', 'NC-17', 'X', 'XXX', 'AO', 'R18', 'MA15+', '18+']);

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
    // Preuve adulte = code adulte UNIVOQUE uniquement (miroir de age-rating.ts,
    // BUG 3 : un chiffre étranger >= 16 ne relève plus le marché primaire).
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

function ageFallbackFromGenres(genres?: string[] | null): number {
  const g = (genres || []).join('|');
  if (!g) return 18;
  // CHANTIER 2 : le genre adulte GAGNE sur le genre enfant (Death Note =
  // Animation + Thriller ne doit plus passer par le repli enfance).
  if (/(horreur|horror|épouvante|epouvante|thriller|crime|policier|guerre|war|érotique|erotique|erotic|pornographi)/i.test(g)) return 18;
  if (/(animation|famille|family|jeunesse|kids?|enfants|dessin|court[- ]métrage|puppet|marionnette)/i.test(g)) return 0;
  return 16;
}

// CHANTIER 2 — verdict POOL (miroir kids_gate.kid_pool_verdict /
// cardsAllowedForKidPool) pour les cartes de genre enfant portées par les
// rangées CURATÉES (kids_* et sections Disney/Pixar/Cartoons) : les US:PG /
// TV-PG (13) y sont tolérés (cœur des franchises, mission >= 15 titres),
// mais PG-13/TV-14/R/TV-MA et tout code adulte univoque restent rejetés.
const POOL_US_CERTS = new Set(['G', 'TV-Y', 'TV-G', 'TV-Y7', 'TV-Y7-FV', 'PG', 'TV-PG']);
const POOL_US_TOO_OLD = new Set(['PG-13', 'TV-14', 'R', 'NC-17', 'X', 'AO', 'TV-MA', 'MA15+', '18+']);
const POOL_ADULT_CODES = new Set(['TV-MA', 'NC-17', 'X', 'AO', 'R18', 'MA15+']);

function kidGenre(genres?: string[] | null): boolean {
  return /(animation|famille|family|jeunesse|kids?|enfants|dessin)/i.test((genres || []).join('|'));
}

function poolAllowed(certs: string[], genres?: string[] | null): boolean {
  const parsed = certs.map((c) => {
    const s = String(c).toUpperCase().trim();
    const i = s.indexOf(':');
    return { country: i >= 0 ? s.slice(0, i).trim() : '', rating: i >= 0 ? s.slice(i + 1).replace(/\s+/g, '') : s };
  });
  for (const c of parsed) if (POOL_ADULT_CODES.has(c.rating)) return false;
  const us = parsed.filter((c) => c.country === 'US').map((c) => c.rating);
  if (!us.length) return ageFallbackFromGenres(genres) <= KID_MAX; // repli fail-closed
  if (!us.some((r) => POOL_US_CERTS.has(r))) return false;
  if (us.some((r) => POOL_US_TOO_OLD.has(r))) return false;
  return true;
}

interface Verdict { token: string; title: string; age: number; basis: string; ok: boolean }

async function auditCard(page: Page, token: string): Promise<Verdict> {
  const r = await page.request.get(`${PWA_URL}/api/v2/title/${token}`, { timeout: 25_000 });
  if (!r.ok()) return { token, title: `HTTP ${r.status()}`, age: 99, basis: 'fiche illisible', ok: false };
  const j = (await r.json()) as { title?: string; certifications?: string[]; genres?: string[] };
  const certs = j.certifications || [];
  let age: number;
  let basis: string;
  if (certs.length) {
    age = ageFromCertifications(certs);
    basis = `certs=${certs.join(',')} (primaire US→FR)`;
  } else {
    age = ageFallbackFromGenres(j.genres || []);
    basis = `sans classification, genres=[${(j.genres || []).join('|')}]`;
  }
  // CHANTIER 2 : le verdict est ROW-AWARE. Rangée curatée de genre enfant
  // (Animation/Famille) => verdict POOL (PG/TV-PG tolérés, TV-14/PG-13/adulte
  // rejetés). Le reste (Drame, Action, Documentaire pur...) exige l'âge strict
  // <= 12 — Star Wars IV (PG, non enfant) et Death Note (TV-MA) restent bloqués.
  const strictOk = age <= KID_MAX;
  const poolOk = kidGenre(j.genres || []) && poolAllowed(certs, j.genres || []);
  const ok = strictOk || poolOk;
  if (poolOk && !strictOk) basis += ' [pool enfant: Animation/Famille + US G/PG]';
  return { token, title: j.title || token, age, basis, ok };
}

test('BUG 3 : accueil du profil Enfant (12 ans) — aucune fiche > 12 ans dans aucune rangée', async ({ page }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  let account: Awaited<ReturnType<typeof createRealAccount>> | null = null;
  let kid;
  try {
    account = await createRealAccount();
    kid = await createRealProfile(account, { name: 'Enfant QA', isKid: true, maxAge: 12 });
  } catch (e) {
    test.skip(true, `création du compte/profil Enfant réel impossible : ${String(e)}`);
    return;
  }

  // Espionne les appels BFF : trending/charts/search doivent porter kids=1&max_age=12.
  const unfiltered: string[] = [];
  page.on('request', (req) => {
    const u = req.url();
    if (!/\/api\/v2\/(trending|charts|search)\?/.test(u)) return;
    // Rangées Jeunesse (name=kids_*) : filtrées côté API PAR CHART NAME, sans
    // kids=1 (comportement voulu — "toujours filtrée, même hors profil Enfant").
    if (/name=kids_/.test(u)) return;
    if (!/[?&]kids=1(&|$)/.test(u) || !/[?&]max_age=12(&|$)/.test(u)) unfiltered.push(u);
  });

  await installRealSession(page, account.token, kid);
  await page.goto('/');

  // Les rangées arrivent avec la réponse du BFF (la barrière kids vérifie les
  // certifications primaires au premier passage — cache froid plus long) : on
  // attend la première carte réelle plutôt qu'un délai fixe.
  let cardCount = 0;
  for (let i = 0; i < 60 && !(cardCount = await page.locator('a[href^="/t/"]').count()); i++) {
    await page.waitForTimeout(1000);
  }
  test.skip(!cardCount, "accueil sans aucune carte de fiche (catalogue prod indisponible aujourd'hui)");
  await page.waitForTimeout(2500); // rangées différées (Pour toi, mieux notés)

  // Les chaînes TV live sont interdites aux profils restreints.
  await expect(page.locator('.row-head', { hasText: 'Chaînes TV' })).toHaveCount(0);

  // Toutes les cartes de fiche visibles sur l'accueil (toutes rangées confondues).
  const links = await page.locator('a[href^="/t/"]').evaluateAll((els) =>
    els.map((el) => (el as HTMLAnchorElement).getAttribute('href') || '').filter(Boolean)
  );
  const tokens = [...new Set(links.map((h) => h.replace(/^\/t\//, '').split(/[?#]/)[0]))].slice(0, 60);
  test.skip(tokens.length === 0, 'accueil sans aucune carte de fiche (catalogue prod indisponible aujourd\'hui)');

  const verdicts: Verdict[] = [];
  for (const token of tokens) verdicts.push(await auditCard(page, token));
  const bad = verdicts.filter((v) => !v.ok);

  const reportDir = process.env.PW_REPORT_DIR || 'e2e/real/artifacts';
  try {
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(`${reportDir}/kids-home-audit.json`, JSON.stringify({
      date: new Date().toISOString(),
      profile: 'Enfant max_age=12',
      cards_audited: verdicts.length,
      overage: bad,
      verdicts,
    }, null, 2));
  } catch { /* artifacts best-effort */ }

  if (bad.length) {
    console.warn(`[kids-home] CONTENUS >12 DANS L'ACCUEIL : ${bad.map((b) => `${b.title} (${b.age} ans, ${b.basis})`).join(' ; ')}`);
  }
  expect(unfiltered, `des appels trending/charts/search SANS kids=1&max_age=12 : ${unfiltered.slice(0, 3).join(' | ')}`).toHaveLength(0);
  expect(bad, `contenus >12 ans visibles sur l'accueil Enfant (${bad.map((b) => b.title).join(', ')})`).toHaveLength(0);
});
