/**
 * Detection du shell natif Netfly (APK Android / EXE Windows).
 *
 * Pourquoi un module a part : la navbar testait /NetflyApp|Capacitor|Tauri/ sur
 * le user-agent, la popup de promo testait /NetflyApp/ + window.__TAURI__. Les
 * deux rataient le cas reel le plus frequent : une WebView Tauri v2 sous Windows
 * annonce un user-agent Edge classique, sans aucun marqueur, et window.__TAURI__
 * n'est injecte que si `withGlobalTauri` est active dans tauri.conf.json.
 *
 * On empile donc tous les indices disponibles, du plus fiable au moins fiable.
 * Le resultat est memorise : une fois le shell reconnu, il le reste pour la
 * session, meme apres une navigation qui perd le referrer ou le parametre.
 */

const FLAG = 'nf_native_shell';

type NativeWindow = Window & {
  __TAURI__?: unknown;
  __TAURI_INTERNALS__?: unknown;
  __TAURI_METADATA__?: unknown;
  Capacitor?: unknown;
  NetflyNative?: unknown;
};

function detect(): boolean {
  if (typeof window === 'undefined') return false;
  // MISSION P10 : le rendu SSR (vitest) n'a ni window ni location — les tests
  // de montage du PlayerBridge tombaient sur « location is not defined ».
  if (typeof location === 'undefined') return false;
  const w = window as NativeWindow;

  // 1. Objets injectes par le shell (Tauri v2, Tauri v1, Capacitor, pont maison).
  if (w.__TAURI_INTERNALS__ || w.__TAURI__ || w.__TAURI_METADATA__ || w.Capacitor || w.NetflyNative) return true;

  // 2. Protocole / hote propres aux WebViews natives.
  const proto = location.protocol;
  const host = location.hostname;
  if (proto === 'tauri:' || proto === 'asset:' || proto === 'capacitor:') return true;
  if (host === 'tauri.localhost' || host === 'localhost.tauri') return true;

  // 3. Lancement depuis une app Android.
  if (typeof document !== 'undefined' && document.referrer.startsWith('android-app://')) return true;

  // 4. User-agent : seulement si le shell l'a explicitement marque.
  const ua = navigator.userAgent || '';
  if (/NetflyApp|Netfly-Native|Capacitor|Tauri|wv\)/i.test(ua)) return true;

  // 5. Dernier recours, pilote par le shell : ouvrir l'URL avec ?native=1.
  try {
    if (new URLSearchParams(location.search).get('native') === '1') return true;
  } catch {
    /* URL exotique : on ignore */
  }

  return false;
}

/** Vrai dans l'APK / l'EXE natifs. Memorise pour toute la session. */
export function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (sessionStorage.getItem(FLAG) === '1') return true;
  } catch {
    /* sessionStorage indisponible (mode prive strict) : on recalcule */
  }
  const native = detect();
  if (native) {
    try { sessionStorage.setItem(FLAG, '1'); } catch { /* ignore */ }
  }
  return native;
}

export default isNativeShell;
