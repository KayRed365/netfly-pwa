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
  PG: 13, M: 12, MA: 15, 'M/12': 12,
  'PG-13': 13, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7, 'TV-PG': 13, 'TV-14': 14,
  R: 17, 'TV-MA': 18, 'NC-17': 18, X: 18, XXX: 18,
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

/**
 * Certifications IMDb : ["FR:Tous publics","US:PG-13","DE:12"].
 *
 * Mode STRICT : on retient l'âge le PLUS ÉLEVÉ parmi les classifications
 * reconnues. Avant, on gardait le plus bas : un seul pays permissif suffisait
 * à faire passer un film violent dans un profil Enfant. Aucune classification
 * reconnue = 18.
 */
export function ageFromCertifications(certs?: string[] | null): number {
  if (!certs?.length) return 18;
  const ages = certs
    .filter((c) => typeof c === 'string' && c.trim() !== '')
    .map((c) => {
      const raw = String(c).toUpperCase().split(':').pop() || '';
      const clean = raw.replace(/\s+/g, '');
      const known = clean in CERT_LABELS;
      const numeric = /\d/.test(clean);
      return known || numeric ? ageOf(c) : NaN;
    })
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 21);
  return ages.length ? Math.max(...ages) : 18;
}

/** Un titre est-il visible pour un profil Enfant d'âge maximal `maxAge` ? */
export function allowedForKid(certs: string[] | null | undefined, maxAge: number): boolean {
  return ageFromCertifications(certs) <= maxAge;
}
