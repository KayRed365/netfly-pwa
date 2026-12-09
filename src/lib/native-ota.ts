/**
 * OTA côté PWA, pilotée depuis la fenêtre native.
 *
 * La fenêtre Tauri charge cette PWA depuis Railway. L'auto-update doit donc
 * être déclenchée ici, mais la mécanique vit côté Rust (ota.rs) : la PWA ne
 * peut pas appeler plugin:updater|* (permission réservée au contenu local),
 * alors que les commandes applicatives native_check_update /
 * native_install_update sont, elles, joignables depuis l'origine Railway via
 * la capability `remote.urls`.
 *
 * Windows : le Rust télécharge le .msi signé, vérifie la signature minisign,
 * installe puis redémarre.
 * Android : le Rust ouvre l'URL de l'APK ; l'installateur système prend le
 * relais et écrase l'app (keystore fixe, pas de désinstallation).
 *
 * Hors app native (navigateur), tout est inerte.
 */

export interface NativeUpdate {
  version: string;
  currentVersion: string;
  notes?: string;
  kind: 'desktop' | 'android';
  url?: string;
}

type TauriWindow = Window & {
  __TAURI__?: {
    core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
    event?: {
      listen?: <T>(event: string, cb: (e: { payload: T }) => void) => Promise<() => void>;
    };
  };
};

function invoker() {
  if (typeof window === 'undefined') return null;
  const t = (window as TauriWindow).__TAURI__;
  return t?.core?.invoke ? t.core.invoke.bind(t.core) : null;
}

/** Vrai uniquement dans l'EXE / l'APK. */
export function nativeOtaAvailable(): boolean {
  return invoker() !== null;
}

/** Renvoie la mise à jour disponible, ou null (à jour / indisponible / navigateur). */
export async function checkNativeUpdate(): Promise<NativeUpdate | null> {
  const invoke = invoker();
  if (!invoke) return null;
  try {
    return await invoke<NativeUpdate | null>('native_check_update');
  } catch (e) {
    console.warn('[ota] check failed', e);
    return null;
  }
}

/** Installe la mise à jour. Windows : silencieux + redémarrage. Android : ouvre l'APK. */
export async function installNativeUpdate(update: NativeUpdate): Promise<void> {
  const invoke = invoker();
  if (!invoke) throw new Error('shell_natif_absent');
  await invoke<void>('native_install_update', { url: update.url });
}

/** Progression de téléchargement (bureau uniquement). Renvoie un désabonnement. */
export async function onNativeUpdateProgress(
  cb: (percent: number | null) => void,
): Promise<() => void> {
  if (typeof window === 'undefined') return () => undefined;
  const listen = (window as TauriWindow).__TAURI__?.event?.listen;
  if (!listen) return () => undefined;
  return listen<{ received: number; total: number | null }>('native-update-progress', (e) => {
    const { received, total } = e.payload;
    cb(total && total > 0 ? Math.round((received / total) * 100) : null);
  });
}
