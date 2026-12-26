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
    setAlwaysOnTop?: (on: boolean) => Promise<void>;
    setSize?: (size: { type: 'Logical'; width: number; height: number }) => Promise<void>;
    setDecorations?: (on: boolean) => Promise<void>;
    center?: () => Promise<void>;
    innerSize?: () => Promise<{ width: number; height: number }>;
    /** CHANTIER 1.3 (QA 2026-12-17) : déplacement OS de la fenêtre (PiP natif draggable). */
    startDragging?: () => Promise<void>;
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

/**
 * PHASE F (QA 2026-12) — plein écran piloté par le bouton « Agrandir » du
 * lecteur. Dans le shell natif : Window::setFullscreen(true) — la fenêtre OS
 * passe VRAIMENT plein écran (barre des tâches disparue). PHASE 6.1-bis :
 * setDecorations(false) en entrée et true en sortie supprime le liseré blanc
 * résiduel autour de la fenêtre sans bordures.
 * Dans un navigateur web, cette fonction n'a rien à faire : le bouton utilise
 * l'API standard requestFullscreen() côté composant. Retourne true si le
 * shell natif a réellement traité la demande.
 */
/** P0-7 (Phase 5.3) : état de la fenêtre avant notre plein écran — la sortie
 * rend EXACTEMENT cet état (maximisé re-maximisé, taille fenêtrée restaurée).
 * Avant : la sortie re-taille la fenêtre au format de base, l'utilisateur
 * voyait « la fenêtre de l'EXE se réduit avec la fenêtre du média ». */
let fsRestore: { maximized: boolean } | null = null;

export async function setShellFullscreen(on: boolean): Promise<boolean> {
  const w = window as TauriGlobal;
  const cur = w.__TAURI__?.window?.getCurrentWindow?.() as
    | (NonNullable<ReturnType<NonNullable<TauriWindowApi['getCurrentWindow']>>> & { isMaximized?: () => Promise<boolean>; maximize?: () => Promise<void> })
    | undefined;
  if (!cur?.setFullscreen) return false;
  try {
    const current = cur.isFullscreen ? await cur.isFullscreen().catch(() => false) : false;
    if (current === on) return true;
    if (on) {
      const isMaximized = cur.isMaximized ? await cur.isMaximized().catch(() => false) : false;
      fsRestore = { maximized: isMaximized };
    }
    await cur.setFullscreen(on);
    await cur.setDecorations?.(!on).catch(() => undefined);
    if (!on && fsRestore?.maximized) {
      // Sortie de plein écran : on rend la fenêtre maximisée comme avant.
      await cur.maximize?.().catch(() => undefined);
    }
    if (!on) fsRestore = null;
    return true;
  } catch (err) {
    console.warn('[native-fullscreen] plein écran refusé par le shell (permission ?)', err);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* PHASE 4.2 — PiP natif (EXE Windows) : fenêtre compacte always-on-top */
/* ------------------------------------------------------------------ */

let pipRestore: { w: number; h: number } | null = null;

/**
 * Bascule le mode « PiP » de l'EXE : la fenêtre Netfly devient une vignette
 * compacte (480x270) toujours au-dessus des autres — lecture en continu pendant
 * qu'on utilise autre chose. Second appel pour revenir au format précédent.
 * Le web a déjà le PiP natif du navigateur (lecteur distant, iframe
 * `allow="picture-in-picture"`) ; ici on pilote la fenêtre OS elle-même.
 * Le manifeste Tauri doit autoriser setAlwaysOnTop/setSize (capabilities).
 */
export async function toggleNativePip(): Promise<boolean> {
  const w = window as TauriGlobal;
  const cur = w.__TAURI__?.window?.getCurrentWindow?.();
  if (!cur?.setAlwaysOnTop || !cur.setSize) return false;
  try {
    if (pipRestore) {
      // Sortie de PiP : taille d'origine, ancrage normal.
      const { w: width, h: height } = pipRestore;
      pipRestore = null;
      await cur.setAlwaysOnTop(false);
      // P1-9 : restitution du décor et du redimensionnement d'origine.
      try { await (cur as unknown as { setDecorations?: (v: boolean) => Promise<void> }).setDecorations?.(true); } catch { /* ignore */ }
      await cur.setSize({ type: 'Logical', width, height });
      await cur.center?.();
      return true;
    }
    // Entrée en PiP : taille actuelle mémorisée pour la sortie.
    let size: { width: number; height: number } | undefined;
    try {
      size = await cur.innerSize?.();
    } catch { /* taille indisponible : défaut ci-dessous */ }
    pipRestore = size ? { w: Math.round(size.width), h: Math.round(size.height) } : { w: 1280, h: 800 };
    await cur.setAlwaysOnTop(true);
    // P1-9 (mission Phase 2) : une VRAIE PiP — sans barre de titre, sans
    // bord d'app, redimensionnable (coins tirables), toujours au-dessus
    // (Alt+Tab ne la cache pas). Le bouton PiP du lecteur (« Agrandir »)
    // restaure tout à la sortie.
    try { await (cur as unknown as { setDecorations?: (v: boolean) => Promise<void> }).setDecorations?.(false); } catch { /* permission absente : PiP avec barre */ }
    try { await (cur as unknown as { setResizable?: (v: boolean) => Promise<void> }).setResizable?.(true); } catch { /* ignore */ }
    await cur.setSize({ type: 'Logical', width: 480, height: 270 });
    return true;
  } catch (err) {
    console.warn('[native-pip] bascule refusée par le shell (permission ?)', err);
    return false;
  }
}

/**
 * PHASE E (QA 2026-12) — PiP Android : demande au shell APK d'appeler
 * Activity.enterPictureInPictureMode(). La commande `android_pip` doit être
 * déclarée dans le shell Tauri netfly-native (invoke handler). Retourne true
 * si le shell a accepté la demande — sinon l'appelant utilise son repli web.
 */
export async function requestAndroidPip(): Promise<boolean> {
  const w = window as unknown as { __TAURI__?: { invoke?: (cmd: string) => Promise<unknown> } };
  if (!w.__TAURI__?.invoke) return false;
  try {
    await w.__TAURI__.invoke('android_pip');
    return true;
  } catch (err) {
    console.warn('[native-pip] android_pip indisponible dans ce shell', err);
    return false;
  }
}

/**
 * CHANTIER 1.3 (QA 2026-12-17) — PiP natif EXE DÉPLAÇABLE : pendant que la
 * fenêtre Netfly est en vignette OS 480x270 always-on-top, un pointerdown hors
 * bouton appelle Window::startDragging() — l'OS prend le relais et déplace la
 * fenêtre avec le pointeur (contraintes d'écran incluses). Le manifeste de
 * permissions Tauri doit autoriser core:window:allow-start-dragging.
 * Retourne false hors PiP natif actif ou shell sans l'API (repli silencieux).
 */
export async function nativePipDragStart(): Promise<boolean> {
  if (!pipRestore) return false; // PiP natif EXE inactif : rien à déplacer
  const w = window as TauriGlobal;
  const cur = w.__TAURI__?.window?.getCurrentWindow?.();
  if (!cur?.startDragging) return false;
  try {
    await cur.startDragging();
    return true;
  } catch (err) {
    console.warn('[native-pip] startDragging refusé par le shell (permission ?)', err);
    return false;
  }
}
