const BASE = 'https://telegram-sticker-api.onrender.com';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DB_NAME = 'netfly-stickers';
const DB_VERSION = 1;
const STORE = 'packs';
const CACHE_PREFIX = 'netfly_tg_pack_v3_';

export interface RemoteSticker {
  url: string;
  ext: string;
  video: boolean;
  lottie: boolean;
}

interface CachedPack {
  name: string;
  at: number;
  items: RemoteSticker[];
}

export interface PackDownloadResult {
  name: string;
  status: 'cached' | 'downloaded';
  items: RemoteSticker[];
}

const RENDERABLE = new Set(['webp', 'png', 'gif', 'webm', 'jpg', 'jpeg', 'tgs']);

function normaliseName(input: string): string {
  const value = input.trim();
  const match = value.match(/(?:t\.me|telegram\.me)\/addstickers\/([^/?#]+)/i);
  return decodeURIComponent(match?.[1] || value).replace(/[^a-zA-Z0-9_]/g, '');
}

function parseFiles(data: unknown): RemoteSticker[] {
  const files = Array.isArray((data as { files?: unknown[] })?.files)
    ? (data as { files: unknown[] }).files
    : [];
  return files
    .map((raw) => {
      const file = raw as { url?: string; extension?: string; is_video?: boolean };
      const ext = String(file.extension || file.url?.split('.').pop()?.split('?')[0] || '').toLowerCase();
      return {
        url: String(file.url || ''),
        ext,
        video: ext === 'webm' || !!file.is_video,
        lottie: ext === 'tgs',
      };
    })
    .filter((item) => item.url && RENDERABLE.has(item.ext));
}

function openDb(): Promise<IDBDatabase | null> {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'name' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function readCache(name: string): Promise<RemoteSticker[] | null> {
  const db = await openDb();
  if (db) {
    const row = await new Promise<CachedPack | null>((resolve) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(name);
      req.onsuccess = () => resolve((req.result as CachedPack) || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    if (row?.items?.length && Date.now() - row.at <= TTL_MS) return row.items;
  }

  try {
    const raw = localStorage.getItem(CACHE_PREFIX + name);
    if (!raw) return null;
    const row = JSON.parse(raw) as CachedPack;
    return row.items?.length && Date.now() - row.at <= TTL_MS ? row.items : null;
  } catch {
    return null;
  }
}

async function writeCache(name: string, items: RemoteSticker[]): Promise<void> {
  const row: CachedPack = { name, at: Date.now(), items };
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
    db.close();
  }
  try { localStorage.setItem(CACHE_PREFIX + name, JSON.stringify(row)); } catch { /* IndexedDB reste prioritaire */ }
}

async function requestJson(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(String((data as { message?: string; error?: string }).message || (data as { error?: string }).error || `HTTP ${res.status}`));
    return data;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Récupère un pack. Cache local d'abord (IndexedDB puis localStorage), réseau ensuite.
 * Un échec réseau isolé est réessayé une fois : c'est ce qui provoquait le faux
 * « Pack indisponible » alors que le pack existait bien côté API.
 */
export async function fetchPack(nameInput: string, timeoutMs = 15000, force = false): Promise<RemoteSticker[]> {
  const name = normaliseName(nameInput);
  if (!name) return [];
  if (!force) {
    const cached = await readCache(name);
    if (cached) return cached;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const data = await requestJson(`${BASE}/get/${encodeURIComponent(name)}`, {}, timeoutMs);
      const items = parseFiles(data);
      if (items.length) {
        await writeCache(name, items);
        return items;
      }
      return [];
    } catch {
      if (attempt === 0) await new Promise((r) => setTimeout(r, 900));
    }
  }
  return [];
}

export async function downloadPack(nameInput: string): Promise<PackDownloadResult> {
  const name = normaliseName(nameInput);
  if (!name) throw new Error('Saisis un nom de pack Telegram valide.');

  // Le pack est peut-être déjà prêt côté API : on évite un /download de 90 s pour rien.
  const quick = await fetchPack(name, 12000, true);
  if (quick.length) return { name, status: 'cached', items: quick };

  const data = await requestJson(`${BASE}/download`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pack: name }),
  }, 90000) as { status?: string; pack?: { files?: unknown[] } };

  let items = parseFiles(data.pack || {});
  if (!items.length) items = await fetchPack(name, 30000, true);
  if (!items.length) throw new Error('Ce pack ne contient aucun sticker affichable.');
  await writeCache(name, items);
  return { name, status: data.status === 'cached' ? 'cached' : 'downloaded', items };
}

export async function listSavedPackNames(): Promise<string[]> {
  const db = await openDb();
  if (!db) return [];
  const rows = await new Promise<CachedPack[]>((resolve) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result as CachedPack[]) || []);
    req.onerror = () => resolve([]);
  });
  db.close();
  return rows.filter((row) => row.items?.length).sort((a, b) => b.at - a.at).map((row) => row.name);
}

/**
 * Vignette d'aperçu d'un pack : la première image non animée si possible
 * (webp/png instantanés), sinon le premier sticker. Sert de libellé visuel
 * aux onglets à la place du simple nom texte.
 */
export async function getPackPreview(nameInput: string): Promise<RemoteSticker | null> {
  const items = await fetchPack(nameInput);
  if (!items.length) return null;
  return items.find((i) => !i.lottie && !i.video) || items[0];
}

/** Précharge les vignettes de plusieurs packs en parallèle (cache compris). */
export async function prefetchPreviews(names: string[]): Promise<Record<string, RemoteSticker | null>> {
  const entries = await Promise.all(
    names.map(async (n) => [n, await getPackPreview(n)] as const)
  );
  return Object.fromEntries(entries);
}

export const TELEGRAM_PACKS: { id: string; label: string }[] = [
  { id: 'ChilledCat', label: 'Chilled Cat' },
  { id: 'Pusheen', label: 'Pusheen' },
  { id: 'Peach_and_Goma', label: 'Peach & Goma' },
  { id: 'Capoo_Bugcat', label: 'Bugcat Capoo' },
];
