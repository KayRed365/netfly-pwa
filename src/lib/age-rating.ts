/**
 * Classification d'âge, logique pure (aucun import Supabase ni DOM), pour
 * pouvoir être testée unitairement et partagée par profiles.ts et kids-filter.ts.
 */

/** Mapping large des classifications IMDb (pays:valeur) vers un âge.
 *
 * CHANTIER 5 : PG et TV-PG passent de 10 à 13. La classification PG
 * (« accompagnement parental recommandé ») laissait passer des films comme
 * Pride and Prejudice devant un profil Enfant de 12 ans. Avec PG = 13, un
 * profil de 12 ans ne voit plus que du tout public (G/U/TP), et PG-13
 * (déjà 13) reste bloqué. Un profil de 13 ans ou plus retrouve les PG. */
const CERT_LABELS: Record<string, number> = {
  G: 0, U: 0, TP: 0, ALL: 0, AL: 0, A: 0, L: 0, T: 0, TE: 0, AA: 0,
  'TOUSPUBLICS': 0, 'TOUTPUBLICS': 0,
  PG: 13, M: 12, MA: 15, 'M/12': 12,
  'PG-13': 13, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7, 'TV-PG': 13, 'TV-14': 14,
  R: 17, 'TV-MA': 18, 'NC-17': 18,
  // CHANTIER 2 : X / XXX SORTENT du tableau — parité kids_gate.py qui
  // n'a pas de code X (GB:X = classification de 1970-82, sans chiffres
  // elle est ignorée ; le pays d'une classification moderne décide).
  '12A': 12, '15A': 15, '16+': 16, '18+': 18,
};

/** Âge d'une classification. Inconnu = 18 (on ne montre pas à un enfant). */
export function ageOf(rating?: string | number | null): number {
  if (rating === null || rating === undefined || rating === '') return 18;
  if (typeof rating === 'number') return rating;
  const r = String(rating).toUpperCase().trim();
  const val = r.includes(':') ? r.split(':').pop() || r : r;
  const clean = val.replace(/\s+/g, '');
  if (clean in CERT_LABELS) return CERT_LABELS[clean];
  const n = parseInt(clean.replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) ? n : 18;
}

/** Marché primaire : US d'abord, puis FR, puis les autres grands marchés. */
const MARKET_ORDER = ['US', 'FR', 'GB', 'CA', 'AU', 'BR', 'DE'];
/** Codes réservés aux adultes dans n'importe quel système — seuls à relever
 *  globalement l'âge (BUG 3 : un chiffre étranger >= 16 ne décide plus).
 *  CHANTIER 2 (QA 2026-12-17) : « 18+ » SORT du set — suffixe générique porté
 *  par des codes exotiques (RU:18+ sur My Little Pony qui porte AUSSI RU:0+,
 *  TR:18+ sur Lightyear US:PG). Miroir exact du serveur kids_gate.py. */
const ADULT_CODES = new Set(['TV-MA', 'NC-17', 'X', 'XXX', 'AO', 'R18', 'MA15+']);

function parseCert(raw: string): { country: string; rating: string } | null {
  const s = String(raw).toUpperCase().trim();
  if (!s) return null;
  const i = s.indexOf(':');
  const country = i >= 0 ? s.slice(0, i).trim() : '';
  const rating = (i >= 0 ? s.slice(i + 1) : s).replace(/\s+/g, '');
  if (!rating) return null;
  return { country, rating };
}

function ratingAge(rating: string): number | null {
  if (rating in CERT_LABELS) return CERT_LABELS[rating];
  const digits = rating.replace(/[^0-9]/g, '');
  if (!digits) return null;
  const n = parseInt(digits, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Certifications IMDb : ["FR:Tous publics","US:PG-13","DE:12"].
 *
 * QA 2026-12 (Phase 3.2 — « Gravity Falls n'est pas disponible pour 12 ans ») :
 * l'ancien mode strict retenait l'âge le PLUS ÉLEVÉ parmi TOUTES les
 * classifications reconnues, tous pays confondus. Un code exotique (BR:12,
 * CA:PG, SG:NC16…) hissait une série TV-Y7 (7 ans) au-dessus de 12 et la
 * bloquait pour un profil Enfant — exactement le bug rapporté.
 *
 * Désormais, même règle que le serveur (modules/kids_gate.py) :
 *  1. Marché primaire PAR ORDRE : US décide ; si les US ne classent pas le
 *     titre, FR, puis GB/CA/AU/BR/DE. Un seul marché de référence.
 *  2. Preuve adulte GLOBALE : uniquement les codes Adultes UNIVOQUES
 *     (TV-MA, NC-17, X, XXX, AO, R18, MA15+, 18+). BUG 3 (QA réelle du
 *     2026-12-15) : l'ancienne règle « tout chiffre >= 16 relève » faisait
 *     décider des codes étrangers de sur-classification (MY:18PL sur Le
 *     Grinch US:PG, SG:M18…) — exactement le « max multi-pays » que la
 *     mission interdit. Le marché primaire US->FR décide.
 *  3. Aucune classification reconnue = 18 (fail-closed conservé).
 */
export function ageFromCertifications(certs?: string[] | null): number {
  if (!certs?.length) return 18;
  const byCountry = new Map<string, number>();
  let adultProof = 0;
  for (const c of certs) {
    const cert = parseCert(String(c));
    if (!cert) continue;
    let age = ratingAge(cert.rating);
    // « R » isolé hors US/GB : système étranger sans rapport — ignoré.
    if (cert.rating === 'R' && cert.country !== 'US' && cert.country !== 'GB') age = null;
    if (age === null || age < 0 || age > 21) continue;
    // Preuve adulte : code adulte UNIVOQUE uniquement (jamais un chiffre
    // étranger >= 16 — voir BUG 3, marché primaire US->FR).
    if (ADULT_CODES.has(cert.rating)) {
      adultProof = Math.max(adultProof, age);
    }
    const known = byCountry.get(cert.country);
    if (known === undefined || age > known) byCountry.set(cert.country, age);
  }
  for (const country of MARKET_ORDER) {
    const base = byCountry.get(country);
    if (base !== undefined) return Math.max(base, adultProof);
  }
  let max = 0;
  for (const a of byCountry.values()) max = Math.max(max, a);
  return max > 0 ? Math.max(max, adultProof) : 18;
}

/** Un titre est-il visible pour un profil Enfant d'âge maximal `maxAge` ? */
export function allowedForKid(certs: string[] | null | undefined, maxAge: number): boolean {
  return ageFromCertifications(certs) <= maxAge;
}

/* ── Phase 3.3 (QA 2026-12) : repli par genres quand AUCUNE classification ── */

/** Genres Jeunesse (FR/EN) : le titre est traité comme ≤ 12 ans. */
const KID_GENRES = /(animation|famille|family|jeunesse|kids?|enfants|dessin|court[- ]métrage|puppet|marionnette)/i;
/** Genres adultes (FR/EN) : le titre est traité comme 18+. */
const ADULT_GENRES = /(horreur|horror|épouvante|epouvante|thriller|crime|policier|guerre|war|érotique|erotique|erotic|pornographi)/i;

/**
 * Repli INTELLIGENT quand un titre n'a AUCUNE classification exploitable
 * (Phase 3.3 — la recherche ne devait plus renvoyer « Aucun résultat » sur
 * les profils 12/14/16 faute de classification IMDb précise) :
 *  - genre Horreur / Thriller / Crime / Guerre / Érotique → 18 (bloqué) ;
 *  - genre Animation / Famille / Jeunesse → 0 (visible dès 12 ans) ;
 *  - sinon → 16 (visible dès 16 ans, bloqué en 12/14).
 * Aucune liste de genres → 18 (fail-closed conservé en dernier recours).
 * Même règle que la barrière de la passerelle (server.mjs) et que le repli du
 * filtre client (kids-filter.ts) : une seule logique, testée ici.
 *
 * CHANTIER 2 (QA 2026-12-17 — « Death Note dans Les mieux notés ») : l'ordre
 * EST INVERSÉ. Death Note porte Animation + Thriller : l'ancien ordre
 * (enfance d'abord) le rendait 0 — visible à 12 ans. Le genre adulte doit
 * GAGNER : un anime policier sombre n'est pas un contenu Enfant parce qu'il
 * est animé. Aucun titre à genre adulte ne repasse par le repli enfance.
 */
export function ageFallbackFromGenres(genres?: string[] | null): number {
  const g = (genres || []).join('|');
  if (!g) return 18;
  if (ADULT_GENRES.test(g)) return 18;
  if (KID_GENRES.test(g)) return 0;
  return 16;
}
