import { useEffect, useState } from 'react';

/**
 * Controles de fenetre pour l'EXE Windows sans bordure (decorations:false).
 *
 * Ne s'affiche QUE si l'API fenetre de Tauri v2 est disponible
 * (window.__TAURI__.window, injecte grace a withGlobalTauri). Sur le web et sur
 * Android, ce composant ne rend rien.
 *
 * - La navbar devient une zone de glissement (data-tauri-drag-region).
 * - Trois boutons discrets en haut a droite : reduire, agrandir, fermer.
 */

type TauriWin = {
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<void>;
  close: () => Promise<void>;
  startDragging: () => Promise<void>;
};

function currentWindow(): TauriWin | null {
  const t = (window as unknown as { __TAURI__?: { window?: { getCurrentWindow?: () => TauriWin } } }).__TAURI__;
  try {
    return t?.window?.getCurrentWindow?.() ?? null;
  } catch {
    return null;
  }
}

function isAndroid() {
  return /Android/i.test(navigator.userAgent || '');
}

export default function NativeWindowControls() {
  const [win, setWin] = useState<TauriWin | null>(null);
  // P0-8 (Phase 5.4) : pendant le plein écran du MÉDIA (cinéma PlayerBridge,
  // requestFullscreen, F11 natif), les contrôles OS disparaissent — « Réduire »
  // ne doit jamais réduire la fenêtre EXE pendant que le média occupe l'écran.
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const sync = () => {
      const fs = Boolean(document.fullscreenElement);
      const cinema = document.body.classList.contains('pb-cinema') ||
        (window as unknown as { __nfCinema?: boolean }).__nfCinema === true;
      setHidden(fs || cinema);
    };
    const onCinema = (e: Event) => {
      const on = Boolean((e as CustomEvent<{ on?: boolean }>).detail?.on);
      (window as unknown as { __nfCinema?: boolean }).__nfCinema = on;
      sync();
    };
    document.addEventListener('fullscreenchange', sync);
    window.addEventListener('netfly:cinema', onCinema);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      window.removeEventListener('netfly:cinema', onCinema);
    };
  }, []);

  useEffect(() => {
    if (isAndroid()) return;
    const w = currentWindow();
    if (!w) return;
    setWin(w);
    document.documentElement.setAttribute('data-native-frameless', '1');

    // Glisser la fenetre depuis la navbar (hors liens et boutons).
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.nav-top')) return;
      if (target.closest('a,button,input,select,textarea,[role="menu"],.nwc')) return;
      if (e.detail === 2) { w.toggleMaximize(); return; }
      w.startDragging();
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.documentElement.removeAttribute('data-native-frameless');
    };
  }, []);

  if (!win || hidden) return null;

  return (
    <div className="nwc" role="toolbar" aria-label="Fenêtre">
      <button type="button" className="nwc-btn" aria-label="Réduire" onClick={() => win.minimize()}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 6h8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
      </button>
      <button type="button" className="nwc-btn" aria-label="Agrandir" onClick={() => win.toggleMaximize()}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
      </button>
      <button type="button" className="nwc-btn close" aria-label="Fermer" onClick={() => win.close()}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
      </button>
    </div>
  );
}
