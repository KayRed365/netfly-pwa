/**
 * Comptes Netfly.
 *
 * Les tables de comptes sont en RLS sans policy. Le navigateur utilise
 * uniquement les RPC SECURITY DEFINER et ne conserve qu'un jeton opaque.
 */

import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';

const TOKEN_KEY = 'netfly.account.token';
const DEVICE_KEY = 'netfly.account.device';
/** Miroir local du dernier utilisateur connu (avatar inclus).
 * Sert d'affichage instantané au démarrage (avant la réponse Supabase) et de
 * persistance hors ligne : l'avatar choisi reste visible après un redémarrage
 * sans réseau, en attendant que restore() rafraîchisse depuis la base. */
const USER_CACHE_KEY = 'netfly.account.user';

export interface AccountAvatar {
  kind?: string;
  id?: string;
  url?: string;
  name?: string;
  show?: string;
}

export interface AccountUser {
  username: string;
  avatar: AccountAvatar;
}

export type AuthResult =
  | { ok: true; user: AccountUser; otpauth?: string; totpSecret?: string; enrolmentPending?: boolean }
  | { ok: false; totpRequired: true; username: string }
  | { ok: false; error: string };

export function deviceId(): string {
  try {
    let v = localStorage.getItem(DEVICE_KEY);
    if (!v) {
      v = crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(DEVICE_KEY, v);
    }
    return v;
  } catch {
    return 'volatile-' + Math.random().toString(36).slice(2);
  }
}

export function sessionToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

/** Dernier utilisateur connu en local (null si absent/corrompu). */
export function cachedUser(): AccountUser | null {
  try {
    const raw = localStorage.getItem(USER_CACHE_KEY);
    if (!raw) return null;
    const u = JSON.parse(raw) as AccountUser;
    return u && typeof u.username === 'string' ? u : null;
  } catch { return null; }
}

/** Mémorise (ou efface) le miroir local du compte. Ne lève jamais. */
export function rememberUser(user: AccountUser | null): void {
  try {
    if (user) localStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_CACHE_KEY);
  } catch { /* stockage indisponible */ }
}

function setToken(t: string | null) {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* session volatile */ }
}

const ERRORS: Record<string, string> = {
  pseudo_invalide: 'Pseudo invalide : 3 à 24 caractères, lettres, chiffres, _ . -',
  mot_de_passe_trop_court: 'Mot de passe trop court : 8 caractères minimum.',
  pseudo_pris: 'Ce pseudo est déjà utilisé.',
  identifiants_invalides: 'Pseudo ou mot de passe incorrect.',
  code_invalide: 'Code à 6 chiffres incorrect ou expiré.',
  appareil_manquant: 'Appareil non identifié.',
  session_invalide: 'Session expirée, reconnecte-toi.',
};

export function humanError(code: string): string {
  return ERRORS[code] || 'Une erreur est survenue. Réessaie.';
}

type Rpc = Record<string, unknown>;

async function rpc(fn: string, args: Rpc): Promise<Rpc | null> {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await (supabase as unknown as {
    rpc: (f: string, a: Rpc) => Promise<{ data: unknown; error: unknown }>;
  }).rpc(fn, args);
  if (error) return null;
  return (data || null) as Rpc | null;
}

function userOf(d: Rpc): AccountUser {
  return {
    username: String(d.username || ''),
    avatar: (d.avatar || {}) as AccountAvatar,
  };
}

function toResult(d: Rpc | null): AuthResult {
  if (!d) return { ok: false, error: 'reseau' };
  if (d.ok === true) {
    const pending = d.totp_confirmed === false || typeof d.totp_secret === 'string';
    // Le jeton d'enrolement est sauvegardé pour account_confirm_totp, mais le
    // compte ne devient PAS actif dans l'UI avant validation du premier code.
    setToken(String(d.token || sessionToken() || ''));
    const user = userOf(d);
    // Persistance locale : l'avatar et le pseudo survivent au redémarrage.
    if (!pending) rememberUser(user);
    return {
      ok: true,
      user,
      otpauth: typeof d.otpauth === 'string' ? d.otpauth : undefined,
      totpSecret: typeof d.totp_secret === 'string' ? d.totp_secret : undefined,
      enrolmentPending: pending,
    };
  }
  if (d.totp_required === true) {
    return { ok: false, totpRequired: true, username: String(d.username || '') };
  }
  return { ok: false, error: String(d.error || 'inconnu') };
}

export async function signup(username: string, password: string): Promise<AuthResult> {
  return toResult(await rpc('account_signup', {
    p_username: username,
    p_password: password,
    p_device_id: deviceId(),
  }));
}

export async function login(username: string, password: string): Promise<AuthResult> {
  return toResult(await rpc('account_login', {
    p_username: username,
    p_password: password,
    p_device_id: deviceId(),
  }));
}

export async function verifyTotp(username: string, password: string, code: string): Promise<AuthResult> {
  return toResult(await rpc('account_verify_totp', {
    p_username: username,
    p_password: password,
    p_device_id: deviceId(),
    p_code: code,
  }));
}

/** Confirme le tout premier code après affichage du QR. */
export async function confirmTotp(code: string): Promise<AuthResult> {
  const token = sessionToken();
  if (!token) return { ok: false, error: 'session_invalide' };
  return toResult(await rpc('account_confirm_totp', { p_token: token, p_code: code }));
}

export async function restore(): Promise<AccountUser | null> {
  const t = sessionToken();
  if (!t) { rememberUser(null); return null; }
  const d = await rpc('account_session', { p_token: t });
  if (!d || d.ok !== true || d.totp_confirmed === false) {
    // Une session d'enrolement ne doit jamais contourner le QR au rechargement.
    if (!d || d.ok !== true) { setToken(null); rememberUser(null); }
    return null;
  }
  const user = userOf(d);
  rememberUser(user);
  return user;
}

export async function setAvatar(avatar: AccountAvatar): Promise<boolean> {
  const t = sessionToken();
  if (!t) return false;
  const d = await rpc('account_set_avatar', { p_token: t, p_avatar: avatar });
  return Boolean(d && d.ok === true);
}

export async function logout(): Promise<void> {
  const t = sessionToken();
  setToken(null);
  rememberUser(null);
  if (t) await rpc('account_logout', { p_token: t });
}
