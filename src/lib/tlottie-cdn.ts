/**
 * Chargement de tlottie depuis le CDN, à l'exécution.
 *
 * Pourquoi pas une dépendance npm : la CI et Railway installent avec `npm ci`,
 * qui refuse un package.json dont le lockfile n'a pas été régénéré ; et tlottie
 * dépend de @neplex/vectorizer, un binaire natif qui ne sert qu'à sa CLI Node.
 * L'import dynamique est marqué @vite-ignore pour que Vite laisse l'URL telle
 * quelle au lieu d'essayer de la résoudre au build.
 */

export const TLOTTIE_VERSION = '0.4.0';
const BASE = `https://esm.sh/tlottie@${TLOTTIE_VERSION}`;

type LottiePlayerProps = {
  src: string;
  loop?: boolean;
  autoplay?: boolean;
  className?: string;
  style?: React.CSSProperties;
  onError?: (payload: unknown) => void;
  onLoad?: (payload: unknown) => void;
};

type ReactAdapter = {
  LottiePlayer: (props: LottiePlayerProps) => JSX.Element;
  configureTLottie?: (config: Record<string, unknown>) => void;
};

let cssInjected = false;
function injectCss() {
  if (cssInjected || typeof document === 'undefined') return;
  cssInjected = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `${BASE}/react/style.css`;
  link.crossOrigin = 'anonymous';
  document.head.appendChild(link);
}

let modPromise: Promise<ReactAdapter> | null = null;

export function loadTLottieReact(): Promise<ReactAdapter> {
  if (!modPromise) {
    injectCss();
    modPromise = (import(/* @vite-ignore */ `${BASE}/react`) as Promise<ReactAdapter>).then((mod) => {
      // Le WASM doit venir du même CDN que le worker, sinon le worker le cherche
      // sur notre origine où il n'existe pas.
      try {
        mod.configureTLottie?.({ wasmUrl: `${BASE}/wasm` });
      } catch {
        /* l'adaptateur sait se débrouiller seul */
      }
      if (typeof mod?.LottiePlayer !== 'function') throw new Error('tlottie: adaptateur React absent');
      return mod;
    });
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}

export type { LottiePlayerProps, ReactAdapter };
