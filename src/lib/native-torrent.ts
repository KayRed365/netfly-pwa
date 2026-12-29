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

/* ------------------------------------------------------------------ */
/* Lot 1.1 — flux PLAY (préparation stricte) vs DOWNLOAD (permanents)   */
/*                                                                      */
/* L1.2/L1.3/L1.4 : `torrent_prepare` (moteur Rust) renvoie une réponse  */
/* STRUCTURÉE — jamais un fichier choisi arbitrairement :                */
/*   · ready     : flux prêt (fichier unique correspondant),             */
/*   · ambiguous : plusieurs candidats → sélection utilisateur OBLIG.    */
/*   · not_found : aucun fichier au titre compatible → candidats vidéo   */
/*                 proposés pour sélection manuelle (jamais de fallback).*/
/*   · conflict  : PLAY/DOWNLOAD en collision → refus explicite.         */
/* Une session PLAY : cycle de vie indépendant (heartbeat + stop),       */
/* cache PlayCache — elle ne crée JAMAIS d'entrée dans Téléchargements.  */
/* ------------------------------------------------------------------ */

export interface TorrentCandidate {
  index: number;
  name: string;
  size_bytes: number;
}

export type TorrentPrepareOutcome =
  | {
      status: 'ready';
      play_id: string;
      torrent_id: string;
      stream_url: string;
      file_index: number;
      file_name: string;
      torrent_name?: string | null;
      already_active?: boolean;
    }
  | { status: 'ambiguous'; candidates: TorrentCandidate[]; message: string }
  | { status: 'not_found'; candidates: TorrentCandidate[]; message: string }
  | { status: 'conflict'; owner: string; message: string }
  /** Erreur moteur (source invalide, timeout métadonnées, trop de sessions…) —
   *  jamais masquée : le message porte le code PLAY_ERROR_* du moteur. */
  | { status: 'error'; message: string };

export interface PrepareOptions {
  title: string;
  season?: number;
  episode?: number;
  /** L1.2 : sélection manuelle (index validé strictement côté moteur). */
  fileIndex?: number;
}

/** Prépare une lecture PLAY via `torrent_prepare` (shell natif uniquement). */
export async function prepareTorrentPlay(
  source: string,
  opts: PrepareOptions,
): Promise<TorrentPrepareOutcome | null> {
  const target = String(source || '').trim();
  if (!isTorrentUrl(target)) return null;
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    const res = await t.core.invoke<TorrentPrepareOutcome>('torrent_prepare', {
      source: target,
      title: opts.title || 'Torrent',
      season: opts.season ?? null,
      episode: opts.episode ?? null,
      fileIndex: opts.fileIndex ?? null,
    });
    if (!res || typeof res.status !== 'string') return null;
    console.log(
      `[torrent] prepare « ${opts.title || 'torrent'} » → ${res.status}${
        res.status === 'ready' ? ` (file ${res.file_index}, play ${res.play_id.slice(0, 24)}…)` : ''
      }`,
    );
    return res;
  } catch (error) {
    // L1.4 : jamais masquer une erreur moteur — code PLAY_ERROR_* conservé.
    const message = error instanceof Error ? error.message : String(error);
    console.warn('[torrent] prepare en échec', message);
    return { status: 'error', message };
  }
}

/** L1.7 : signe de vie de la session PLAY (toutes les 10 s côté lecteur). */
export async function torrentPlayHeartbeat(playId: string): Promise<boolean> {
  const t = tauri();
  if (!t?.core?.invoke) return false;
  try {
    return await t.core.invoke<boolean>('torrent_play_heartbeat', { playId });
  } catch (e) {
    console.warn('[torrent] heartbeat refusé (session arrêtée ?)', e);
    return false;
  }
}

/** L1.7 : arrête UNIQUEMENT la session PLAY de ce lecteur (play_id inconnu
 *  → no-op côté moteur : une ancienne instance ne peut pas tuer une session
 *  nouvelle). Les téléchargements permanents ne sont jamais touchés. */
export async function torrentPlayStop(playId: string): Promise<boolean> {
  const t = tauri();
  if (!t?.core?.invoke) return false;
  try {
    return await t.core.invoke<boolean>('torrent_play_stop', { playId });
  } catch (e) {
    console.warn('[torrent] stop impossible', e);
    return false;
  }
}
