/**
 * Petits appels v2 complementaires, separes de catalog.ts pour ne pas le
 * reecrire. Le serveur traduit automatiquement en francais (lang=fr par
 * defaut) les titres et resumes restes en anglais.
 */
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const API_KEY = import.meta.env.VITE_API_KEY || '';

export function userLang(): string {
  const saved = localStorage.getItem('nf_lang');
  if (saved) return saved;
  const nav = (navigator.language || 'fr').slice(0, 2).toLowerCase();
  return ['fr', 'en', 'es', 'de', 'it'].includes(nav) ? nav : 'fr';
}

async function v2<T>(path: string): Promise<T> {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${API_BASE_URL}/v2${path}${sep}lang=${userLang()}`, {
    headers: { 'X-API-Key': API_KEY },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Mots-cles chauds du moment pour la page Recherche. */
export async function getSuggestions(): Promise<string[]> {
  const data = await v2<{ items?: string[] }>('/suggestions');
  return data.items || [];
}
