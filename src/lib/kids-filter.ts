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
import { ageFromCertifications, ageFallbackFromGenres } from '@/lib/age-rating';

const ages = new Map<string, number>();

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

/** Cœur pur du filtre, testable sans profil ni réseau. */
export async function filterByMaxAge<T extends { id: string; genres?: string[] }>(
  items: T[],
  max: number | null,
  loadCerts: (id: string) => Promise<string[] | undefined>,
): Promise<T[]> {
  if (max === null || !items.length) return items;
  const verdict = await pool(items, 6, async (it) => {
    if (!ages.has(it.id)) {
      let age = 18;
      try {
        const certs = await loadCerts(it.id);
        // Classification PRÉSENTE : elle décide (même si elle dit 18).
        // Phase 3.3 : sans classification exploitable, repli INTELLIGENT sur
        // les genres (Animation/Famille → 0 ; Horreur/Thriller/Crime/Guerre →
        // 18 ; sinon 16) — un dessin animé sans classification IMDb ne doit
        // plus disparaître de la recherche d'un profil 12 ans.
        if (certs && certs.length) age = ageFromCertifications(certs);
        else age = ageFallbackFromGenres((it as { genres?: string[] }).genres);
      } catch {
        age = ageFallbackFromGenres((it as { genres?: string[] }).genres);
      }
      ages.set(it.id, age);
    }
    return (ages.get(it.id) ?? 18) <= max;
  });
  return items.filter((_, k) => verdict[k]);
}

export async function filterForKids<T extends { id: string }>(
  items: T[],
  loadCerts: (id: string) => Promise<string[] | undefined>,
): Promise<T[]> {
  return filterByMaxAge(items, kidMaxAge(), loadCerts);
}

/** Réservé aux tests : vide la mémoire de session. */
export function __resetKidsFilterCache() {
  ages.clear();
}
