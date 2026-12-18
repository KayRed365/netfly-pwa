/**
 * Filtrage par âge des listes (accueil, Explorer, recherche) en profil Enfant.
 *
 * Les cartes du catalogue n'ont pas de classification : on lit donc la fiche
 * complète (déjà mise en cache 1 h par catalog.ts) pour obtenir `certifications`.
 * Concurrence limitée à 6 requêtes, mémoire de session par jeton.
 * Âge inconnu = 18 : un titre sans classification n'est pas montré à un enfant.
 * Mode strict : l'âge retenu est le plus élevé des pays (voir age-rating.ts).
 */
import { readActive } from '@/lib/profiles';
import { ageFallbackFromGenres, ageFromCertifications, kidTitleAge } from '@/lib/age-rating';

const ages = new Map<string, number>();

/** Clé de cache : le verdict dépend de la BRANCHE du profil (verdict enfant
 *  <= 12 ans vs barrière stricte 13-16) — un changement de profil dans la même
 *  session ne doit pas réutiliser le verdict de l'autre branche. */
function ageKey(id: string, max: number | null): string {
  return `${id}|${max !== null && max <= 12 ? 'k' : 's'}`;
}

/**
 * QA 2026-12 : la limite d'âge s'applique à TOUS les profils restreints
 * (max_age < 18), pas seulement au mode Enfant. Un profil « 16 ans et moins »
 * obtient 16 — et la recherche, « Les plus chauds » et l'Explorateur sont
 * filtrés exactement comme pour un profil Enfant. Un profil sans restriction
 * (18) renvoie null : aucun filtrage.
 */
export function kidMaxAge(): number | null {
  const p = readActive();
  return p && p.max_age < 18 ? p.max_age : null;
}

/** Vrai quand le profil actif est restreint (max_age < 18), quel que soit le mode. */
export function isAgeRestricted(): boolean {
  return kidMaxAge() !== null;
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const run = async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
  return out;
}

/** Cœur pur du filtre, testable sans profil ni réseau.
 *
 * Mission P1 (QA 2026-12-18) : pour un profil <= 12 ans le verdict d'une carte
 * est le VERDICT ENFANT (kidTitleAge — miroir serveur) : Toy Story 5
 * (US:PG + Animation) apparaît dans les listes ET s'ouvre sur la fiche (parité
 * liste/fiche — avant, l'accueil la montrait et la fiche la masquait). Les
 * profils 13-16 gardent la barrière stricte du marché primaire (CHANTIER 5 :
 * PG = 13), exactement comme le serveur (kids_gate.title_allowed).
 */
export async function filterByMaxAge<T extends { id: string; genres?: string[] }>(
  items: T[],
  max: number | null,
  loadCerts: (id: string) => Promise<string[] | undefined>,
): Promise<T[]> {
  if (max === null || !items.length) return items;
  const verdict = await pool(items, 6, async (it) => {
    const key = ageKey(it.id, max);
    if (!ages.has(key)) {
      let age = 18;
      try {
        const certs = await loadCerts(it.id);
        if (certs && certs.length) {
          age = max <= 12
            ? kidTitleAge(certs, (it as { genres?: string[] }).genres)
            : ageFromCertifications(certs);
        }
        else age = ageFallbackFromGenres((it as { genres?: string[] }).genres);
      } catch {
        age = ageFallbackFromGenres((it as { genres?: string[] }).genres);
      }
      ages.set(key, age);
    }
    return (ages.get(key) ?? 18) <= max;
  });
  return items.filter((_, k) => verdict[k]);
}

export async function filterForKids<T extends { id: string }>(
  items: T[],
  loadCerts: (id: string) => Promise<string[] | undefined>,
): Promise<T[]> {
  return filterByMaxAge(items, kidMaxAge(), loadCerts);
}

/**
 * CHANTIER 3 (recadrage 17/12 — « Death Note dans Les mieux notés d'un profil
 * 12 ans ») : COUCHE OBLIGATOIRE fail-closed côté client, sans aucun appel
 * réseau. La preuve HTTP du 17/12 : `/v2/charts?name=top_series&kids=1
 * &max_age=12` renvoyait `kids: true` (echo serveur) ET « Death Note » —
 * le fail-open genre-Animation de l'API admettait le titre quand la lecture
 * de sa fiche échouait, et le client croyait l'echo sur parole.
 *
 * Cette couche ne CROIT PLUS l'echo `kids: true` : chaque carte est jugée sur
 * ses données propres, disponibles sans réseau :
 *  - certifications portées par la carte -> verdict du marché primaire
 *    (ageFromCertifications, miroir du serveur) ;
 *  - sinon repli genres (ageFallbackFromGenres : Animation/Famille -> 0,
 *    Horreur/Thriller/Crime/Guerre -> 18, sinon 16 — miroir du repli BFF).
 * Une carte sans aucune donnée exploitable (pas de certifications, pas de
 * genres) est retirée (fail-closed). Le contrôle strict par certifications
 * reste sur la fiche (title-parental-guard) avant toute lecture.
 */
export function cardsAllowedForKid<T extends { certifications?: string[]; genres?: string[] }>(
  items: T[],
  max: number | null,
): T[] {
  if (max === null) return items;
  return items.filter((c) => {
    if (c.certifications && c.certifications.length) {
      // Mission P1 : verdict enfant (clémence PG + Animation/Family) pour les
      // profils <= 12 ; barrière stricte du marché primaire au-dessus.
      const age = max <= 12
        ? kidTitleAge(c.certifications, c.genres)
        : ageFromCertifications(c.certifications);
      return age <= max;
    }
    return ageFallbackFromGenres(c.genres) <= max;
  });
}

/**
 * CHANTIER 2 — verdict POOL (miroir de kids_gate.kid_pool_verdict côté API)
 * pour les ROWS CURATÉES Enfant : rangées kids_* et sections officielles
 * (Disney / Pixar / Cartoons). La liste/le pool est lui-même la barrière
 * primaire ; la directive « certificates=US:G,US:PG » (équivalents TV inclus)
 * s'applique, le plus strict gagne :
 *  - un code adulte UNIVOQUE (TV-MA, NC-17, X, AO, R18, MA15+) rejette —
 *    les suffixes génériques « 18+ » (RU:18+, TR:18+) sont du BRUIT IMDb :
 *    My Little Pony porte « RU:0+ » ET « RU:18+ », Lightyear « TR:18+ » avec
 *    un US:PG — ils ne comptent PAS (parité serveur CHANTIER 2) ;
 *  - un code US au-dessus du plafond (PG-13, TV-14, R...) rejette même si un
 *    code « kid » coexiste (Black Clover : TV-14 + TV-PG) ;
 *  - au moins un code US du pool requis (G, TV-Y, TV-G, TV-Y7, TV-Y7-FV,
 *    PG, TV-PG) — sans US, repli genres : adulte -> rejet, enfant -> OK,
 *    sinon fail-closed ;
 *  - profil < 7 ans : G/TV-Y/TV-G uniquement.
 * PAS de verdict strict max_age (les PG=13 restent le cœur des franchises :
 * Cars, Ratatouille, Coco...) — c'est la règle du POOL, pas celle des
 * classements généraux.
 */
const POOL_US_CERTS = new Set(['G', 'TV-Y', 'TV-G', 'TV-Y7', 'TV-Y7-FV', 'PG', 'TV-PG']);
const POOL_US_TOO_OLD = new Set(['PG-13', 'TV-14', 'R', 'NC-17', 'X', 'AO', 'TV-MA', 'MA15+', '18+']);
const POOL_US_ALL_AGES = new Set(['G', 'TV-Y', 'TV-G']);
const POOL_ADULT_CODES = new Set(['TV-MA', 'NC-17', 'X', 'XXX', 'AO', 'R18', 'MA15+']);

function parseCert(raw: string): { country: string; rating: string } | null {
  const s = String(raw).toUpperCase().trim();
  const i = s.indexOf(':');
  const country = i >= 0 ? s.slice(0, i).trim() : '';
  const rating = (i >= 0 ? s.slice(i + 1) : s).replace(/\s+/g, '');
  if (!country || !rating) return null;
  return { country, rating };
}

export function cardAllowedForKidPool(card: { certifications?: string[]; genres?: string[] }, maxAge: number | null): boolean {
  const certs = (card.certifications || [])
    .map(parseCert)
    .filter((c): c is { country: string; rating: string } => c !== null);
  for (const c of certs) {
    if (POOL_ADULT_CODES.has(c.rating)) return false;
  }
  const us = certs.filter((c) => c.country === 'US').map((c) => c.rating);
  if (!us.length) {
    // Pas de classification US exploitable : repli genres fail-closed.
    return ageFallbackFromGenres(card.genres) <= (maxAge ?? 12);
  }
  if (!us.some((r) => POOL_US_CERTS.has(r))) return false;
  if (us.some((r) => POOL_US_TOO_OLD.has(r))) return false;
  if (maxAge !== null && maxAge < 7) {
    return us.some((r) => POOL_US_ALL_AGES.has(r));
  }
  return true;
}

export function cardsAllowedForKidPool<T extends { certifications?: string[]; genres?: string[] }>(
  items: T[],
  max: number | null,
): T[] {
  if (max === null) return items;
  return items.filter((c) => cardAllowedForKidPool(c, max));
}

/** Réservé aux tests : vide la mémoire de session. */
export function __resetKidsFilterCache() {
  ages.clear();
}
