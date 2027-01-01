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
import { logDiag } from '@/lib/telemetry';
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

export interface TorrentPlayReady {
  status: 'ready';
  playId: string;
  torrentId: string;
  streamUrl: string;
  fileIndex: number;
  fileName: string;
  torrentName?: string;
  alreadyActive: boolean;
}
export interface TorrentPlaySelection {
  status: 'ambiguous' | 'not_found';
  candidates: Array<{ index: number; name: string; size_bytes: number }>;
  message: string;
}
export interface TorrentPlayConflict {
  status: 'conflict';
  owner: string;
  message: string;
}
export type TorrentPlayOutcome = TorrentPlayReady | TorrentPlaySelection | TorrentPlayConflict;

export async function prepareTorrentPlay(
  url: string,
  title: string,
  season?: number,
  episode?: number,
  fileIndex?: number,
): Promise<TorrentPlayOutcome | null> {
  const target = String(url || '').trim();
  if (!isTorrentUrl(target) || !isNativeShell()) return null;
  const t = tauri();
  if (!t?.core?.invoke) return null;
  const raw = await t.core.invoke<Record<string, unknown>>('torrent_prepare', {
    source: target, title, season: season ?? null, episode: episode ?? null,
    file_index: fileIndex ?? null,
  });
  if (!raw || typeof raw.status !== 'string') throw new Error('Réponse de préparation torrent invalide');
  if (raw.status === 'ready') {
    if (typeof raw.stream_url !== 'string' || typeof raw.play_id !== 'string') {
      throw new Error('Session torrent prête sans URL ou identifiant de lecture');
    }
    return {
      status: 'ready', playId: raw.play_id, torrentId: String(raw.torrent_id || ''),
      streamUrl: raw.stream_url, fileIndex: Number(raw.file_index ?? 0),
      fileName: String(raw.file_name || title), torrentName: raw.torrent_name ? String(raw.torrent_name) : undefined,
      alreadyActive: Boolean(raw.already_active),
    };
  }
  if (raw.status === 'ambiguous' || raw.status === 'not_found') {
    return { status: raw.status, candidates: Array.isArray(raw.candidates) ? raw.candidates as TorrentPlaySelection['candidates'] : [], message: String(raw.message || 'Sélection du fichier nécessaire') };
  }
  if (raw.status === 'conflict') return { status: 'conflict', owner: String(raw.owner || 'unknown'), message: String(raw.message || 'Torrent déjà utilisé') };
  throw new Error(`État de préparation torrent inconnu : ${raw.status}`);
}

export async function heartbeatTorrentPlay(playId: string): Promise<void> {
  const t = tauri();
  if (!t?.core?.invoke) return;
  await t.core.invoke('torrent_play_heartbeat', { play_id: playId });
}

export async function stopTorrentPlay(playId: string): Promise<void> {
  const t = tauri();
  if (!t?.core?.invoke) return;
  await t.core.invoke('torrent_play_stop', { play_id: playId });
}

/** Ajoute un torrent au registre permanent de téléchargements.
 * À réserver au bouton Télécharger : la lecture utilise torrent_prepare. */
export async function resolveTorrentStream(url: string, title?: string): Promise<TorrentStream | null> {
  const target = String(url || '').trim();
  if (!isTorrentUrl(target) || !isNativeShell()) return null;
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    const res = await t.core.invoke<{ stream_url?: string; streamUrl?: string; id?: string; name?: string } | null>('torrent_add', { source: target });
    if (!res || !(res.stream_url || res.streamUrl)) return null;
    const streamUrl = String(res.stream_url || res.streamUrl);
    console.log(`[torrent] ajout téléchargement « ${title || 'torrent'} » → ${streamUrl.slice(0, 48)}…`);
    return { streamUrl, name: res.name ? String(res.name) : undefined, infoHash: res.id ? String(res.id) : undefined };
  } catch (error) {
    const reason = String(error instanceof Error ? error.message : error).slice(0, 240);
    logDiag('torrent', 'torrent_add error reason', {
      reason,
      magnet: target.slice(0, 120),
      title: title || 'torrent',
    });
    console.warn('[torrent] ajout au registre de téléchargement impossible', { reason });
    return null;
  }
}
