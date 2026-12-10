// Hôtes de l'API stickers, du plus fiable au secours.
// telegram-sticker-api.onrender.com ne répond plus : l'instance vivante est -fjgc.
const ENV_BASE = (import.meta as { env?: Record<string, string> }).env?.VITE_STICKERS_API;
const HOSTS: string[] = [
  ...(ENV_BASE ? [ENV_BASE.replace(/\/$/, '')] : []),
  'https://telegram-sticker-api-fjgc.onrender.com',
  'https://telegram-sticker-api.onrender.com',
];
const HOST_KEY = 'netfly_tg_host';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DB_NAME = 'netfly-stickers';
const DB_VERSION = 2;
const STORE = 'packs';
const FAV_STORE = 'favorites';
const CACHE_PREFIX = 'netfly_tg_pack_v3_';

/** Délai maximal par hôte pour une lecture. Au-delà, on passe au suivant. */
export const STICKER_TIMEOUT_MS = 5000;
/** Le téléchargement côté serveur (récupération chez Telegram) peut être plus long. */
const DOWNLOAD_TIMEOUT_MS = 25000;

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

/** Erreur avec un message déjà lisible pour l'utilisateur. */
export class StickerApiError extends Error {}

const RENDERABLE = new Set(['webp', 'png', 'gif', 'webm', 'jpg', 'jpeg', 'tgs']);

function orderedHosts(): string[] {
  let last = '';
  try { last = localStorage.getItem(HOST_KEY) || ''; } catch { /* stockage indisponible */ }
  return last && HOSTS.includes(last) ? [last, ...HOSTS.filter((h) => h !== last)] : HOSTS;
}

function rememberHost(host: string) {
  try { localStorage.setItem(HOST_KEY, host); } catch { /* ignore */ }
}

export function normaliseName(input: string): string {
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
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'name' });
      if (!db.objectStoreNames.contains(FAV_STORE)) db.createObjectStore(FAV_STORE, { keyPath: 'name' });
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

/** Alias explicite demandé : lit uniquement le cache local, sans réseau. */
export function getStickerFromCache(packName: string): Promise<RemoteSticker[] | null> {
  return readCache(normaliseName(packName));
}

/** Traduit une erreur réseau brute en message compréhensible. */
function readable(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (err instanceof DOMException && err.name === 'AbortError') return 'Le service de stickers ne répond pas (délai dépassé).';
  if (/failed to fetch|networkerror|load failed/i.test(msg)) return 'Service de stickers injoignable pour le moment.';
  return msg;
}

async function requestOnce(url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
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

/** Essaie chaque hôte dans l'ordre, `timeoutMs` chacun ; mémorise celui qui répond. */
async function requestJson(path: string, init: RequestInit = {}, timeoutMs = STICKER_TIMEOUT_MS): Promise<unknown> {
  let lastErr: unknown = new Error('API stickers injoignable');
  for (const host of orderedHosts()) {
    try {
      const data = await requestOnce(host + path, init, timeoutMs);
      rememberHost(host);
      return data;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new StickerApiError(readable(lastErr));
}

/**
 * Récupère un pack. Cache local d'abord, puis réseau (5 s par hôte).
 * Ne lève jamais : renvoie [] en cas d'échec pour que l'UI affiche son repli.
 */
export async function fetchPack(nameInput: string, timeoutMs = STICKER_TIMEOUT_MS, force = false): Promise<RemoteSticker[]> {
  const name = normaliseName(nameInput);
  if (!name) return [];
  if (!force) {
    const cached = await readCache(name);
    if (cached) return cached;
  }
  try {
    const items = parseFiles(await requestJson(`/get/${encodeURIComponent(name)}`, {}, timeoutMs));
    if (items.length) await writeCache(name, items);
    return items;
  } catch {
    // Repli : un ancien cache expiré vaut mieux que rien.
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + name);
      const row = raw ? (JSON.parse(raw) as CachedPack) : null;
      return row?.items || [];
    } catch {
      return [];
    }
  }
}

export async function downloadPack(nameInput: string): Promise<PackDownloadResult> {
  const name = normaliseName(nameInput);
  if (!name) throw new StickerApiError('Saisis un nom de pack Telegram valide.');

  const quick = await fetchPack(name, STICKER_TIMEOUT_MS, true);
  if (quick.length) return { name, status: 'cached', items: quick };

  let data: { status?: string; pack?: { files?: unknown[] } };
  try {
    data = await requestJson('/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pack: name }),
    }, DOWNLOAD_TIMEOUT_MS) as typeof data;
  } catch (err) {
    throw err instanceof StickerApiError ? err : new StickerApiError(readable(err));
  }

  let items = parseFiles(data.pack || {});
  if (!items.length) items = await fetchPack(name, STICKER_TIMEOUT_MS, true);
  if (!items.length) throw new StickerApiError('Pack introuvable ou sans sticker affichable.');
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

/* ---------- Favoris ---------- */

export async function listFavoritePacks(): Promise<string[]> {
  const db = await openDb();
  if (!db) return [];
  const rows = await new Promise<{ name: string; at: number }[]>((resolve) => {
    const req = db.transaction(FAV_STORE, 'readonly').objectStore(FAV_STORE).getAll();
    req.onsuccess = () => resolve((req.result as { name: string; at: number }[]) || []);
    req.onerror = () => resolve([]);
  });
  db.close();
  return rows.sort((a, b) => a.at - b.at).map((r) => r.name);
}

export async function setFavoritePack(nameInput: string, on: boolean): Promise<void> {
  const name = normaliseName(nameInput);
  if (!name) return;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(FAV_STORE, 'readwrite');
    const st = tx.objectStore(FAV_STORE);
    if (on) st.put({ name, at: Date.now() });
    else st.delete(name);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
  db.close();
}

/** Click-to-install : télécharge le pack (cache local d'abord) et l'ajoute aux favoris. */
export async function installPack(nameInput: string): Promise<PackDownloadResult> {
  const name = normaliseName(nameInput);
  const cached = await readCache(name);
  const result = cached?.length ? { name, status: 'cached' as const, items: cached } : await downloadPack(name);
  await setFavoritePack(name, true);
  return result;
}

/** Retrouve le nom du pack d'après l'URL Cloudinary d'un sticker (…/telegram_stickers/<Pack>/001.webp). */
export function packNameFromUrl(url: string): string | null {
  const m = url.match(/telegram_stickers\/([^/]+)\//);
  return m ? decodeURIComponent(m[1]) : null;
}

/* ---------- Aperçus ---------- */

/** Vignette : premier sticker non animé si possible, sinon le premier (index 1). */
export async function getPackPreview(nameInput: string): Promise<RemoteSticker | null> {
  const items = await fetchPack(nameInput);
  if (!items.length) return null;
  return items.find((i) => !i.lottie && !i.video) || items[0];
}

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

/** Packs Ciné par défaut, chargés à la demande (le premier appel les télécharge côté API). */
export const CINE_PACKS: { id: string; label: string }[] = [
  { id: 'TarantinoMovie', label: 'Tarantino' },
  { id: 'BoyWhoLived', label: 'Harry Potter' },
  { id: 'ComeToTheDarkSide', label: 'Star Wars' },
  { id: 'TheBestMovie', label: 'Best Movie' },
  { id: 'TheBestMovie2', label: 'Best Movie 2' },
  { id: 'Don_Corleone', label: 'Le Parrain' },
  { id: 'Lord_Voldemort', label: 'Voldemort' },
  { id: 'TheWallStreet', label: 'Wall Street' },
  { id: 'SmeaGollum', label: 'Gollum' },
  { id: 'HisDudeness', label: 'Big Lebowski' },
  { id: 'MrPennywise', label: 'Pennywise' },
  { id: 'BobbyTurtle', label: 'Bobby' },
];
