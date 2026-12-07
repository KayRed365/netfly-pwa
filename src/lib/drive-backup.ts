/**
 * Sauvegarde Google Drive, chiffrée de bout en bout.
 *
 * Portée minimale : drive.appdata uniquement. Tout le contenu de sauvegarde
 * Netfly est chiffré en AES-256-GCM côté client avant l'envoi. Le jeton OAuth
 * reste en mémoire et n'est jamais écrit dans localStorage.
 */

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE_NAME = 'netfly-backup.enc';
const PBKDF2_ITER = 210_000;

export interface BackupPayload {
  v: 1;
  savedAt: number;
  progress?: Record<string, number>;
  subtitlePrefs?: Record<string, unknown>;
  favorites?: string[];
  downloads?: string[];
}

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Format : NFLY1 | salt(16) | iv(12) | ciphertext+tag. */
export async function encryptBackup(data: BackupPayload, passphrase: string): Promise<Blob> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data))));
  const magic = new TextEncoder().encode('NFLY1');
  const out = new Uint8Array(magic.length + salt.length + iv.length + cipher.length);
  out.set(magic, 0); out.set(salt, magic.length); out.set(iv, magic.length + salt.length); out.set(cipher, magic.length + salt.length + iv.length);
  return new Blob([out], { type: 'application/octet-stream' });
}

export async function decryptBackup(buf: ArrayBuffer, passphrase: string): Promise<BackupPayload | null> {
  try {
    const all = new Uint8Array(buf);
    if (new TextDecoder().decode(all.subarray(0, 5)) !== 'NFLY1') return null;
    const key = await deriveKey(passphrase, all.subarray(5, 21));
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(21, 33) }, key, all.subarray(33));
    return JSON.parse(new TextDecoder().decode(clear)) as BackupPayload;
  } catch { return null; }
}

let accessToken: string | null = null;
export function driveToken(): string | null { return accessToken; }

function clientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '';
}
export function driveAvailable(): boolean { return Boolean(clientId()); }

export async function connectDrive(): Promise<boolean> {
  const id = clientId();
  if (!id) return false;
  if (accessToken) return true;
  await new Promise<void>((resolve, reject) => {
    if ((window as { google?: unknown }).google) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => resolve(); s.onerror = () => reject(new Error('gsi'));
    document.head.appendChild(s);
  }).catch(() => undefined);
  const oauth = (window as unknown as { google?: { accounts?: { oauth2?: { initTokenClient: (o: Record<string, unknown>) => { requestAccessToken: () => void } } } } }).google?.accounts?.oauth2;
  if (!oauth) return false;
  return new Promise<boolean>((resolve) => {
    oauth.initTokenClient({
      client_id: id, scope: SCOPE,
      callback: (resp: { access_token?: string }) => { accessToken = resp.access_token || null; resolve(Boolean(accessToken)); },
      error_callback: () => resolve(false),
    }).requestAccessToken();
  });
}

export function disconnectDrive() { accessToken = null; }

async function findFileId(): Promise<string | null> {
  if (!accessToken) return null;
  const url = 'https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name)&q=' + encodeURIComponent(`name='${FILE_NAME}'`);
  const r = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) return null;
  return ((await r.json()) as { files?: { id: string }[] }).files?.[0]?.id || null;
}

export async function uploadBackup(data: BackupPayload, passphrase: string): Promise<boolean> {
  if (!accessToken && !(await connectDrive())) return false;
  const blob = await encryptBackup(data, passphrase);
  const existing = await findFileId();
  const meta = existing ? { name: FILE_NAME } : { name: FILE_NAME, parents: ['appDataFolder'] };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', blob);
  const url = existing ? `https://www.googleapis.com/upload/drive/v3/files/${existing}?uploadType=multipart` : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
  const r = await fetch(url, { method: existing ? 'PATCH' : 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: form });
  return r.ok;
}

export async function downloadBackup(passphrase: string): Promise<BackupPayload | null> {
  if (!accessToken && !(await connectDrive())) return null;
  const id = await findFileId();
  if (!id) return null;
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { Authorization: `Bearer ${accessToken}` } });
  return r.ok ? decryptBackup(await r.arrayBuffer(), passphrase) : null;
}
