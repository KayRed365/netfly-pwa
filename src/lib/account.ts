/**
 * Comptes Netfly.
 *
 * Cote serveur, tout passe par des RPC Supabase `SECURITY DEFINER`
 * (account_signup / account_login / account_verify_totp / account_session /
 * account_set_avatar / account_logout). Les tables app_accounts, app_devices et
 * app_sessions sont en RLS SANS AUCUNE POLICY : meme avec la cle publishable,
 * le navigateur ne peut rien y lire ni ecrire directement.
 *
 * Cote navigateur, on ne garde JAMAIS le mot de passe : seulement un jeton de
 * session opaque (90 jours) et un identifiant d'appareil stable.
 *
 * 2FA : un appareil inconnu doit fournir un code TOTP a 6 chiffres
 * (Google Authenticator, Authy, etc.). Verification RFC 6238 cote serveur,
 * avec une fenetre de plus ou moins 30 s.
 */

import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';

const TOKEN_KEY = 'netfly.account.token';
const DEVICE_KEY = 'netfly.account.device';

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
  | { ok: true; user: AccountUser; otpauth?: string; totpSecret?: string }
  | { ok: false; totpRequired: true; username: string }
  | { ok: false; error: string };

/** Identifiant d'appareil : stable par navigateur, aucune donnee personnelle. */
export function deviceId(): string {
  try {
    let v = localStorage.getItem(DEVICE_KEY);
    if (!v) {
      v = (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36));
      localStorage.setItem(DEVICE_KEY, v);
    }
    return v;
  } catch {
    return 'volatile-' + Math.random().toString(36).slice(2);
  }
}

export function sessionToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(t: string | null) {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* mode prive : la session ne survivra pas au rechargement */
  }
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
  // Les RPC comptes ne figurent pas dans les types generes : cast volontaire.
  const { data, error } = await (supabase as unknown as {
    rpc: (f: string, a: Rpc) => Promise<{ data: unknown; error: unknown }>;
  }).rpc(fn, args);
  if (error) return null;
  return (data || null) as Rpc | null;
}

function toResult(d: Rpc | null): AuthResult {
  if (!d) return { ok: false, error: 'reseau' };
  if (d.ok === true) {
    setToken(String(d.token || ''));
    return {
      ok: true,
      user: {
        username: String(d.username || ''),
        avatar: (d.avatar || {}) as AccountAvatar,
      },
      otpauth: typeof d.otpauth === 'string' ? d.otpauth : undefined,
      totpSecret: typeof d.totp_secret === 'string' ? d.totp_secret : undefined,
    };
  }
  if (d.totp_required === true) {
    return { ok: false, totpRequired: true, username: String(d.username || '') };
  }
  return { ok: false, error: String(d.error || 'inconnu') };
}

export async function signup(username: string, password: string): Promise<AuthResult> {
  return toResult(
    await rpc('account_signup', {
      p_username: username,
      p_password: password,
      p_device_id: deviceId(),
    }),
  );
}

export async function login(username: string, password: string): Promise<AuthResult> {
  return toResult(
    await rpc('account_login', {
      p_username: username,
      p_password: password,
      p_device_id: deviceId(),
    }),
  );
}

export async function verifyTotp(username: string, password: string, code: string): Promise<AuthResult> {
  return toResult(
    await rpc('account_verify_totp', {
      p_username: username,
      p_password: password,
      p_device_id: deviceId(),
      p_code: code,
    }),
  );
}

/** Restaure la session au demarrage. `null` = mode invite. */
export async function restore(): Promise<AccountUser | null> {
  const t = sessionToken();
  if (!t) return null;
  const d = await rpc('account_session', { p_token: t });
  if (!d || d.ok !== true) {
    setToken(null);
    return null;
  }
  return {
    username: String(d.username || ''),
    avatar: (d.avatar || {}) as AccountAvatar,
  };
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
  if (t) await rpc('account_logout', { p_token: t });
}
