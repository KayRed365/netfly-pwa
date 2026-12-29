/**
 * Feature B (mission Phase 2) — téléchargements APP-ONLY.
 *
 * Le stockage vit dans le shell natif : <AppData>/Netfly/Downloads (Windows) /
 * <filesDir>/Downloads (Android) — invisible de la galerie système, aucun
 * export, aucun partage. La suppression efface le fichier du disque.
 * Dans un navigateur (PWA) il n'existe PAS : les fonctions renvoient `null`
 * et l'UI affiche « application native requise ».
 */

export interface DownloadEntry {
  name: string;
  size_bytes: number;
  path: string;
  added_ms: number;
  /** P5.10 B-2 : entrée TORRENT issue du registre my-torrents.json du shell
   *  (moteur librqbit) — path vaut « torrent:<id> », aucun fichier disque. */
  is_torrent?: boolean;
  status?: string;
  magnet?: string;
}

/** P56 (P1-3) — progression RÉELLE d'un téléchargement HTTP (download_start). */
export interface DownloadStatus {
  name: string;
  downloadedBytes: number;
  /** Taille totale annoncée par le serveur (0 = inconnue). */
  totalBytes: number;
  done: boolean;
  /** P5.12 : true = en pause (fichier partiel conservé, download_resume reprend). */
  paused?: boolean;
  error?: string | null;
}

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

/** Liste les téléchargements app-only, ou `null` hors shell natif.
 *  P5.10 B-2 : un refus invoke (vieil APK sans les permissions, moteur
 *  indisponible) renvoie désormais `null` — l'UI affiche le bandeau
 *  « application native requise » au lieu d'un mensonge « Aucun téléchargement ». */
export async function downloadsList(): Promise<DownloadEntry[] | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    const list = await t.core.invoke<DownloadEntry[]>('downloads_list');
    return Array.isArray(list) ? list : [];
  } catch (e) {
    console.warn('[downloads] listing impossible (invoke refusé — APK sans la permission downloads_list ?)', e);
    return null;
  }
}

/** Suppression définitive du fichier. `null` hors shell natif. */
export async function downloadsDelete(name: string): Promise<boolean | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    return await t.core.invoke<boolean>('downloads_delete', { name });
  } catch (e) {
    console.warn('[downloads] suppression impossible', e);
    return false;
  }
}

/** Lot 1.1 L1.5 — suppression avec ERREUR EXPLOITABLE : le moteur conserve
 *  l'entrée si l'arrêt du torrent a échoué (session toujours active visible)
 *  et renvoie un message précis. `null` hors shell natif. */
export interface DeleteResult {
  ok: boolean;
  /** Message du moteur (DOWNLOAD_DELETE_STOP_FAILED, PLAY_OWNED…) si échec. */
  error?: string;
}
export async function downloadsDeleteDetailed(name: string): Promise<DeleteResult | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    const ok = await t.core.invoke<boolean>('downloads_delete', { name });
    return { ok };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.warn('[downloads] suppression refusée par le moteur', error);
    return { ok: false, error };
  }
}

/** P56 (P1-3) — progression réelle d'un téléchargement HTTP, ou `null` (hors
 *  shell natif OU téléchargement inconnu — ex. fichier torrent hors HTTP). */
export async function downloadStatus(name: string): Promise<DownloadStatus | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    return await t.core.invoke<DownloadStatus | null>('download_status', { name });
  } catch {
    return null;
  }
}

/** P56 (P1-3) — démarre un téléchargement HTTP (flux direct résolu) dans le
 *  dossier app-only. Répond IMMÉDIATEMENT avec l'entrée (le fichier apparaît
 *  dans Téléchargements pendant l'écriture), ou `null` hors shell natif. */
export async function downloadStart(url: string, name: string): Promise<DownloadStatus | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    return await t.core.invoke<DownloadStatus>('download_start', { url, name });
  } catch (e) {
    console.warn('[downloads] démarrage impossible', e);
    return null;
  }
}

/**
 * Lecture OFFLINE d'un fichier téléchargé : passe le chemin local au moteur
 * de lecture natif (mpv sur EXE, ExoPlayer sur APK). Le fichier ne quitte
 * jamais le dossier app-only.
 */
export async function playOffline(path: string): Promise<boolean> {
  const t = tauri();
  if (!t?.core?.invoke) return false;
  const ua = navigator.userAgent || '';
  try {
    if (/Android/i.test(ua)) {
      // ExoPlayer (plugin netflyplayer) : le fichier app-only en file://
      await t.core.invoke('plugin:netflyplayer|play', {
        url: path,
        title: path.split(/[\\/]/).pop() || 'Netfly',
      });
    } else {
      await t.core.invoke('mpv_play', { url: path });
    }
    return true;
  } catch (e) {
    console.warn('[downloads] lecture hors ligne impossible', e);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* P0-2 (Phase 5.11) — statut torrent réel + pause/reprise              */
/*                                                                      */
/* La barre indéterminée éternelle disparaît : `torrent_status` renvoie  */
/* le % RÉEL (librqbit stats), la vitesse et l'ETA ; `torrent_pause` /   */
/* `torrent_resume` donnent les contrôles demandés par l'utilisateur.    */
/* ------------------------------------------------------------------ */

export interface TorrentStatus {
  id: string;
  state: 'live' | 'paused' | 'initializing' | 'error' | string;
  paused: boolean;
  progress_pct: number;
  downloaded_bytes: number;
  total_bytes: number;
  download_speed_bps: number;
  eta_seconds: number | null;
  finished: boolean;
  error?: string | null;
}

/** Progression réelle d'un torrent (id = path « torrent:<id> » sans préfixe). */
export async function torrentStatus(id: string): Promise<TorrentStatus | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    return await t.core.invoke<TorrentStatus | null>('torrent_status', { id });
  } catch {
    return null;
  }
}

export async function torrentPause(id: string): Promise<boolean> {
  const t = tauri();
  if (!t?.core?.invoke) return false;
  try {
    return await t.core.invoke<boolean>('torrent_pause', { id });
  } catch (e) {
    console.warn('[downloads] pause impossible', e);
    return false;
  }
}

export async function torrentResume(id: string): Promise<boolean> {
  const t = tauri();
  if (!t?.core?.invoke) return false;
  try {
    return await t.core.invoke<boolean>('torrent_resume', { id });
  } catch (e) {
    console.warn('[downloads] reprise impossible', e);
    return false;
  }
}

/** Liste des fichiers d'un torrent (drill-down série/épisodes — P0-2). */
export interface TorrentFileInfo {
  index: number;
  name: string;
  size_bytes: number;
}
export async function torrentFiles(id: string): Promise<TorrentFileInfo[] | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    const files = await t.core.invoke<TorrentFileInfo[]>('torrent_files', { id });
    return Array.isArray(files) ? files : [];
  } catch {
    return null;
  }
}

/** URL de flux loopback d'un fichier précis du torrent (lecture épisode). */
export async function torrentStreamUrl(id: string, fileIndex: number): Promise<string | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    return await t.core.invoke<string>('torrent_stream_url', { id, fileIndex });
  } catch {
    return null;
  }
}

/** P0-4 (Phase 5.11) — téléchargement HLS natif (m3u8 → .ts dans Downloads). */
export async function downloadHlsStart(url: string, name: string): Promise<DownloadStatus | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    return await t.core.invoke<DownloadStatus>('download_hls_start', { url, name });
  } catch (e) {
    console.warn('[downloads] démarrage HLS impossible', e);
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* P5.12 — pause/reprise réelle des téléchargements HTTP/HLS             */
/*                                                                       */
/* `download_pause` arrête l'écriture au prochain chunk (le fichier       */
/* partiel est conservé et reste lisible en Range 206) ;                 */
/* `download_resume` reprend DIRECT par requête Range (octets déjà       */
/* écrits conservés) et HLS au segment suivant (segments écrits          */
/* conservés) — jamais de reprise depuis zéro sauf serveur sans Range.   */
/* ------------------------------------------------------------------ */

export async function downloadPause(name: string): Promise<boolean | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    return await t.core.invoke<boolean>('download_pause', { name });
  } catch (e) {
    console.warn('[downloads] pause impossible', e);
    return false;
  }
}

export async function downloadResume(name: string): Promise<DownloadStatus | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    return await t.core.invoke<DownloadStatus | null>('download_resume', { name });
  } catch (e) {
    console.warn('[downloads] reprise impossible', e);
    return null;
  }
}
