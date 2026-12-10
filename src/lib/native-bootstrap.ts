/**
 * Démarrage natif : télécharge les plugins .cs3 dès l'ouverture de l'EXE / APK.
 *
 * Les commandes Rust sont joignables via window.__TAURI__ (withGlobalTauri).
 * Cet objet peut être injecté après le premier rendu React : on attend donc
 * qu'il apparaisse avant de conclure qu'on est dans un navigateur classique.
 * Chaque étape est journalisée avec le préfixe [netfly-native] pour que la
 * console de l'application montre exactement où ça s'arrête.
 */

import { nativeExtensionsAvailable, nativeExt, loadProfileRepos } from './native-extensions';

const TAG = '[netfly-native]';
let started = false;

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

export async function bootstrapNativePlugins(): Promise<void> {
  if (started) return;
  started = true;

  if (!(await waitForBridge())) {
    console.info(`${TAG} pont Tauri absent (navigateur classique), aucun plugin à installer`);
    return;
  }
  console.info(`${TAG} pont Tauri détecté, lecture des dépôts du profil`);

  let repos;
  try {
    repos = await loadProfileRepos();
  } catch (error) {
    console.error(`${TAG} lecture des dépôts impossible`, error);
    return;
  }
  const enabled = repos.filter((r) => r.enabled);
  console.info(`${TAG} ${enabled.length} dépôt(s) activé(s) sur ${repos.length}`);

  const off = await nativeExt.onProgress((p) => {
    console.info(`${TAG} téléchargement ${p.done}/${p.total} ${p.name}${p.ok ? '' : ` ÉCHEC ${p.error || ''}`}`);
  });

  let failures = 0;
  for (const repo of enabled) {
    try {
      const list = await nativeExt.installAll(repo.url);
      console.info(`${TAG} ${repo.name} : ${list.length} plugin(s) sur disque`);
    } catch (error) {
      failures += 1;
      console.error(`${TAG} ${repo.name} : téléchargement échoué`, error);
    }
  }
  off();

  let ready = 0;
  try {
    ready = (await nativeExt.installed()).filter((p) => !!p.installedPath).length;
  } catch (error) {
    console.error(`${TAG} inventaire impossible`, error);
  }
  console.info(`${TAG} terminé : ${ready} source(s) prête(s), ${failures} dépôt(s) en échec`);
  window.dispatchEvent(new CustomEvent('netfly:extensions-reconciled', { detail: { count: ready } }));
}
