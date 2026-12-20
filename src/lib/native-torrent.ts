/**
 * CHANTIER 15 — Sources torrent/magnet dans le lecteur Netfly.
 *
 * UN SEUL moteur : `librqbit` (Rust pur) — EXE Windows ET APK Android
 * (aucune JVM requise ; la mention d'un moteur Java dans la doc d'origine était
 * obsolète : ce projet n'existe pas dans le shell, mission Phase 2 P2-11).
 * Streaming progressif : les pièces sont servies au lecteur via le serveur
 * HTTP Range loopback de librqbit (206), jamais un téléchargement complet
 * avant lecture. Le téléchargement (Feature B) écrit dans
 * AppData/Netfly/Downloads — invisible de la galerie système. Le pont web (PWA navigateur) ne fait pas tourner de
 * moteur torrent : `resolveTorrentStream` y renvoie `null` et le PlayerBridge
 * saute à la source suivante — le badge violet « Torrent » reste affiché.
 *
 * Contrat PlayerBridge (import { resolveTorrentStream, isTorrentUrl }) :
 *  - `isTorrentUrl(url)` : vrai pour `magnet:?xt=…`, un `.torrent` direct,
 *    ou une URL `netfly-torrent://` produite par le catalogue.
 *  - `resolveTorrentStream(url, title)` : résout en flux `http://127.0.0.1:<port>/…`
 *    servable par <video>/hls.js via le moteur natif, ou `null` si le pont
 *    natif est absent (PWA) ou refuse (moteur occupé, lien mort).
 */

import { isNativeShell } from '@/lib/native-shell';
import { isAndroidShell } from '@/lib/native-player-launch';

type TauriWindow = Window & {
  __TAURI__?: {
    core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
  };
  __TAURI_INTERNALS__?: unknown;
};

function tauri(): TauriWindow['__TAURI__'] | null {
  if (typeof window === 'undefined') return null;
  const t = (window as TauriWindow).__TAURI__;
  return t?.core?.invoke ? t : null;
}

const MAGNET_RE = /^magnet:\?xt=urn:(btih|sha1|sha256):/i;
const TORRENT_FILE_RE = /\.torrent(\?|#|$)/i;
const CUSTOM_SCHEME_RE = /^netfly-torrent:\/\//i;

/** Vrai si l'URL est un magnet, un fichier .torrent ou un flux torrent Netfly. */
export function isTorrentUrl(url: string): boolean {
  const u = String(url || '').trim();
  if (!u) return false;
  return MAGNET_RE.test(u) || TORRENT_FILE_RE.test(u) || CUSTOM_SCHEME_RE.test(u);
}

export interface TorrentStream {
  /** URL de stream (ex. http://127.0.0.1:57321/stream/0) servable au lecteur. */
  streamUrl: string;
  /** Nom lisible du torrent (métadonnées du moteur), si connu. */
  name?: string;
  /** Infos de progression : octets téléchargés, peers, etc. (best effort). */
  infoHash?: string;
}

/**
 * Résout un torrent/magnet en flux streamable via le moteur natif
 * (moteur Rust librqbit, EXE et APK). Rejette `null` hors shell natif —
 * la PWA navigateur n'héberge pas de moteur torrent.
 */
export async function resolveTorrentStream(url: string, title?: string): Promise<TorrentStream | null> {
  const target = String(url || '').trim();
  if (!isTorrentUrl(target)) return null;
  // Le pont torrent n'existe que dans les apps natives (Tauri EXE / APK).
  if (!isNativeShell()) return null;
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    // Contrat réel du shell (src-tauri/src/torrent.rs) :
    //   torrent_add(source) -> { stream_url, id, name, output_dir, already_managed }
    // `stream_url` est déjà le flux Range 206 loopback du fichier 0.
    // L'ancien appel `plugin:netflytorrent|resolve` ne correspond à AUCUNE
    // commande enregistrée : le moteur ne recevait jamais la source.
    const res = await t.core.invoke<{ stream_url?: string; streamUrl?: string; id?: string; name?: string } | null>('torrent_add', {
      source: target,
    });
    if (!res || !(res.stream_url || res.streamUrl)) return null;
    const streamUrl = String(res.stream_url || res.streamUrl);
    console.log(
      `[torrent] moteur natif prêt pour « ${title || 'torrent'} » → ${streamUrl.slice(0, 48)}…`
    );
    return {
      streamUrl,
      name: res.name ? String(res.name) : undefined,
      infoHash: res.id ? String(res.id) : undefined,
    };
  } catch (error) {
    console.warn('[torrent] le moteur natif n\'a pas pu résoudre la source', error);
    return null;
  }
}
