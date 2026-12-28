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
