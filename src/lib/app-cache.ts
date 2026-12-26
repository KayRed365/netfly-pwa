/**
 * P57 P1-3 (26/12) — MAÎTRISE DU CACHE APP (le « 6 Go dans AppData »).
 *
 * Constat utilisateur : ai.netfly.app occupait ~5,88 Go dans AppData (cache
 * vidéo WebView + Cache Storage du Service Worker qui grandissent sans limite).
 *
 * Ce module donne à l'app TROIS leviers, sans dépendre d'une version du shell :
 *  1. `appCacheUsage()` — taille réelle du stockage (Cache Storage + IndexedDB
 *     via navigator.storage.estimate ; l'usage WebView2 HTTP s'y additionne sur
 *     Chromium) ;
 *  2. `purgeAppCache(reason)` — purge Cache Storage + tentatives shell natif
 *     (`purge_cache` puis `clear_cache` : le command Rust qui appelle
 *     WebView2 clear_all_browsing_data — patch fourni dans le rapport) ;
 *  3. `purgeCacheIfLarge(limit)` — appelé AU BOOT depuis App.tsx : si le cache
 *     dépasse la limite (500 Mo), purge immédiate + log Railway/console
 *     `[cache] taille actuelle: X MB, purge si > 500 MB → purge effectuée`.
 *
 * Garde-fous : jamais de purge des données utilisateur (localStorage profils,
 * favouris, Mes Torrents) — uniquement Cache Storage / caches shell.
 */

export interface CacheUsage {
  usageMB: number;
  quotaMB: number;
  known: boolean; // false si l'API estimate est indisponible (navigateur vieux)
}

export async function appCacheUsage(): Promise<CacheUsage> {
  try {
    if (navigator.storage?.estimate) {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      return { usageMB: usage / (1024 * 1024), quotaMB: quota / (1024 * 1024), known: true };
    }
  } catch { /* estimate indisponible */ }
  return { usageMB: 0, quotaMB: 0, known: false };
}

/** Tauri (EXE/APK) : commande shell de purge si elle existe (best effort). */
type TauriWindow = Window & {
  __TAURI__?: { core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> } };
};

async function nativePurge(): Promise<boolean> {
  try {
    const t = (window as TauriWindow).__TAURI__?.core?.invoke;
    if (!t) return false;
    try { await t('purge_cache', {}); console.log('[cache] shell natif : purge_cache OK'); return true; }
    catch {
      try { await t('clear_cache', {}); console.log('[cache] shell natif : clear_cache OK'); return true; }
      catch { console.log('[cache] shell natif : commande de purge absente (mise à jour EXE requise)'); }
    }
  } catch { /* hors shell natif */ }
  return false;
}

/** Purge Cache Storage + caches shell natif. Retourne le nombre de caches vidés. */
export async function purgeAppCache(reason: string): Promise<number> {
  let purged = 0;
  try {
    const keys = typeof caches !== 'undefined' ? await caches.keys() : [];
    for (const k of keys) {
      await caches.delete(k);
      purged++;
    }
    console.log(`[cache] purge (${reason}) : ${purged} cache(s) Cache Storage vidé(s)`);
  } catch (e) {
    console.warn('[cache] purge Cache Storage impossible :', String(e).slice(0, 90));
  }
  await nativePurge();
  return purged;
}

/** Garde au boot : purge automatique au-delà de la limite (500 Mo). */
const CACHE_LIMIT_MB = 500;

export async function purgeCacheIfLarge(limitMB: number = CACHE_LIMIT_MB): Promise<void> {
  const u = await appCacheUsage();
  if (!u.known) return; // pas de mesure possible : pas de purge à l'aveugle
  if (u.usageMB <= limitMB) {
    console.log(`[cache] taille actuelle: ${u.usageMB.toFixed(1)} MB — sous la limite ${limitMB} MB, aucune purge`);
    return;
  }
  console.log(`[cache] taille actuelle: ${u.usageMB.toFixed(1)} MB > ${limitMB} MB — purge automatique au boot`);
  await purgeAppCache(`boot > ${limitMB} MB`);
}
