/**
 * PHASE 6.1 (QA 2026-12) — PLEIN ÉCRAN NATIF (EXE Windows / APK Android).
 *
 * Le shell Tauri charge la PWA Railway avec `withGlobalTauri: true` : le
 * WebView peut donc piloter la fenêtre OS via window.__TAURI__.window. F11
 * bascule le plein écran REAL (fenêtre sans barre système), comme un lecteur
 * vidéo desktop. Dans un navigateur web classique, F11 reste géré par le
 * navigateur lui-même : ce module ne s'attache que dans le shell natif.
 *
 * Le manifeste de permissions Tauri (netfly-native,
 * capabilities/default.json) doit autoriser core:window:allow-set-fullscreen
 * et core:window:allow-is-fullscreen pour l'URL distante Railway.
 */

interface TauriWindowApi {
  getCurrentWindow?: () => {
    setFullscreen?: (on: boolean) => Promise<void>;
    isFullscreen?: () => Promise<boolean>;
  };
}

type TauriGlobal = Window & { __TAURI__?: { window?: TauriWindowApi } };

let installed = false;

/** Installe l'écouteur F11 (idempotent). Rien dans un navigateur classique. */
export function installNativeFullscreen(): void {
  if (installed || typeof window === 'undefined') return;
  try {
    const w = window as TauriGlobal;
    // Seulement le shell natif : le navigateur gère déjà F11 tout seul.
    if (!(w.__TAURI_INTERNALS__ || w.__TAURI__)) return;
    installed = true;
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'F11') return;
      e.preventDefault();
      void toggleFullscreen();
    });
  } catch {
    /* shell sans API fenêtre : pas de F11 custom, le comportement par défaut reste */
  }
}

/** Bascule le plein écran OS de la fenêtre Tauri courante. */
export async function toggleFullscreen(): Promise<boolean> {
  const w = window as TauriGlobal;
  const cur = w.__TAURI__?.window?.getCurrentWindow?.();
  if (!cur?.setFullscreen || !cur.isFullscreen) return false;
  try {
    const on = await cur.isFullscreen();
    await cur.setFullscreen(!on);
    return true;
  } catch (err) {
    console.warn('[native-fullscreen] F11 refusé par le shell (permission ?)', err);
    return false;
  }
}
