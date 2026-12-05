import { useEffect, useState } from 'react';

/**
 * Cache binaire des stickers dans IndexedDB.
 *
 * stickers-api.ts garde la LISTE des URLs d'un pack ; ici on garde les OCTETS
 * de chaque fichier (.tgs, .webp, .webm). Un sticker déjà affiché une fois est
 * ensuite servi depuis une URL blob: locale, sans retoucher Cloudinary.
 */

const DB = 'netfly-sticker-blobs';
const STORE = 'blobs';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface Row { url: string; at: number; blob: Blob }

let dbPromise: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'url' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }
  return dbPromise;
}

export async function readBlob(url: string): Promise<Blob | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(url);
    req.onsuccess = () => {
      const row = req.result as Row | undefined;
      resolve(row && Date.now() - row.at <= TTL_MS ? row.blob : null);
    };
    req.onerror = () => resolve(null);
  });
}

export async function writeBlob(url: string, blob: Blob): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ url, at: Date.now(), blob } as Row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

const inflight = new Map<string, Promise<Blob | null>>();

/** Cache d'abord ; sinon réseau, puis mise en cache. */
export function getStickerBlob(url: string): Promise<Blob | null> {
  if (!url || url.startsWith('blob:') || url.startsWith('data:')) return Promise.resolve(null);
  let p = inflight.get(url);
  if (!p) {
    p = (async () => {
      const cached = await readBlob(url);
      if (cached) return cached;
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const blob = await res.blob();
        void writeBlob(url, blob);
        return blob;
      } catch {
        return null;
      }
    })();
    p.finally(() => inflight.delete(url));
    inflight.set(url, p);
  }
  return p;
}

/** true si TOUS les fichiers sont en cache local (condition pour les offrir en P2P). */
export async function hasAllBlobs(urls: string[]): Promise<boolean> {
  for (const u of urls) if (!(await readBlob(u))) return false;
  return urls.length > 0;
}

const objectUrls = new Map<string, string>();

/** URL blob: locale pour un sticker, ou l'URL d'origine en attendant / en cas d'échec. */
export function useCachedSticker(url: string): string {
  const [src, setSrc] = useState(() => objectUrls.get(url) || url);
  useEffect(() => {
    let alive = true;
    const known = objectUrls.get(url);
    if (known) { setSrc(known); return; }
    setSrc(url);
    getStickerBlob(url).then((blob) => {
      if (!alive || !blob) return;
      let ou = objectUrls.get(url);
      if (!ou) { ou = URL.createObjectURL(blob); objectUrls.set(url, ou); }
      setSrc(ou);
    });
    return () => { alive = false; };
  }, [url]);
  return src;
}
