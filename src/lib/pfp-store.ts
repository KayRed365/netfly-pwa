/**
 * Cache local des icônes de profil (IndexedDB).
 *
 * Règle : zéro requête R2 à chaque affichage. Une icône est téléchargée une
 * seule fois (ou importée depuis l'archive Drive), stockée en Blob, puis servie
 * via une URL blob: mémorisée en mémoire pour la session.
 *
 * Une fois par jour, on lit `${PFP_BASE}/manifest.json` ({version}). Si la
 * version change, l'archive est re-synchronisée (voir pfp-drive.ts).
 */

const DB = 'netfly-pfp';
const STORE = 'icons';
const META = 'meta';
const memo = new Map<string, string>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const r = fn(db.transaction(store, mode).objectStore(store));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** URL blob: déjà en mémoire (synchrone) ; sinon undefined. */
export function cachedPfpUrl(uuid: string): string | undefined {
  return memo.get(uuid);
}

export async function putIcon(uuid: string, blob: Blob): Promise<void> {
  await tx(STORE, 'readwrite', (s) => s.put(blob, uuid));
  const old = memo.get(uuid);
  if (old) URL.revokeObjectURL(old);
  memo.set(uuid, URL.createObjectURL(blob));
}

export async function getIconUrl(uuid: string, remote: string): Promise<string | null> {
  const m = memo.get(uuid);
  if (m) return m;
  try {
    const blob = (await tx(STORE, 'readonly', (s) => s.get(uuid))) as Blob | undefined;
    if (blob) {
      const u = URL.createObjectURL(blob);
      memo.set(uuid, u);
      return u;
    }
  } catch { /* IndexedDB indisponible : on tente le réseau */ }
  try {
    const r = await fetch(remote);
    if (!r.ok) return null;
    const blob = await r.blob();
    if (!blob.type.startsWith('image/')) return null;
    await putIcon(uuid, blob).catch(() => memo.set(uuid, URL.createObjectURL(blob)));
    return memo.get(uuid) || null;
  } catch {
    return null;
  }
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  try { return (await tx(META, 'readonly', (s) => s.get(key))) as T | undefined; } catch { return undefined; }
}
export async function setMeta(key: string, value: unknown): Promise<void> {
  try { await tx(META, 'readwrite', (s) => s.put(value, key)); } catch { /* ignore */ }
}

export async function iconCount(): Promise<number> {
  try { return await tx(STORE, 'readonly', (s) => s.count()); } catch { return 0; }
}
