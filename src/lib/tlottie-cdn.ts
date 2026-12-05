/**
 * Chargement de tlottie depuis le CDN, à l'exécution.
 *
 * On utilise l'adaptateur Web Component (`tlottie/webcomponent`) et NON
 * l'adaptateur React : esm.sh/tlottie/react embarque sa propre copie de React,
 * et deux instances de React dans la page provoquent « Invalid hook call » au
 * premier rendu. Le Web Component ne dépend d'aucun framework.
 *
 * Pourquoi pas une dépendance npm : la CI et Railway installent avec `npm ci`,
 * qui refuse un package.json dont le lockfile n'a pas été régénéré ; et tlottie
 * dépend de @neplex/vectorizer, un binaire natif qui ne sert qu'à sa CLI.
 */

export const TLOTTIE_VERSION = '0.4.0';
const BASE = `https://esm.sh/tlottie@${TLOTTIE_VERSION}`;

let cssInjected = false;
function injectCss() {
  if (cssInjected || typeof document === 'undefined') return;
  cssInjected = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `${BASE}/webcomponent/style.css`;
  link.crossOrigin = 'anonymous';
  document.head.appendChild(link);
}

let ready: Promise<void> | null = null;

/** Résout quand <tlottie-player> est défini ; rejette si le CDN est injoignable. */
export function loadTLottieElement(): Promise<void> {
  if (typeof window === 'undefined' || !('customElements' in window)) {
    return Promise.reject(new Error('tlottie: customElements indisponible'));
  }
  if (customElements.get('tlottie-player')) return Promise.resolve();
  if (!ready) {
    injectCss();
    ready = (import(/* @vite-ignore */ `${BASE}/webcomponent`) as Promise<Record<string, unknown>>)
      .then(async (mod) => {
        if (!customElements.get('tlottie-player')) {
          const reg = (mod.registerTLottiePlayerElement ?? mod.register) as undefined | (() => void);
          reg?.();
        }
        await Promise.race([
          customElements.whenDefined('tlottie-player'),
          new Promise((_, rej) => setTimeout(() => rej(new Error('tlottie: élément non défini')), 6000)),
        ]);
      });
    ready.catch(() => { ready = null; });
  }
  return ready;
}
