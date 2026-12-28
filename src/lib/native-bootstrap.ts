/**
 * Démarrage natif : télécharge les plugins .cs3 dès l'ouverture de l'EXE / APK.
 *
 * Les commandes Rust sont joignables via window.__TAURI__ (withGlobalTauri).
 * Cet objet peut être injecté après le premier rendu React : on attend donc
 * qu'il apparaisse avant de conclure qu'on est dans un navigateur classique.
 * Chaque étape est journalisée avec le préfixe [netfly-native] :
 *  - console (visible dans le WebView et la CI),
 *  - plugin tauri-plugin-log (fichier app.log de l'EXE/APK, artefact CI),
 *  - remontée à l'écran en cas d'échec (plus d'erreur avalée).
 *
 * CHANTIER 1 : branche aussi F12 sur la commande Rust `devtools_open`
 * (feature Cargo `devtools`), pour inspecter le WebView dans l'EXE packagé.
 */

import { nativeExtensionsAvailable, nativeInvoke, nativeExt, loadProfileRepos } from './native-extensions';

const TAG = '[netfly-native]';
let started = false;

type TauriLogWindow = Window & {
  __TAURI__?: {
    log?: {
      info?: (m: string) => void;
      warn?: (m: string) => void;
      error?: (m: string) => void;
    };
  };
};

/** Journalise console + fichier natif (app.log) si le plugin log est joignable. */
function nlog(level: 'info' | 'warn' | 'error', message: string, extra?: unknown) {
  const line = extra === undefined ? message : `${message} ${String(extra && (extra as Error).message ? (extra as Error).message : extra)}`;
  if (level === 'error') console.error(line, extra ?? '');
  else if (level === 'warn') console.warn(line, extra ?? '');
  else console.info(line);
  try {
    const api = (window as TauriLogWindow).__TAURI__?.log;
    api?.[level]?.(line);
  } catch { /* plugin absent : console suffit */ }
}

function waitForBridge(timeoutMs = 10_000): Promise<boolean> {
  return new Promise((resolve) => {
    if (nativeExtensionsAvailable()) return resolve(true);
    const t0 = Date.now();
    const timer = window.setInterval(() => {
      if (nativeExtensionsAvailable()) {
        window.clearInterval(timer);
        resolve(true);
      } else if (Date.now() - t0 > timeoutMs) {
        window.clearInterval(timer);
        resolve(false);
      }
    }, 250);
  });
}

/** F12 ouvre les DevTools du WebView (build desktop uniquement). */
function armDevtoolsShortcut() {
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'F12') return;
    e.preventDefault();
    nativeInvoke('devtools_open').catch((err) => {
      nlog('warn', `${TAG} DevTools :`, err);
    });
  }, { passive: false });
}

export async function bootstrapNativePlugins(): Promise<void> {
  if (started) return;
  started = true;

  if (nativeExtensionsAvailable()) armDevtoolsShortcut();

  // P0-5 (Phase 5.11) — le shell Rust pousse `jvm-bridge-dead` quand le pont
  // JVM (extracteurs CloudStream sur EXE) a échoué DÉFINITIVEMENT (jar absent
  // ou 3 boots ratés). UN SEUL toast clair, plus aucune tentative silencieuse.
  window.addEventListener('jvm-bridge-dead', (e) => {
    const d = (e as CustomEvent<{ reason?: string; hint?: string }>).detail || {};
    nlog('error', `${TAG} pont JVM : échec définitif — ${d.reason || 'raison inconnue'}`);
    void import('sonner').then(({ toast }) => {
      toast.error(d.hint || 'Extracteurs CloudStream indisponibles sur cette installation. Réinstallez l\u2019app.', { duration: 10000 });
    }).catch(() => { /* sonner indisponible : le log suffit */ });
  });

  if (!(await waitForBridge())) {
    nlog('info', `${TAG} pont Tauri absent (navigateur classique), aucun plugin à installer`);
    return;
  }
  nlog('info', `${TAG} pont Tauri détecté, lecture des dépôts du profil`);

  let repos;
  try {
    repos = await loadProfileRepos();
  } catch (error) {
    nlog('error', `${TAG} lecture des dépôts impossible`, error);
    return;
  }
  const enabled = repos.filter((r) => r.enabled);
  nlog('info', `${TAG} ${enabled.length} dépôt(s) activé(s) sur ${repos.length}`);

  const off = await nativeExt.onProgress((p) => {
    nlog(p.ok ? 'info' : 'warn', `${TAG} téléchargement ${p.done}/${p.total} ${p.name}${p.ok ? '' : ` ÉCHEC ${p.error || ''}`}`);
  });

  let failures = 0;
  for (const repo of enabled) {
    try {
      const list = await nativeExt.installAll(repo.url);
      nlog('info', `${TAG} ${repo.name} : ${list.length} plugin(s) sur disque`);
    } catch (error) {
      failures += 1;
      nlog('error', `${TAG} ${repo.name} : téléchargement échoué`, error);
    }
  }
  off();

  let ready = 0;
  try {
    ready = (await nativeExt.installed()).filter((p) => !!p.installedPath).length;
  } catch (error) {
    nlog('error', `${TAG} inventaire impossible`, error);
  }
  nlog('info', `${TAG} terminé : ${ready} source(s) prête(s), ${failures} dépôt(s) en échec`);
  window.dispatchEvent(new CustomEvent('netfly:extensions-reconciled', { detail: { count: ready, failures } }));
}
