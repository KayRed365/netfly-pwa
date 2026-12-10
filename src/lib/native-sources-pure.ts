/**
 * Fonctions pures de normalisation des réponses du pont natif.
 *
 * Ce fichier n'importe RIEN d'autre que des types : ni Supabase, ni le shell
 * Tauri, ni `window`. Les tests unitaires peuvent donc l'importer sous Node
 * sans déclencher l'initialisation du client Supabase (qui lit `localStorage`
 * au moment de l'import et fait planter tout le fichier de test).
 */

export interface NativeLink {
  host?: string;
  source?: string;
  name?: string;
  url?: string;
  type?: string;
  quality?: string | number;
  lang?: string;
}

export interface NormalizedSource {
  url: string;
  hoster: string;
  lang?: string;
  quality?: string;
  type: 'hls' | 'mp4';
  provider?: string;
  direct: true;
}

/**
 * Un flux est « direct » s'il est lisible sans lecteur tiers : HLS ou MP4.
 * Tout le reste (page embed Fsprotect, Vidzy, iframe hébergeur) est rejeté.
 */
export function isDirectStream(url: string, type?: string): boolean {
  const u = String(url || '').toLowerCase().split('?')[0];
  const t = String(type || '').toLowerCase();
  if (t === 'embed' || t === 'iframe') return false;
  return t === 'hls' || t === 'mp4' || u.endsWith('.m3u8') || u.endsWith('.mp4');
}

/** Réponse `loadLinks()` du pont -> sources directes uniquement. */
export function normalizeNativeLinks(result: unknown): NormalizedSource[] {
  const obj = (result || {}) as { links?: unknown[]; sources?: unknown[] };
  const raw = Array.isArray(result)
    ? result
    : Array.isArray(obj.links)
      ? obj.links
      : Array.isArray(obj.sources)
        ? obj.sources
        : [];

  return (raw as NativeLink[])
    .filter((x) => x && x.url && isDirectStream(String(x.url), x.type))
    .map((x) => {
      const url = String(x.url);
      const isHls = String(x.type || '').toLowerCase().includes('hls') || url.toLowerCase().split('?')[0].endsWith('.m3u8');
      return {
        url,
        hoster: String(x.host || x.source || x.name || 'Module'),
        lang: x.lang || undefined,
        quality: x.quality !== undefined && x.quality !== null && x.quality !== '' ? String(x.quality) : undefined,
        type: (isHls ? 'hls' : 'mp4') as 'hls' | 'mp4',
        provider: x.source || x.host || undefined,
        direct: true as const,
      };
    });
}
