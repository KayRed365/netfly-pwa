/**
 * Sauvegarde Google Drive, chiffrée de bout en bout.
 *
 * Portée minimale : drive.appdata uniquement. Tout le contenu de sauvegarde
 * Netfly est chiffré en AES-256-GCM côté client avant l'envoi.
 *
 * Connexion :
 * - Navigateur de bureau : popup Google Identity Services.
 * - Application native (EXE/APK) et mobile : redirection pleine page. La
 *   WebView Tauri bloque les popups, et sur mobile le retour du popup n'était
 *   lu par personne (écran blanc). Le jeton revient dans l'URL
 *   (#access_token=…), `completeDriveRedirect()` le lit au démarrage puis
 *   nettoie l'URL avant que le routeur ne la voie.
 * - Le jeton vit en mémoire et en sessionStorage (il doit survivre au
 *   rechargement causé par la redirection), jamais en localStorage. Il expire
 *   au bout d'une heure, comme le jeton Google.
 */

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE_NAME = 'netfly-backup.enc';
const PBKDF2_ITER = 210_000;
const TOKEN_KEY = 'nf_drive_token';
const STATE_KEY = 'nf_drive_state';
const RETURN_KEY = 'nf_drive_return';

/**
 * redirect_uri EXACT enregistré dans Google Cloud Console (contrainte
 * "URI de redirection autorisés"). L'ancien code envoyait
 * `${location.origin}/` : dès que la PWA était ouverte depuis un autre domaine
 * (miroir Netlify/Vercel, aperçu local), Google renvoyait
 * « Erreur 400 : redirect_uri_mismatch » puis un écran blanc au retour.
 * On envoie désormais TOUJOURS cette chaîne, avec le slash final, depuis
 * n'importe quel domaine : la redirection revient sur l'application canonique.
 */
const REDIRECT_URI = 'https://netfly-pwa-temp-production.up.railway.app/';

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

/* ------------------------------------------------------------------ */
/* Jeton                                                               */
/* ------------------------------------------------------------------ */

let accessToken: string | null = null;

function loadStoredToken(): string | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const { t, exp } = JSON.parse(raw) as { t: string; exp: number };
    if (!t || Date.now() > exp) { sessionStorage.removeItem(TOKEN_KEY); return null; }
    return t;
  } catch { return null; }
}

function storeToken(token: string, expiresInSec: number) {
  accessToken = token;
  try {
    sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ t: token, exp: Date.now() + Math.max(60, expiresInSec - 60) * 1000 }));
  } catch { /* sessionStorage indisponible : le jeton reste en mémoire */ }
  try { window.dispatchEvent(new CustomEvent('netfly:drive-connected')); } catch { /* ignore */ }
}

export function driveToken(): string | null {
  if (!accessToken) accessToken = loadStoredToken();
  return accessToken;
}

function clientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '';
}
export function driveAvailable(): boolean { return Boolean(clientId()); }

/* ------------------------------------------------------------------ */
/* Redirection (EXE, APK, mobile)                                      */
/* ------------------------------------------------------------------ */

function isNativeShell(): boolean {
  try { return Boolean((window as { __TAURI__?: unknown }).__TAURI__) || new URLSearchParams(location.search).get('native') === '1'; }
  catch { return false; }
}

function isMobile(): boolean {
  try { return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent); } catch { return false; }
}

/** Vrai quand un popup ne peut pas fonctionner : WebView native ou mobile. */
export function prefersRedirect(): boolean {
  return isNativeShell() || isMobile();
}

function startRedirect(id: string) {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    sessionStorage.setItem(STATE_KEY, state);
    sessionStorage.setItem(RETURN_KEY, location.pathname + location.search);
  } catch { /* ignore */ }
  const params = new URLSearchParams({
    client_id: id,
    redirect_uri: REDIRECT_URI,
    response_type: 'token',
    scope: SCOPE,
    include_granted_scopes: 'true',
    prompt: 'consent',
    state,
  });
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

/**
 * À appeler une fois au démarrage, AVANT que le routeur ne lise l'URL.
 * Lit `#access_token=…` renvoyé par Google, vérifie le `state`, stocke le
 * jeton, puis remet l'URL d'origine. Ne lève jamais : un retour OAuth
 * corrompu ne doit jamais produire d'écran blanc.
 */
export function completeDriveRedirect(): boolean {
  try {
    const hash = location.hash.startsWith('#') ? location.hash.slice(1) : '';
    if (!hash || (!hash.includes('access_token=') && !hash.includes('error='))) return false;
    const p = new URLSearchParams(hash);
    const expected = sessionStorage.getItem(STATE_KEY);
    const back = sessionStorage.getItem(RETURN_KEY) || '/';
    sessionStorage.removeItem(STATE_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    history.replaceState(null, '', back);

    const token = p.get('access_token');
    if (p.get('error') || !token) {
      console.warn('[drive] connexion refusée', p.get('error'));
      return false;
    }
    if (!expected || p.get('state') !== expected) {
      console.warn('[drive] state OAuth invalide, jeton ignoré');
      return false;
    }
    storeToken(token, Number(p.get('expires_in') || 3600));
    console.info('[drive] connecté par redirection');
    return true;
  } catch (error) {
    console.error('[drive] lecture du retour OAuth impossible', error);
    try { history.replaceState(null, '', '/'); } catch { /* ignore */ }
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Connexion                                                           */
/* ------------------------------------------------------------------ */

export async function connectDrive(): Promise<boolean> {
  const id = clientId();
  if (!id) return false;
  if (driveToken()) return true;

  if (prefersRedirect()) {
    // La page part chez Google et revient : la promesse ne se résout JAMAIS
    // ici. Résoudre `false` affichait « Connexion refusée » pendant que Google
    // chargeait (ticket test Android #6) ; le retour passe par
    // completeDriveRedirect() au chargement suivant.
    startRedirect(id);
    return new Promise<boolean>(() => {});
  }

  await new Promise<void>((resolve, reject) => {
    if ((window as { google?: unknown }).google) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => resolve(); s.onerror = () => reject(new Error('gsi'));
    document.head.appendChild(s);
  }).catch(() => undefined);
  const oauth = (window as unknown as { google?: { accounts?: { oauth2?: { initTokenClient: (o: Record<string, unknown>) => { requestAccessToken: () => void } } } } }).google?.accounts?.oauth2;
  if (!oauth) {
    startRedirect(id);
    // La redirection prend le relais : promesse volontairement pendante.
    return new Promise<boolean>(() => {});
  }
  return new Promise<boolean>((resolve) => {
    oauth.initTokenClient({
      client_id: id, scope: SCOPE,
      callback: (resp: { access_token?: string; expires_in?: number }) => {
        if (resp.access_token) storeToken(resp.access_token, Number(resp.expires_in || 3600));
        resolve(Boolean(resp.access_token));
      },
      // Popup bloqué ou fermé : bascule sur la redirection, qui navigue — la
      // promesse reste pendante au lieu de résoudre `false` trop tôt.
      error_callback: () => { startRedirect(id); },
    }).requestAccessToken();
  });
}

export function disconnectDrive() {
  accessToken = null;
  try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

async function findFileId(): Promise<string | null> {
  const t = driveToken();
  if (!t) return null;
  const url = 'https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=files(id,name)&q=' + encodeURIComponent(`name='${FILE_NAME}'`);
  const r = await fetch(url, { headers: { Authorization: `Bearer ${t}` } });
  if (!r.ok) return null;
  return ((await r.json()) as { files?: { id: string }[] }).files?.[0]?.id || null;
}

export async function uploadBackup(data: BackupPayload, passphrase: string): Promise<boolean> {
  if (!driveToken() && !(await connectDrive())) return false;
  const blob = await encryptBackup(data, passphrase);
  const existing = await findFileId();
  const meta = existing ? { name: FILE_NAME } : { name: FILE_NAME, parents: ['appDataFolder'] };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', blob);
  const url = existing ? `https://www.googleapis.com/upload/drive/v3/files/${existing}?uploadType=multipart` : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
  const r = await fetch(url, { method: existing ? 'PATCH' : 'POST', headers: { Authorization: `Bearer ${driveToken()}` }, body: form });
  return r.ok;
}

export async function downloadBackup(passphrase: string): Promise<BackupPayload | null> {
  if (!driveToken() && !(await connectDrive())) return null;
  const id = await findFileId();
  if (!id) return null;
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { Authorization: `Bearer ${driveToken()}` } });
  return r.ok ? decryptBackup(await r.arrayBuffer(), passphrase) : null;
}
