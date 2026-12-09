/**
 * Extensions par profil : Supabase <-> stockage local de l'application.
 *
 * La fenêtre native charge la PWA depuis Railway. L'écran visible est donc
 * celui de la PWA, qui dialogue avec le shell via `window.__TAURI__`.
 *
 * Modèle :
 * - La liste des dépôts (URL, nom, activé) appartient au profil et est stockée
 *   dans `app_profile_repos` via des RPC SECURITY DEFINER.
 * - Les modules vivent dans le stockage privé de l'application. `reconcile()`
 *   aligne ce stockage sur le profil : activation = préparation automatique,
 *   désactivation/suppression = nettoyage des fichiers correspondants.
 * - Dans un navigateur classique, les commandes locales restent inactives.
 */

import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { sessionToken } from '@/lib/account';
import { activeProfileId } from '@/lib/profile-storage';

export interface ExtRepo {
  url: string;
  name: string;
  note?: string;
  enabled: boolean;
  builtin: boolean;
}

export const BUILTIN_REPOS: Array<Omit<ExtRepo, 'enabled' | 'builtin'> & { defaultEnabled: boolean }> = [
  { url: 'https://raw.githubusercontent.com/ycngmn/CuxPlug/main/repo.json', name: 'CuxPlug', note: 'Anime + FR', defaultEnabled: true },
  { url: 'https://raw.githubusercontent.com/zzikozz/frenchCS/main/repo.json', name: 'frenchCS (zzikozz)', note: 'Contenu FR', defaultEnabled: true },
  { url: 'https://raw.githubusercontent.com/self-similarity/MegaRepo/builds/repo.json', name: 'MegaRepo', note: 'Catalogue étendu', defaultEnabled: false },
  { url: 'https://raw.githubusercontent.com/phisher98/cloudstream-extensions-phisher/refs/heads/builds/repo.json', name: 'Phisher', note: 'Anime + TV + Films', defaultEnabled: true },
  { url: 'https://raw.githubusercontent.com/Sushan64/NetMirror-Extension/builds/Netflix.json', name: 'NetMirror', note: 'Miroirs OTT', defaultEnabled: true },
  { url: 'https://raw.githubusercontent.com/NivinCNC/CNCVerse-Cloud-Stream-Extension/main/CNC.json', name: 'CNC Verse', note: 'OTT + Films', defaultEnabled: false },
  { url: 'https://raw.githubusercontent.com/SaurabhKaperwan/CSX/builds/CS.json', name: 'CSX', note: 'Films et séries', defaultEnabled: false },
];

const BUILTIN_URLS = new Set(BUILTIN_REPOS.map((r) => r.url));

type TauriWindow = Window & {
  __TAURI__?: {
    core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
    event?: { listen?: <T>(event: string, cb: (e: { payload: T }) => void) => Promise<() => void> };
  };
};

function tauri() {
  if (typeof window === 'undefined') return null;
  const t = (window as TauriWindow).__TAURI__;
  return t?.core?.invoke ? t : null;
}

export function nativeExtensionsAvailable(): boolean { return tauri() !== null; }

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const t = tauri();
  if (!t?.core?.invoke) throw new Error('application_locale_absente');
  return t.core.invoke<T>(cmd, args);
}

export interface InstalledPlugin {
  name: string;
  version?: string;
  language?: string;
  types: string[];
  url: string;
  repository: string;
  installedPath?: string;
  repoUrl?: string;
}

export interface InstallProgress {
  repo: string;
  name: string;
  done: number;
  total: number;
  ok: boolean;
  error?: string;
}

const LANGS = ['fr', 'en'];
const TYPES = ['Movie', 'TvSeries', 'Anime'];

export const nativeExt = {
  installed: () => invoke<InstalledPlugin[]>('repo_installed_plugins'),
  installAll: (repoUrl: string, force = false) => invoke<InstalledPlugin[]>('repo_install_all', { repoUrl, languages: LANGS, types: TYPES, force }),
  removeRepo: (repoUrl: string) => invoke<number>('repo_remove_repo', { repoUrl }),
  async onProgress(cb: (p: InstallProgress) => void): Promise<() => void> {
    const listen = tauri()?.event?.listen;
    if (!listen) return () => undefined;
    return listen<InstallProgress>('plugin-install-progress', (e) => cb(e.payload));
  },
};

type Rpc = Record<string, unknown>;

async function rpc(fn: string, args: Rpc): Promise<Rpc | null> {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await (supabase as unknown as { rpc: (f: string, a: Rpc) => Promise<{ data: unknown; error: unknown }> }).rpc(fn, args);
  if (error) return null;
  return (data || null) as Rpc | null;
}

function ctx() {
  const token = sessionToken();
  const profileId = activeProfileId();
  return token && profileId ? { p_token: token, p_profile_id: profileId } : null;
}

type StoredRepo = { url: string; name: string | null; enabled: boolean };

async function fetchStored(): Promise<StoredRepo[] | null> {
  const c = ctx();
  if (!c) return null;
  const d = await rpc('profile_repos_list', c);
  if (!d || d.ok !== true || !Array.isArray(d.items)) return null;
  return (d.items as Rpc[]).map((i) => ({ url: String(i.url || ''), name: i.name ? String(i.name) : null, enabled: i.enabled !== false }));
}

async function storeRepo(url: string, name: string, enabled: boolean): Promise<boolean> {
  const c = ctx();
  if (!c) return false;
  const d = await rpc('profile_repos_set', { ...c, p_repo_url: url, p_repo_name: name, p_enabled: enabled });
  return Boolean(d && d.ok === true);
}

async function unstoreRepo(url: string): Promise<boolean> {
  const c = ctx();
  if (!c) return false;
  const d = await rpc('profile_repos_remove', { ...c, p_repo_url: url });
  return Boolean(d && d.ok === true);
}

export async function loadProfileRepos(): Promise<ExtRepo[]> {
  const stored = await fetchStored();
  const byUrl = new Map<string, StoredRepo>((stored || []).map((s) => [s.url, s]));
  if (stored && stored.length === 0) {
    await Promise.all(BUILTIN_REPOS.map((b) => storeRepo(b.url, b.name, b.defaultEnabled)));
    BUILTIN_REPOS.forEach((b) => byUrl.set(b.url, { url: b.url, name: b.name, enabled: b.defaultEnabled }));
  }
  const builtins: ExtRepo[] = BUILTIN_REPOS.map((b) => ({ url: b.url, name: b.name, note: b.note, builtin: true, enabled: byUrl.get(b.url)?.enabled ?? b.defaultEnabled }));
  const custom: ExtRepo[] = [...byUrl.values()].filter((s) => !BUILTIN_URLS.has(s.url)).map((s) => ({ url: s.url, name: s.name || hostOf(s.url), builtin: false, enabled: s.enabled }));
  return [...builtins, ...custom];
}

function hostOf(url: string): string { try { return new URL(url).hostname; } catch { return url; } }

export function validateRepoUrl(url: string): string | null {
  const u = url.trim();
  if (!/^https?:\/\//i.test(u)) return "L'adresse doit commencer par https://";
  try {
    const parsed = new URL(u);
    if (!/\.json$/i.test(parsed.pathname)) return 'Il faut le lien direct vers le manifeste du dépôt.';
  } catch { return 'Adresse invalide.'; }
  return null;
}

export async function setRepoEnabled(repo: ExtRepo, enabled: boolean): Promise<void> {
  await storeRepo(repo.url, repo.name, enabled);
  if (!nativeExtensionsAvailable()) return;
  if (enabled) await nativeExt.installAll(repo.url);
  else await nativeExt.removeRepo(repo.url);
}

export async function addCustomRepo(url: string, name: string): Promise<{ ok: boolean; error?: string }> {
  const err = validateRepoUrl(url);
  if (err) return { ok: false, error: err };
  const clean = url.trim();
  const ok = await storeRepo(clean, name.trim() || hostOf(clean), true);
  if (!ok) return { ok: false, error: "Impossible d'enregistrer le dépôt sur ton compte." };
  if (nativeExtensionsAvailable()) {
    try { await nativeExt.installAll(clean, true); }
    catch (e) { return { ok: false, error: `Dépôt enregistré, mais sa préparation a échoué : ${String(e)}` }; }
  }
  return { ok: true };
}

export async function removeCustomRepo(repo: ExtRepo): Promise<void> {
  if (repo.builtin) return;
  await unstoreRepo(repo.url);
  if (nativeExtensionsAvailable()) await nativeExt.removeRepo(repo.url);
}

export async function reconcile(repos: ExtRepo[]): Promise<{ installed: number; removed: number }> {
  if (!nativeExtensionsAvailable()) return { installed: 0, removed: 0 };
  let removed = 0;
  for (const r of repos.filter((x) => !x.enabled)) removed += await nativeExt.removeRepo(r.url).catch(() => 0);
  for (const r of repos.filter((x) => x.enabled)) await nativeExt.installAll(r.url).catch(() => []);
  const installed = (await nativeExt.installed().catch(() => [])).length;
  return { installed, removed };
}
