/**
 * Profils Netfly (style Netflix) : 5 par compte, PIN a 4 chiffres, mode Enfant,
 * verrouillage de titres par PIN parent et reglages par profil.
 *
 * Tout passe par des RPC Supabase SECURITY DEFINER (profile_list, profile_upsert,
 * profile_delete, profile_unlock, profile_save_settings, parent_pin_set,
 * parent_pin_check, title_lock_set, title_locks). Les tables app_profiles et
 * app_title_locks sont en RLS sans policy : le navigateur n'y touche jamais.
 * Les PIN sont haches en bcrypt cote serveur, 5 essais rates = 5 min de blocage.
 */

import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { sessionToken, type AccountAvatar } from '@/lib/account';

export type AgeRating = 7 | 10 | 12 | 13 | 16 | 18;

export interface ProfileSettings {
  // Lecture
  autoplayNext?: boolean;
  autoSkipIntro?: boolean;
  autoSkipOutro?: boolean;
  defaultQuality?: 'auto' | '1080' | '720' | '480';
  dataSaver?: boolean;
  // Audio & sous-titres
  audioLang?: 'vf' | 'vostfr' | 'vo';
  subLang?: 'off' | 'fr' | 'en';
  subSize?: number;
  subColor?: string;
  subBg?: number;
  subFont?: string;
  // Telechargements
  downloadQuality?: 'standard' | 'high';
  wifiOnly?: boolean;
  // Confidentialite
  saveHistory?: boolean;
  showInParty?: boolean;
  analytics?: boolean;
}

export const DEFAULT_SETTINGS: Required<ProfileSettings> = {
  autoplayNext: true,
  autoSkipIntro: false,
  autoSkipOutro: false,
  defaultQuality: 'auto',
  dataSaver: false,
  audioLang: 'vf',
  subLang: 'off',
  subSize: 100,
  subColor: '#ffffff',
  subBg: 45,
  subFont: 'Inter',
  downloadQuality: 'standard',
  wifiOnly: true,
  saveHistory: true,
  showInParty: true,
  analytics: false,
};

export interface Profile {
  id: string;
  name: string;
  avatar: AccountAvatar;
  is_kid: boolean;
  max_age: AgeRating;
  has_pin: boolean;
  settings: ProfileSettings;
  position: number;
}

export interface ProfileList {
  profiles: Profile[];
  hasParentPin: boolean;
  max: number;
}

type Rpc = Record<string, unknown>;
export type Res<T = Rpc> = { ok: true; data: T } | { ok: false; error: string };

async function rpc(fn: string, args: Rpc): Promise<Rpc | null> {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await (supabase as unknown as {
    rpc: (f: string, a: Rpc) => Promise<{ data: unknown; error: unknown }>;
  }).rpc(fn, args);
  if (error) return null;
  return (data || null) as Rpc | null;
}

function wrap<T>(d: Rpc | null, pick: (d: Rpc) => T): Res<T> {
  if (!d) return { ok: false, error: 'reseau' };
  if (d.ok === true) return { ok: true, data: pick(d) };
  return { ok: false, error: String(d.error || 'inconnu') };
}

const ERR: Record<string, string> = {
  session_invalide: 'Session expirée, reconnecte-toi.',
  pin_parent_invalide: 'PIN parent incorrect.',
  pin_parent_requis: 'Définis d\'abord un PIN parent dans Paramètres.',
  pin_invalide: 'PIN incorrect (4 chiffres).',
  pin_bloque: 'Trop d\'essais. Réessaie dans 5 minutes.',
  limite_profils: 'Maximum 5 profils par compte.',
  dernier_profil: 'Impossible de supprimer le dernier profil.',
  nom_invalide: 'Nom de profil : 1 à 20 caractères.',
  identifiants_invalides: 'Mot de passe du compte incorrect.',
  profil_introuvable: 'Profil introuvable.',
  reglages_invalides: 'Réglages invalides.',
  reseau: 'Connexion impossible. Réessaie.',
};
export const profileError = (c: string) => ERR[c] || 'Une erreur est survenue.';

const tok = () => sessionToken() || '';

export async function listProfiles(): Promise<Res<ProfileList>> {
  return wrap(await rpc('profile_list', { p_token: tok() }), (d) => ({
    profiles: (d.profiles || []) as Profile[],
    hasParentPin: Boolean(d.has_parent_pin),
    max: Number(d.max || 5),
  }));
}

export interface ProfileInput {
  id?: string | null;
  name: string;
  avatar?: AccountAvatar;
  isKid?: boolean;
  maxAge?: AgeRating;
  pin?: string;
  clearPin?: boolean;
}

export async function saveProfile(p: ProfileInput, parentPin?: string): Promise<Res<Profile>> {
  return wrap(
    await rpc('profile_upsert', {
      p_token: tok(),
      p_profile_id: p.id ?? null,
      p_name: p.name,
      p_avatar: p.avatar ?? null,
      p_is_kid: p.isKid ?? null,
      p_max_age: p.maxAge ?? null,
      p_pin: p.pin ?? null,
      p_clear_pin: p.clearPin ?? false,
      p_parent_pin: parentPin ?? null,
    }),
    (d) => d.profile as Profile,
  );
}

export async function deleteProfile(id: string, parentPin?: string): Promise<Res<true>> {
  return wrap(await rpc('profile_delete', { p_token: tok(), p_profile_id: id, p_parent_pin: parentPin ?? null }), () => true as const);
}

export async function unlockProfile(id: string, pin?: string): Promise<Res<Profile>> {
  return wrap(await rpc('profile_unlock', { p_token: tok(), p_profile_id: id, p_pin: pin ?? null }), (d) => d.profile as Profile);
}

export async function saveSettings(id: string, settings: ProfileSettings): Promise<Res<true>> {
  return wrap(await rpc('profile_save_settings', { p_token: tok(), p_profile_id: id, p_settings: settings }), () => true as const);
}

export async function setParentPin(password: string, pin: string): Promise<Res<boolean>> {
  return wrap(await rpc('parent_pin_set', { p_token: tok(), p_password: password, p_pin: pin }), (d) => Boolean(d.has_parent_pin));
}

export async function checkParentPin(pin: string): Promise<boolean> {
  const d = await rpc('parent_pin_check', { p_token: tok(), p_pin: pin });
  return Boolean(d && d.ok === true);
}

export async function setTitleLock(key: string, name: string, locked: boolean, parentPin: string): Promise<Res<true>> {
  return wrap(await rpc('title_lock_set', { p_token: tok(), p_title_key: key, p_title_name: name, p_locked: locked, p_parent_pin: parentPin }), () => true as const);
}

export async function listTitleLocks(): Promise<Res<{ key: string; name: string }[]>> {
  return wrap(await rpc('title_locks', { p_token: tok() }), (d) => (d.locks || []) as { key: string; name: string }[]);
}

/* ------------------------------------------------------------------ */
/* Profil actif (par appareil)                                         */
/* ------------------------------------------------------------------ */

const ACTIVE_KEY = 'netfly.profile.active';

export function readActive(): Profile | null {
  try {
    const raw = sessionStorage.getItem(ACTIVE_KEY) || localStorage.getItem(ACTIVE_KEY);
    return raw ? (JSON.parse(raw) as Profile) : null;
  } catch {
    return null;
  }
}

/** Un profil protege par PIN ne survit qu'a l'onglet (sessionStorage). */
export function writeActive(p: Profile | null) {
  try {
    localStorage.removeItem(ACTIVE_KEY);
    sessionStorage.removeItem(ACTIVE_KEY);
    if (!p) return;
    const raw = JSON.stringify(p);
    if (p.has_pin) sessionStorage.setItem(ACTIVE_KEY, raw);
    else localStorage.setItem(ACTIVE_KEY, raw);
  } catch {
    /* mode prive */
  }
}

export function settingsOf(p: Profile | null): Required<ProfileSettings> {
  return { ...DEFAULT_SETTINGS, ...(p?.settings || {}) };
}

/* ------------------------------------------------------------------ */
/* Filtrage par age (mode Enfant)                                      */
/* ------------------------------------------------------------------ */

/** Mapping large des classifications IMDb (pays:valeur) vers age. */
const CERT_LABELS: Record<string, number> = {
  G: 0, U: 0, TP: 0, ALL: 0, AL: 0, A: 0, L: 0, T: 0, TE: 0, AA: 0,
  PG: 10, M: 12, MA: 15, 'M/12': 12,
  'PG-13': 13, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7, 'TV-PG': 10, 'TV-14': 14,
  R: 17, 'TV-MA': 18, 'NC-17': 18, X: 18, XXX: 18,
  '12A': 12, '15A': 15, '16+': 16, '18+': 18,
};

export function ageOf(rating?: string | number | null): number {
  if (rating === null || rating === undefined || rating === '') return 18;
  if (typeof rating === 'number') return rating;
  const r = String(rating).toUpperCase().trim();
  const val = r.includes(':') ? r.split(':').pop() || r : r;
  const clean = val.replace(/\s+/g, '').replace(/^TV-/, 'TV-');
  if (clean in CERT_LABELS) return CERT_LABELS[clean];
  const n = parseInt(clean.replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) ? n : 18;
}

/**
 * Certifications IMDb : ["AR:13","AU:M","AT:12"]. On ignore les valeurs non
 * parsables et on garde l'age minimal credible. Inconnu complet = 18.
 */
export function ageFromCertifications(certs?: string[] | null): number {
  if (!certs?.length) return 18;
  const ages = certs
    .map((c) => ageOf(c))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 21);
  return ages.length ? Math.min(...ages) : 18;
}

export function allowedFor(p: Profile | null, rating?: string | number | null): boolean {
  if (!p || !p.is_kid) return true;
  return ageOf(rating) <= p.max_age;
}
