/**
 * Sauvegarde Google Drive, chiffrée de bout en bout.
 *
 * Principes, dans l'ordre d'importance :
 *
 * 1. Portée MINIMALE : `drive.appdata` uniquement. Cette portée ne donne accès
 *    qu'à un dossier caché, propre à l'application. Netfly ne peut PAS voir,
 *    lister ni toucher les fichiers personnels de l'utilisateur. On ne demande
 *    jamais `drive.file` sur le Drive visible, ni a fortiori `drive`.
 *
 * 2. CHIFFREMENT COTE CLIENT : tout est chiffré en AES-256-GCM (WebCrypto)
 *    AVANT l'envoi. La clé est dérivée du mot de passe de l'utilisateur par
 *    PBKDF2-SHA256 (210 000 itérations, recommandation OWASP 2023) et ne quitte
 *    jamais l'appareil. Même avec le fichier, Netfly ne peut rien lire.
 *
 * 3. Le jeton OAuth reste en mémoire, jamais dans localStorage.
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

/* ---------------- Chiffrement ---------------- */

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Format du fichier : "NFLY1" | salt(16) | iv(12) | chiffré. */
export async function encryptBackup(data: BackupPayload, passphrase: string): Promise<Blob> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const body = new TextEncoder().encode(JSON.stringify(data));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, body),
  );
  const magic = new TextEncoder().encode('NFLY1');
  const out = new Uint8Array(magic.length + salt.length + iv.length + cipher.length);
  out.set(magic, 0);
  out.set(salt, magic.length);
  out.set(iv, magic.length + salt.length);
  out.set(cipher, magic.length + salt.length + iv.length);
  return new Blob([out], { type: 'application/octet-stream' });
}

export async function decryptBackup(buf: ArrayBuffer, passphrase: string): Promise<BackupPayload | null> {
  try {
    const all = new Uint8Array(buf);
    if (new TextDecoder().decode(all.subarray(0, 5)) !== 'NFLY1') return null;
    const salt = all.subarray(5, 21);
    const iv = all.subarray(21, 33);
    const cipher = all.subarray(33);
    const key = await deriveKey(passphrase, salt);
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
    return JSON.parse(new TextDecoder().decode(clear)) as BackupPayload;
  } catch {
    return null; // mauvaise phrase secrète ou fichier altéré
  }
}

/* ---------------- OAuth Google (implicite, jeton en mémoire) ---------------- */

let accessToken: string | null = null;

function clientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '';
}

export function driveAvailable(): boolean {
  return Boolean(clientId());
}

/**
 * Demande l'autorisation à Google. Charge le script officiel à la demande :
 * aucune dépendance npm, et rien n'est chargé tant que l'utilisateur n'a pas
 * cliqué sur « Sauvegarder sur Drive ».
 */
export async function connectDrive(): Promise<boolean> {
  const id = clientId();
  if (!id) return false;
  if (accessToken) return true;

  await new Promise<void>((resolve, reject) => {
    if ((window as { google?: unknown }).google) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('gsi'));
    document.head.appendChild(s);
  }).catch(() => undefined);

  const g = (window as unknown as {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (o: Record<string, unknown>) => { requestAccessToken: () => void };
        };
      };
    };
  }).google;
  const oauth = g?.accounts?.oauth2;
  if (!oauth) return false;

  return new Promise<boolean>((resolve) => {
    const client = oauth.initTokenClient({
      client_id: id,
      scope: SCOPE,
      callback: (resp: { access_token?: string }) => {
        accessToken = resp.access_token || null;
        resolve(Boolean(accessToken));
      },
      error_callback: () => resolve(false),
    });
    client.requestAccessToken();
  });
}

export function disconnectDrive() {
  accessToken = null;
}

async function findFileId(): Promise<string | null> {
  if (!accessToken) return null;
  const url =
    'https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name)&q=' +
    encodeURIComponent(`name='${FILE_NAME}'`);
  const r = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) return null;
  const j = (await r.json()) as { files?: { id: string }[] };
  return j.files?.[0]?.id || null;
}

/** Envoie la sauvegarde chiffrée dans le dossier caché de l'application. */
export async function uploadBackup(data: BackupPayload, passphrase: string): Promise<boolean> {
  if (!accessToken && !(await connectDrive())) return false;
  const blob = await encryptBackup(data, passphrase);
  const existing = await findFileId();

  const meta = existing
    ? { name: FILE_NAME }
    : { name: FILE_NAME, parents: ['appDataFolder'] };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', blob);

  const url = existing
    ? `https://www.googleapis.com/upload/drive/v3/files/${existing}?uploadType=multipart`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

  const r = await fetch(url, {
    method: existing ? 'PATCH' : 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  return r.ok;
}

/** Récupère et déchiffre la sauvegarde. `null` si absente ou phrase erronée. */
export async function downloadBackup(passphrase: string): Promise<BackupPayload | null> {
  if (!accessToken && !(await connectDrive())) return null;
  const id = await findFileId();
  if (!id) return null;
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!r.ok) return null;
  return decryptBackup(await r.arrayBuffer(), passphrase);
}
