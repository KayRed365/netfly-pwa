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

/** Liste les téléchargements app-only, ou `null` hors shell natif. */
export async function downloadsList(): Promise<DownloadEntry[] | null> {
  const t = tauri();
  if (!t?.core?.invoke) return null;
  try {
    const list = await t.core.invoke<DownloadEntry[]>('downloads_list');
    return Array.isArray(list) ? list : [];
  } catch (e) {
    console.warn('[downloads] listing impossible', e);
    return [];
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
