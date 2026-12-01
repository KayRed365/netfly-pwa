import { useEffect, useState } from 'react';

/**
 * Couche PWA centralisée : un seul endroit sait si l'app est installée,
 * si on peut proposer l'installation, et comment passer en plein écran.
 */

const MODES = ['fullscreen', 'standalone', 'minimal-ui', 'window-controls-overlay'] as const;
const INSTALLED_KEY = 'nf_installed';
const IMMERSIVE_KEY = 'nf_immersive';
const IOS_HINT_KEY = 'nf_ios_hint_seen';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

/** Vrai si l'app tourne depuis son icône installée, quel que soit le mode. */
export function isInstalledApp(): boolean {
  if (typeof window === 'undefined') return false;
  if ((navigator as unknown as { standalone?: boolean }).standalone) return true; // iOS
  if (document.referrer.startsWith('android-app://')) return true;               // APK (TWA)
  if (new URLSearchParams(location.search).get('source') === 'pwa') return true; // start_url du manifeste
  return MODES.some((m) => window.matchMedia(`(display-mode: ${m})`).matches);
}

export function isIOS(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

// L'événement peut arriver avant que React ne monte le bouton : on le capture tôt.
let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    try { localStorage.setItem(INSTALLED_KEY, '1'); } catch { /* stockage indisponible */ }
    notify();
  });
  if (isInstalledApp()) {
    try { localStorage.setItem(INSTALLED_KEY, '1'); } catch { /* stockage indisponible */ }
  }
}

export function usePWA() {
  const [installed, setInstalled] = useState(isInstalledApp);
  const [, force] = useState(0);

  useEffect(() => {
    const rerender = () => {
      setInstalled(isInstalledApp());
      force((n) => n + 1);
    };
    listeners.add(rerender);

    const mqs = MODES.map((m) => window.matchMedia(`(display-mode: ${m})`));
    mqs.forEach((mq) => mq.addEventListener?.('change', rerender));

    const nav = navigator as unknown as { getInstalledRelatedApps?: () => Promise<unknown[]> };
    nav.getInstalledRelatedApps?.()
      .then((apps) => {
        if (apps?.length) {
          try { localStorage.setItem(INSTALLED_KEY, '1'); } catch { /* ignore */ }
          rerender();
        }
      })
      .catch(() => { /* API non supportée */ });

    return () => {
      listeners.delete(rerender);
      mqs.forEach((mq) => mq.removeEventListener?.('change', rerender));
    };
  }, []);

  let installedElsewhere = false;
  try { installedElsewhere = localStorage.getItem(INSTALLED_KEY) === '1'; } catch { /* ignore */ }

  const canPrompt = !installed && !!deferredPrompt;

  async function promptInstall(): Promise<boolean> {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    deferredPrompt = null;
    notify();
    return outcome === 'accepted';
  }

  let iosHintSeen = false;
  try { iosHintSeen = localStorage.getItem(IOS_HINT_KEY) === '1'; } catch { /* ignore */ }

  return {
    /** L'app tourne depuis son icône installée : jamais de bouton d'installation. */
    installed,
    /** Le navigateur propose l'installation et l'app n'est pas lancée en mode installé. */
    canPrompt,
    /** L'app a déjà été installée sur cet appareil (vue depuis le navigateur). */
    installedElsewhere,
    /** Safari iOS, non installée, aide jamais montrée. */
    showIOSHint: !installed && isIOS() && !iosHintSeen,
    dismissIOSHint: () => {
      try { localStorage.setItem(IOS_HINT_KEY, '1'); } catch { /* ignore */ }
      force((n) => n + 1);
    },
    promptInstall,
  };
}

/* ---------------------------------------------------------------------
   Plein écran
   --------------------------------------------------------------------- */

export function immersiveEnabled(): boolean {
  try { return localStorage.getItem(IMMERSIVE_KEY) !== '0'; } catch { return true; }
}

export function setImmersiveEnabled(on: boolean) {
  try { localStorage.setItem(IMMERSIVE_KEY, on ? '1' : '0'); } catch { /* ignore */ }
}

export async function enterFullscreen(el: Element = document.documentElement) {
  if (document.fullscreenElement) return;
  const anyEl = el as Element & { webkitRequestFullscreen?: () => Promise<void> };
  try {
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else await anyEl.webkitRequestFullscreen?.();
  } catch { /* refusé par le navigateur : on reste en fenêtre */ }
}

/**
 * Dans l'app installée sur ordinateur, le premier clic ou la première touche
 * passe en plein écran. Les navigateurs exigent un geste de l'utilisateur :
 * aucune option du manifeste ne permet de le faire au lancement.
 * Sur Android, display_override "fullscreen" suffit déjà ; sur iOS l'API
 * n'existe pas pour la page, on s'appuie sur standalone + viewport-fit.
 */
export function armImmersive() {
  if (typeof window === 'undefined') return;
  if (!isInstalledApp() || !immersiveEnabled()) return;
  if (window.matchMedia('(display-mode: fullscreen)').matches) return;
  if (isIOS()) return;

  const go = (e: Event) => {
    // Ne pas intercepter un geste destiné à un champ de saisie.
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    enterFullscreen();
    window.removeEventListener('pointerdown', go);
    window.removeEventListener('keydown', go);
  };
  window.addEventListener('pointerdown', go);
  window.addEventListener('keydown', go);
}
