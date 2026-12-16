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
  type: 'hls' | 'mp4' | 'embed';
  provider?: string;
  /** true = flux direct lisible ; false = lecteur externe (iframe hébergeur). */
  direct: boolean;
}

/**
 * Un flux est « direct » s'il est lisible sans lecteur tiers : HLS, MP4,
 * MKV/WebM/M4V (Phase 8.2 — mpv côté EXE et ExoPlayer côté APK lisent
 * H.264/H.265/AV1 et AC3/EAC3/DTS ; le navigateur web lit les variantes
 * compatibles via le lecteur distant). Tout le reste (page embed Fsprotect,
 * Vidzy, iframe hébergeur) est un lecteur externe.
 */
export function isDirectStream(url: string, type?: string): boolean {
  const u = String(url || '').toLowerCase().split('?')[0];
  const t = String(type || '').toLowerCase();
  if (t === 'embed' || t === 'iframe') return false;
  return (
    t === 'hls' ||
    t === 'mp4' ||
    u.endsWith('.m3u8') ||
    u.endsWith('.mp4') ||
    u.endsWith('.mkv') ||
    u.endsWith('.webm') ||
    u.endsWith('.m4v')
  );
}

/**
 * Réponse `loadLinks()` du pont -> TOUTES les sources conservées (BUG 1) :
 * les flux .m3u8/.mp4 passent en `direct: true`, les lecteurs hébergeurs en
 * `type: 'embed'`, `direct: false` (badge gris « Lecteur externe »). Aucune
 * source n'est supprimée — seul le tri les sépare.
 */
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
    .filter((x) => x && x.url)
    .map((x) => {
      const url = String(x.url);
      const direct = isDirectStream(url, x.type);
      const isHls = String(x.type || '').toLowerCase().includes('hls') || url.toLowerCase().split('?')[0].endsWith('.m3u8');
      return {
        url,
        hoster: String(x.host || x.source || x.name || 'Module'),
        lang: x.lang || undefined,
        quality: x.quality !== undefined && x.quality !== null && x.quality !== '' ? String(x.quality) : undefined,
        type: (direct ? (isHls ? 'hls' : 'mp4') : 'embed') as 'hls' | 'mp4' | 'embed',
        provider: x.source || x.host || undefined,
        direct,
      };
    });
}
