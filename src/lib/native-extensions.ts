/**
 * Extensions CloudStream par profil : Supabase <-> disque natif.
 *
 * Pourquoi ce module vit dans la PWA : la fenêtre Tauri charge cette PWA
 * depuis Railway. L'écran Extensions que l'utilisateur voit réellement est
 * donc celui de la PWA, pas l'UI de démonstration du dépôt natif. La PWA ne
 * peut pas importer @tauri-apps/api (bundle web), elle passe par
 * window.__TAURI__.core.invoke, injecté grâce à `withGlobalTauri: true`, et le
 * domaine Railway est autorisé dans `capabilities.remote.urls`.
 *
 * Modèle :
 * - La liste des dépôts (URL, nom, activé) est propre au PROFIL et stockée dans
 *   app_profile_repos via les RPC SECURITY DEFINER existantes. Le navigateur ne
 *   touche jamais la table.
 * - Les fichiers .cs3 vivent sur le disque de l'appareil. `reconcile()` ne
 *   télécharge plus les centaines de plugins de chaque dépôt au démarrage :
 *   il supprime seulement les fichiers des dépôts désactivés. Les providers
 *   pertinents sont listés puis installés à la demande au premier titre recherché.
 * - Hors application native (navigateur classique), tout est inactif : on ne
 *   lit ni n'écrit rien côté disque, et l'écran affiche un message explicatif.
 */

import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { sessionToken } from '@/lib/account';
import { activeProfileId } from '@/lib/profile-storage';

/* ------------------------------------------------------------------ */
/* Dépôts intégrés                                                     */
/* ------------------------------------------------------------------ */

export interface ExtRepo {
  url: string;
  name: string;
  note?: string;
  enabled: boolean;
  builtin: boolean;
}

/** Dépôts intégrés (8) — GramFlix ajouté pour Senpai Stream côté serveur. */
export const BUILTIN_REPOS: Array<Omit<ExtRepo, 'enabled' | 'builtin'> & { defaultEnabled: boolean }> = [
  { url: 'https://raw.githubusercontent.com/tOntOnbOuLii/GramFlix/main/repo.json', name: 'GramFlix', note: 'Senpai Stream + providers FR (exécution serveur)', defaultEnabled: false },
  // MISSION 2026-12-18 : AnimeX est devenu un dépôt INDONÉSIEN (plugins.json :
  // 17 plugins, language « id » exclusivement — preuve curl) : le filtre fr/en
  // de repo_install_all le vidait → « résultat vide, non mis en cache », dépôt
  // absent de la liste. Le slot anime passe à Phisher (96 plugins, 37 en + 1 fr).
  { url: 'https://raw.githubusercontent.com/phisher98/cloudstream-extensions-phisher/refs/heads/builds/repo.json', name: 'Phisher', note: 'Anime + IPTV + Films (remplace AnimeX, devenu indonésien)', defaultEnabled: true },
  { url: 'https://raw.githubusercontent.com/zzikozz/frenchCS/main/repo.json', name: 'frenchCS (zzikozz)', note: 'Contenu FR', defaultEnabled: true },
  { url: 'https://raw.githubusercontent.com/self-similarity/MegaRepo/builds/repo.json', name: 'MegaRepo', note: 'Le plus gros', defaultEnabled: false },
  // FIX doublon (CHANTIER 12, 2026-12-18) : Phisher était listé DEUX FOIS (même
  // URL, deux entrées) — la liste des dépôts affichait 2 lignes identiques et
  // reconcile/install pouvait tourner deux fois. Entrée unique désormais.
  { url: 'https://raw.githubusercontent.com/Sushan64/NetMirror-Extension/builds/Netflix.json', name: 'NetMirror', note: 'Miroirs OTT', defaultEnabled: true },
  { url: 'https://raw.githubusercontent.com/NivinCNC/CNCVerse-Cloud-Stream-Extension/refs/heads/builds/CNC.json', name: 'CNC Verse', note: 'OTT + MovieBox (branche builds)', defaultEnabled: false },
  { url: 'https://raw.githubusercontent.com/SaurabhKaperwan/CSX/builds/CS.json', name: 'CSX', note: 'CineStream', defaultEnabled: false },
  // CHANTIER 12 (mission 19/12) : Movix — preuve CI media-proof (job
  // « search -> load -> loadLinks ») : search("Vikings") 20 résultats, load()
  // 60 épisodes, loadLinks() 11 flux DIRECTS (extractors Wiflix/Cpasmal/
  // FStream, URLs uqload master.m3u8 + mp4 Vikings.S01E01.FRENCH.720p).
  { url: 'https://raw.githubusercontent.com/blizzx4644/Movix-cloudstream/main/repo.json', name: 'Movix', note: 'Séries + films FR — 11 flux directs prouvés CI pour Vikings S1E1', defaultEnabled: true },
];

const BUILTIN_URLS = new Set(BUILTIN_REPOS.map((r) => r.url));

/**
 * CHANTIER 2 (recadrage 17/12 — « Synchronisation en échec : CuxPlug / CNC
 * Verse : error parsing repo.json ») : les dépôts intégrés AMONT ont bougé ou
 * disparu (preuves HTTP du 17/12) :
 *  - ycngmn/CuxPlug       : dépôt SUPPRIMÉ (API GitHub 404, même authentifié) ;
 *  - NivinCNC/CNCVerse…   : le manifeste CNC.json n'existe ni sur `main`
 *                           (404) ni à la racine de `master` — il vit sur la
 *                           branche `builds` (HTTP 200, 47 plugins).
 * Un profil créé avant ce déménagement garde ces URLs mortes EN BASE
 * (Supabase, par profil) : elles ressortaient comme dépôts « perso » et la
 * synchronisation échouait à chaque ouverture de l'écran Extensions.
 * MIGRATION : à chaque chargement, une URL morte stockée est remplacée par
 * l'URL vivante (état activé conservé), puis effacée. Best-effort : un
 * échec réseau retente au prochain chargement.
 */
const DEAD_BUILTIN_MIGRATIONS: ReadonlyArray<{ from: string; to: string; name: string }> = [
  {
    from: 'https://raw.githubusercontent.com/ycngmn/CuxPlug/main/repo.json',
    to: 'https://raw.githubusercontent.com/phisher98/cloudstream-extensions-phisher/refs/heads/builds/repo.json',
    name: 'Phisher',
  },
  {
    // AnimeX : les plugins sont passés en langue « id » (17/12), le filtre
    // fr/en le vide — migration vers Phisher (anime FR/EN vivant).
    from: 'https://raw.githubusercontent.com/HatsuneMikuUwU/AnimeX/master/repo.json',
    to: 'https://raw.githubusercontent.com/phisher98/cloudstream-extensions-phisher/refs/heads/builds/repo.json',
    name: 'Phisher',
  },
  {
    from: 'https://raw.githubusercontent.com/NivinCNC/CNCVerse-Cloud-Stream-Extension/main/CNC.json',
    to: 'https://raw.githubusercontent.com/NivinCNC/CNCVerse-Cloud-Stream-Extension/refs/heads/builds/CNC.json',
    name: 'CNC Verse',
  },
];

async function migrateDeadBuiltins(stored: StoredRepo[]): Promise<StoredRepo[]> {
  let list = stored;
  for (const m of DEAD_BUILTIN_MIGRATIONS) {
    const dead = list.find((s) => s.url === m.from);
    if (!dead) continue;
    if (list.some((s) => s.url === m.to)) {
      // La nouvelle URL est déjà là : on ne fait qu'effacer la morte.
      if (await unstoreRepo(m.from)) list = list.filter((s) => s.url !== m.from);
      console.info(`[extensions] dépôt intégré mort effacé : ${m.from}`);
      continue;
    }
    // L'état activé du dépôt mort suit vers l'URL vivante.
    if (await storeRepo(m.to, m.name, dead.enabled)) {
      list = list.map((s) => (s.url === m.from ? { url: m.to, name: m.name, enabled: dead.enabled } : s));
      console.info(`[extensions] dépôt intégré migré : ${m.from} -> ${m.to}`);
    }
  }
  return list;
}

/* ------------------------------------------------------------------ */
/* Accès au shell natif                                                */
/* ------------------------------------------------------------------ */

type TauriWindow = Window & {
  __TAURI__?: {
    core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
    event?: {
      listen?: <T>(event: string, cb: (e: { payload: T }) => void) => Promise<() => void>;
    };
  };
};

function tauri() {
  if (typeof window === 'undefined') return null;
  const t = (window as TauriWindow).__TAURI__;
  return t?.core?.invoke ? t : null;
}

/** Vrai uniquement dans l'EXE / l'APK, quand les commandes Rust sont joignables. */
export function nativeExtensionsAvailable(): boolean {
  return tauri() !== null;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const t = tauri();
  if (!t?.core?.invoke) throw new Error('shell_natif_absent');
  return t.core.invoke<T>(cmd, args);
}

/** Invoque une commande Rust du shell natif (ex. devtools_open).
 * Exporté pour native-bootstrap : F12, journalisation, diagnostics. */
export async function nativeInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args);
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

// Empty means all plugin languages; source preference is applied at ranking time.
const LANGS: string[] = [];
// Empty means all media categories (including live/Other); filter at ranking time.
const TYPES: string[] = [];

export const nativeExt = {
  installed: () => invoke<InstalledPlugin[]>('repo_installed_plugins'),
  // Read repository metadata without downloading every .cs3 file.
  listPlugins: (repoUrl: string) =>
    invoke<InstalledPlugin[]>('repo_list_plugins', { repoUrl, languages: LANGS, types: TYPES }),
  // Install only the providers selected for the current title. Rust keeps the
  // same four-download concurrency and repository conflict protections.
  installSelected: (repoUrl: string, selectedNames: string[]) =>
    invoke<InstalledPlugin[]>('repo_install_all', { repoUrl, languages: LANGS, types: TYPES, force: false, selectedNames }),
  installAll: (repoUrl: string, force = false) =>
    invoke<InstalledPlugin[]>('repo_install_all', { repoUrl, languages: LANGS, types: TYPES, force, selectedNames: null }),
  removeRepo: (repoUrl: string) => invoke<number>('repo_remove_repo', { repoUrl }),
  async onProgress(cb: (p: InstallProgress) => void): Promise<() => void> {
    const listen = tauri()?.event?.listen;
    if (!listen) return () => undefined;
    return listen<InstallProgress>('plugin-install-progress', (e) => cb(e.payload));
  },
};

/* ------------------------------------------------------------------ */
/* Supabase (par profil)                                               */
/* ------------------------------------------------------------------ */

type Rpc = Record<string, unknown>;

async function rpc(fn: string, args: Rpc): Promise<Rpc | null> {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await (supabase as unknown as {
    rpc: (f: string, a: Rpc) => Promise<{ data: unknown; error: unknown }>;
  }).rpc(fn, args);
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
  return (d.items as Rpc[]).map((i) => ({
    url: String(i.url || ''),
    name: i.name ? String(i.name) : null,
    enabled: i.enabled !== false,
  }));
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

/**
 * Liste des dépôts du profil actif, fusionnée avec les dépôts intégrés.
 * Un profil qui n'a encore rien enregistré reçoit les valeurs par défaut,
 * écrites une fois en base pour que ses autres appareils les retrouvent.
 */
export async function loadProfileRepos(): Promise<ExtRepo[]> {
  let stored = await fetchStored();
  // CHANTIER 2 : un profil créé avant le déménagement des dépôts intégrés
  // garde des URLs mortes en base — migration vers les URLs vivantes ici.
  if (stored && stored.length > 0) stored = await migrateDeadBuiltins(stored);

  // GramFlix still serves its manifest, but its listed .cs3 archives return
  // 404. Disable the builtin for new profiles and migrate old enabled profiles
  // before any provider selection can attempt those downloads.
  const gramFlixUrl = 'https://raw.githubusercontent.com/tOntOnbOuLii/GramFlix/main/repo.json';
  const gramFlixStored = stored?.find((repo) => repo.url === gramFlixUrl);
  if (gramFlixStored?.enabled) {
    await storeRepo(gramFlixUrl, gramFlixStored.name || 'GramFlix', false);
    if (nativeExtensionsAvailable()) {
      await nativeExt.removeRepo(gramFlixUrl).catch((error) =>
        console.warn('[extensions] nettoyage GramFlix impossible:', error)
      );
    }
    stored = stored!.map((repo) => repo.url === gramFlixUrl ? { ...repo, enabled: false } : repo);
    console.info('[extensions] GramFlix désactivé : archives .cs3 en HTTP 404');
  }

  const byUrl = new Map<string, StoredRepo>((stored || []).map((s) => [s.url, s]));

  if (stored && stored.length === 0) {
    await Promise.all(BUILTIN_REPOS.map((b) => storeRepo(b.url, b.name, b.defaultEnabled)));
    BUILTIN_REPOS.forEach((b) => byUrl.set(b.url, { url: b.url, name: b.name, enabled: b.defaultEnabled }));
  }

  const builtins: ExtRepo[] = BUILTIN_REPOS.map((b) => ({
    url: b.url,
    name: b.name,
    note: b.note,
    builtin: true,
    enabled: byUrl.get(b.url)?.enabled ?? b.defaultEnabled,
  }));
  const custom: ExtRepo[] = [...byUrl.values()]
    .filter((s) => !BUILTIN_URLS.has(s.url))
    .map((s) => ({ url: s.url, name: s.name || hostOf(s.url), builtin: false, enabled: s.enabled }));

  return [...builtins, ...custom];
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** Valide une URL de dépôt avant tout appel réseau. Renvoie un message lisible ou null. */
export function validateRepoUrl(url: string): string | null {
  const u = url.trim();
  if (!/^https?:\/\//i.test(u)) return "L'adresse doit commencer par https://";
  try {
    const parsed = new URL(u);
    if (!/\.json$/i.test(parsed.pathname)) return 'Il faut le lien direct vers le fichier repo.json.';
  } catch {
    return 'Adresse invalide.';
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Actions utilisateur                                                 */
/* ------------------------------------------------------------------ */

/** Active / désactive un dépôt : enregistre en base, sans téléchargement massif.
 * Les providers pertinents sont installés lors d'une recherche réelle. */
export async function setRepoEnabled(repo: ExtRepo, enabled: boolean): Promise<void> {
  await storeRepo(repo.url, repo.name, enabled);
  if (!nativeExtensionsAvailable()) return;
  if (enabled) {
    // No bulk download on toggle: relevant providers are installed lazily
    // when a title is searched.
    console.info(`[extensions] ${repo.name} activé — installation des providers à la demande`);
  } else {
    await nativeExt.removeRepo(repo.url);
  }
}

/** Ajoute un dépôt personnalisé et vérifie son manifeste, sans télécharger tous ses plugins. */
export async function addCustomRepo(url: string, name: string): Promise<{ ok: boolean; error?: string }> {
  const err = validateRepoUrl(url);
  if (err) return { ok: false, error: err };
  const clean = url.trim();
  const ok = await storeRepo(clean, name.trim() || hostOf(clean), true);
  if (!ok) return { ok: false, error: "Impossible d'enregistrer le dépôt sur ton compte." };
  if (nativeExtensionsAvailable()) {
    try {
      // Validate and cache the manifest only; .cs3 files are installed when
      // their providers are selected for an actual title search.
      await nativeExt.listPlugins(clean);
    } catch (e) {
      return { ok: false, error: `Dépôt enregistré, mais le manifeste est inaccessible : ${String(e)}` };
    }
  }
  return { ok: true };
}

/** Supprime un dépôt personnalisé : base + fichiers .cs3 sur le disque. */
export async function removeCustomRepo(repo: ExtRepo): Promise<void> {
  if (repo.builtin) return;
  await unstoreRepo(repo.url);
  if (nativeExtensionsAvailable()) await nativeExt.removeRepo(repo.url);
}

/** Résultat du nettoyage des dépôts désactivés ; aucun .cs3 n'est téléchargé ici. */
export interface ReconcileReport {
  installed: number;
  removed: number;
  failures: Array<{ repo: string; error: string }>;
}

/** Message d'erreur lisible : décode les rejets de l'ACL Tauri, qui arrivent
 * sous la forme « command X not allowed on window ... » ou d'objets Error. */
function readableError(e: unknown): string {
  if (e instanceof Error) return e.message;
  const s = String(e);
  return s === '[object Object]' ? JSON.stringify(e) : s;
}

/**
 * Aligne le disque de l'appareil sur la liste du profil.
 * Appelé à l'ouverture de l'écran et à chaque changement de profil.
 * Séquentiel entre dépôts (barre de progression lisible), parallèle à
 * l'intérieur d'un dépôt côté Rust (4 téléchargements simultanés).
 * CHANTIER 2 : plus aucun `.catch(() => [])` — chaque échec est collecté,
 * remonté à l'appelant et affiché à l'écran.
 */
// The profile hook and the Extensions page can request the same reconcile
// during startup. Share identical work and serialize different profile/config
// snapshots so a stale reconcile cannot race a profile switch.
let reconcileQueue: Promise<void> = Promise.resolve();
const reconcileInFlight = new Map<string, Promise<ReconcileReport>>();

export function reconcile(repos: ExtRepo[]): Promise<ReconcileReport> {
  if (!nativeExtensionsAvailable()) {
    return Promise.resolve({ installed: 0, removed: 0, failures: [] });
  }
  const key = JSON.stringify({
    profile: activeProfileId() ?? 'no-profile',
    repos: repos
      .map(({ url, name, enabled }) => ({ url, name, enabled }))
      .sort((a, b) => a.url.localeCompare(b.url)),
  });
  const existing = reconcileInFlight.get(key);
  if (existing) return existing;

  const run = reconcileQueue.then(() => reconcileNow(repos), () => reconcileNow(repos));
  reconcileInFlight.set(key, run);
  reconcileQueue = run.then(() => undefined, () => undefined);
  run.then(
    () => { if (reconcileInFlight.get(key) === run) reconcileInFlight.delete(key); },
    () => { if (reconcileInFlight.get(key) === run) reconcileInFlight.delete(key); },
  );
  return run;
}

async function reconcileNow(repos: ExtRepo[]): Promise<ReconcileReport> {
  let removed = 0;
  const failures: ReconcileReport['failures'] = [];
  for (const r of repos.filter((x) => !x.enabled)) {
    // eslint-disable-next-line no-await-in-loop
    try {
      removed += await nativeExt.removeRepo(r.url);
    } catch (e) {
      failures.push({ repo: r.name, error: readableError(e) });
    }
  }
  // Enabled repositories are NOT bulk-installed here. Their metadata is
  // fetched only when a title search needs providers; this avoids downloading
  // hundreds of unused .cs3 files during app/profile startup.
  let installedCount = 0;
  try {
    installedCount = (await nativeExt.installed()).length;
  } catch (e) {
    failures.push({ repo: 'inventaire', error: readableError(e) });
  }
  return { installed: installedCount, removed, failures };
}
