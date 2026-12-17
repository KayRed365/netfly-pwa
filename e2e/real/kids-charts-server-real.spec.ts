import { test, expect } from '@playwright/test';
import { PWA_URL, prodStatus } from './helpers-real';

/**
 * CHANTIER 3 SERVEUR (QA réelle 2026-12-17) — la barrière Enfant doit tenir
 * CÔTÉ SERVEUR sur les rangées générales, pas seulement dans le client.
 *
 * Preuve du bug (avant commit 50a76c9 de Netfly-api_testt) :
 *   GET /v2/charts?name=top_series&kids=1&max_age=12 renvoyait
 *   « Death Note » (AU:PG) parce que la lecture de sa fiche échouait et que
 *   le fail-open tolérant l'admettait sur les rangées GÉNÉRALES.
 *   Le fix réserve le fail-open aux pools Enfant (kid_pool=True) et passe en
 *   FAIL-CLOSED les rangées générales (top_movies, top_series, popular_*).
 *
 * Ce test interroge la prod RAILWAY via le BFF réel (/api/* du PWA, qui
 * ajoute X-API-Key côté serveur) et doit ÉCHOUER si la prod renvoie Death
 * Note ou toute fiche > 12 ans sur une rangée générale kids — pas skip.
 *
 * ZÉRO MOCK : vraie API de prod, vraies données IMDb.
 */

/** Marché primaire : le PREMIER pays disponible décide (miroir age-rating.ts). */
const MARKET_ORDER = ['US', 'FR', 'GB', 'CA', 'AU', 'BR', 'DE'];
/** Codes adultes UNIVOQUES (miroir age-rating.ts / CERT_LABELS). */
const CERT_LABELS: Record<string, number> = {
  G: 0, U: 0, TP: 0, ALL: 0, AL: 0, A: 0, L: 0, T: 0, TE: 0, AA: 0,
  TOUSPUBLICS: 0, TOUTPUBLICS: 0,
  PG: 13, M: 12, MA: 15, 'M/12': 12,
  'PG-13': 13, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7, 'TV-PG': 13, 'TV-14': 14,
  R: 17, 'TV-MA': 18, 'NC-17': 18, X: 18, XXX: 18,
  '12A': 12, '15A': 15, '16+': 16, '18+': 18,
};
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

interface ChartItem {
  id?: string;
  title?: string;
  original_title?: string;
  certifications?: string[] | null;
  genres?: string[] | null;
}

function titlesOf(it: ChartItem): string[] {
  return [it.title, it.original_title].map((t) => (t || '').toLowerCase());
}

async function auditKidsChart(request: import('@playwright/test').APIRequestContext, row: string) {
  const r = await request.get(`${PWA_URL}/api/v2/charts?name=${row}&kids=1&max_age=12`, { timeout: 30_000 });
  if (!r.ok()) throw new Error(`HTTP ${r.status()} sur ${row} kids (BFF prod)`);
  const j = (await r.json()) as { count?: number; items?: ChartItem[] };
  const items = j.items || [];
  // Rangée vide = barrière trop agressive ou prod dégradée : échec (contrat serveur).
  expect(items.length, `rangée ${row} kids=1&max_age=12 vide : barrière fail-closed trop agressive ou prod dégradée`).toBeGreaterThan(0);

  // 1. Death Note doit être ABSENT (le bug initial — échec, pas skip).
  const deathNote = items.filter((it) => titlesOf(it).some((t) => t.includes('death note')));
  expect(deathNote, `Death Note visible sur ${row} kids=12 : ${deathNote.map((d) => d.title || d.original_title).join(', ')}`).toHaveLength(0);

  // 2. CHANTIER 2 : le verdict est ROW-AWARE. « Les mieux notés » d'un
  //    profil 12 ans vient du pool Enfant certifié (kid_top_chart) : une
  //    carte de genre ENFANT (Animation/Famille) est jugée par la règle POOL
  //    (US G/PG/TV-Y/TV-G/TV-Y7/TV-PG uniquement, PG-13/TV-14/R/TV-MA et
  //    tout code adulte univoque rejetés, suffixe générique « 18+ » ignoré
  //    — My Little Pony porte « RU:0+ » ET « RU:18+ » sur la même fiche).
  //    Les autres genres exigent l'âge strict <= 12 (marché primaire).
  const overage = items.filter((it) => {
    const certs = it.certifications || [];
    if (!certs.length) return false;
    const age = ageFromCertifications(certs);
    if (age <= 12) return false;
    const genres = (it.genres || []).join('|');
    if (!/(animation|famille|family)/i.test(genres)) return true;
    const parsed = certs.map((c) => {
      const x = String(c).toUpperCase().trim();
      const i = x.indexOf(':');
      return { country: i >= 0 ? x.slice(0, i).trim() : '', rating: i >= 0 ? x.slice(i + 1).replace(/\s+/g, '') : x };
    });
    if (parsed.some((c) => ['TV-MA', 'NC-17', 'X', 'AO', 'R18', 'MA15+'].includes(c.rating))) return true;
    const us = parsed.filter((c) => c.country === 'US').map((c) => c.rating);
    if (!us.length) return false; // repli genres déjà appliqué côté serveur
    const pool = ['G', 'TV-Y', 'TV-G', 'TV-Y7', 'TV-Y7-FV', 'PG', 'TV-PG'];
    const tooOld = ['PG-13', 'TV-14', 'R', 'NC-17', 'X', 'AO', 'TV-MA', 'MA15+'];
    if (!us.some((r) => pool.includes(r))) return true;
    if (us.some((r) => tooOld.includes(r))) return true;
    return false;
  });
  expect(
    overage,
    `contenus >12 ans sur ${row} kids=12 : ${overage.map((o) => `${o.title} [${(o.certifications || []).join(',')}]`).join(' ; ')}`,
  ).toHaveLength(0);
}

test('CHANTIER 3 serveur : rangées générales kids (top_series, top_movies) sans Death Note ni fiche >12', async ({ request }) => {
  const prod = await prodStatus();
  test.skip(!prod.ok, `E2E réel impossible contre la prod : ${prod.justification}`);

  await auditKidsChart(request, 'top_series');
  await auditKidsChart(request, 'top_movies');
});
