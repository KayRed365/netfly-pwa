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
import { ageFromCertifications } from '@/lib/age-rating';

const ages = new Map<string, number>();

export function kidMaxAge(): number | null {
  const p = readActive();
  return p && p.is_kid ? p.max_age : null;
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
export async function filterByMaxAge<T extends { id: string }>(
  items: T[],
  max: number | null,
  loadCerts: (id: string) => Promise<string[] | undefined>,
): Promise<T[]> {
  if (max === null || !items.length) return items;
  const verdict = await pool(items, 6, async (it) => {
    if (!ages.has(it.id)) {
      try {
        ages.set(it.id, ageFromCertifications(await loadCerts(it.id)));
      } catch {
        ages.set(it.id, 18);
      }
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
