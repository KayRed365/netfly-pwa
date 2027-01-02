/**
 * Sources plugins .cs3 exécutées côté serveur (QA 2026-12, CHANTIER 4).
 *
 * Sur le web un plugin CloudStream ne peut pas tourner dans le navigateur :
 * la chaîne complète (dépôt -> plugin -> search -> load -> loadLinks) est
 * exécutée par le résolveur JVM (Railway) via le BFF :
 *   1. GET /plugin-search?repo=<url>&title=<titre>   — search de chaque plugin
 *      du dépôt activé (Senpai Stream prioritaire), flux .m3u8/.mp4 déjà
 *      présents dans les résultats renvoyés comme sources directes (IPTV) ;
 *   2. GET /plugin-load?plugin=<cs3>&data=<url>      — fiche + épisodes réels ;
 *   3. GET /plugin-links?plugin=<cs3>&data=<épisode> — flux du plugin.
 *
 * Zéro mock : chaque étape est une vraie exécution serveur du plugin.
 *
 * P0-2 (mission régression 19/12) : CASCADE RÉELLE. L'ancienne version
 * attendait le `Promise.allSettled` des 4 dépôts (jusqu'à 3-5 min) avant
 * d'append le moindre plugin au menu Sources — l'utilisateur voyait « 1 source
 * (1 directe) » pendant des minutes. Désormais chaque source est livrée AU FIL
 * DE L'EAU via `onSource` dès qu'un dépôt la produit, et l'état de chaque
 * dépôt (recherche / liens / terminé / échec) est remonté via `onRepoState`
 * pour le compteur live « Sources en cours : X/Y plugins ».
 */

export interface PluginSource {
  url: string;
  hoster: string;
  lang?: string;
  quality?: string;
  type: 'hls' | 'mp4' | 'embed';
  direct: boolean;
  /** Nom du plugin d'origine (Senpai-StreamGF, NebryxGF, IPTVPlayer, …). */
  provider: string;
  /** P0-REG (mission 19/12) : referer exigé par l'hébergeur pour cette source.
   * Mesuré réel (curl 19/12, Vikings S01E02) : sans lui, la famille
   * Dood/Wiflix répond 403 ou 302 vers une playlist « taunt/promo » (piège
   * anti-hotlink). Le résolveur renvoie ce champ par source ; repli =
   * l'origine de la page de provenance (ex. movix.ninja). Le lecteur
   * l'utilise pour router le flux par le relais même-origine (/vstream) —
   * un navigateur ne peut pas forger un Referer arbitraire. */
  referer?: string;
}

export type PluginRepoState = 'search' | 'links' | 'done' | 'fail';

export interface PluginRepoProgress {
  repo: string;
  state: PluginRepoState;
}

export interface PluginSearchProgress {
  repo: string;
  queried: number;
  total: number;
  page: number;
  responded: number;
  failed: number;
  candidates: number;
  matched: number;
  loadsAttempted: number;
  loadsSucceeded: number;
  linksAttempted: number;
  linksSucceeded: number;
  directSources: number;
}

interface PluginSearchResult { name?: string; url?: string }
interface PluginSearchResponse {
  ok?: boolean;
  nextOffset?: number | null;
  pluginCount?: number;
  plugins?: Array<{ plugin?: string; pluginUrl?: string; ok?: boolean; results?: PluginSearchResult[] }>;
  sources?: Array<{ url?: string; hoster?: string; type?: string; direct?: boolean }>;
}
interface PluginLoadResponse {
  ok?: boolean;
  kind?: string;
  episodes?: Array<{ season?: string | number; episode?: string | number; data?: string }>;
  playableData?: string;
}
interface PluginLinksResponse {
  ok?: boolean;
  sources?: Array<{ url?: string; type?: string; quality?: string; lang?: string; referer?: string }>;
  sourceCount?: number;
}

function norm(s: string): string {
  return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Origine https d'une URL quelconque (peut contenir |ep=N — on coupe avant). */
function originOf(raw: string): string | null {
  try { const u = new URL(String(raw || '').split('|')[0]); return /^https?:$/.test(u.protocol) ? u.origin : null; } catch { return null; }
}

function isDirectUrl(u: string): boolean { return /^https?:\/\/[^\s"']+\.(m3u8|mp4)(\?[^\s"']*)?$/i.test(u); }

const qs = (o: Record<string, string | number | undefined>) =>
  Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

async function getJson<T>(path: string, ms: number): Promise<T | null> {
  try {
    const r = await fetch(path, { signal: AbortSignal.timeout(ms) });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch { return null; }
}

/** Résultat plugin dont le nom correspond au titre (normalisé, sous-chaîne). */
function matchResult(results: PluginSearchResult[], titleNorm: string): PluginSearchResult | null {
  for (const r of results || []) {
    const n = norm(String(r?.name || ''));
    if (n && titleNorm && (n.includes(titleNorm) || titleNorm.includes(n))) return r;
  }
  return null;
}

/** Épisode demandé (saison/épisode) dans la liste renvoyée par /plugin-load. */
export function pickEpisode(episodes: Array<{ season?: string | number; episode?: string | number; data?: string }>, season?: number, episode?: number): string | null {
  const list = episodes || [];
  // Une demande explicite SxEy doit correspondre EXACTEMENT. Ne jamais
  // retomber sur le premier épisode : cela peut lancer un mauvais contenu.
  if (season != null && episode != null) {
    const hit = list.find((e) => Number(e.season) === Number(season) && Number(e.episode) === Number(episode));
    return hit?.data || null;
  }
  if (episode != null) {
    const hit = list.find((e) => Number(e.episode) === Number(episode));
    return hit?.data || null;
  }
  // Sans numéro d'épisode, aucun choix arbitraire n'est sûr.
  return null;
}

/** Ordre de mission (QA 2026-12) : Senpai Stream (GramFlix) d'abord, Movix
 * ensuite (11 flux directs prouvés CI pour Vikings S1E1), Phisher (anime +
 * IPTV) en troisième, puis l'ordre des dépôts activés. */
function repoPriority(url: string): number {
  const u = String(url || '').toLowerCase();
  if (u.includes('gramflix')) return 0;
  if (u.includes('movix')) return 1;
  if (u.includes('phisher')) return 2;
  return 3;
}

/** Budgets P57 P0-1 (26/12) : plafonds serveur réduits (search 25 s, load 35 s,
 * links 40 s — logs « [plugin] timeout » Railway). Les budgets client doivent
 * rester LÉGÈREMENT au-dessus (réseau) : un dépôt qui pend n'occupe plus la
 * cascade plusieurs minutes et le cache 24 h rend la réouverture instantanée. */
const SEARCH_TIMEOUT_MS = 6_000;
const LOAD_TIMEOUT_MS = 6_000;
const LINKS_TIMEOUT_MS = 6_000;

/* ============================================================================
 * P57 P0-1 — CACHE PERSISTANT CLIENT 24 h + AUTO-GUÉRISON
 * La cascade temps réel (P0-2 5.6) ne vivait QUE dans le registre module
 * (TTL 5 min, perdu au reload de la page) : chaque nouvelle session rejouait
 * toute la résolution. Désormais une cascade FINIE avec ≥ 1 source est
 * persistée dans localStorage (`netfly_plugin_cache_v1`, TTL 24 h) — la
 * réouverture d'un épisode replie TOUTES les sources en < 50 ms (mesure
 * ci-dessous), sans un seul appel réseau.
 * Auto-guérison : si TOUTES les sources repliées du cache sont déjà connues
 * mortes (marques source-meta : sonde 4xx/410), le cache est jugé pourri —
 * il est supprimé et une cascade fraîche repart (les jetons ont expiré).
 * ========================================================================== */
const CACHE_LS_KEY = 'netfly_plugin_cache_v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface CachedEntry {
  at: number;
  sources: PluginSource[];
  states: Record<string, string>;
}

function cacheReadAll(): Record<string, CachedEntry> {
  try {
    const raw = localStorage.getItem(CACHE_LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedEntry>;
    const now = Date.now();
    const out: Record<string, CachedEntry> = {};
    for (const [k, e] of Object.entries(parsed || {})) {
      if (e && typeof e.at === 'number' && Array.isArray(e.sources) && now - e.at < CACHE_TTL_MS) out[k] = e;
    }
    return out;
  } catch { return {}; }
}

function cacheWrite(key: string, entry: CachedEntry) {
  try {
    const all = cacheReadAll();
    all[key] = entry;
    // Garde-fou taille : au-delà de 60 entrées, on purge les plus vieilles.
    const keys = Object.keys(all);
    if (keys.length > 60) {
      keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0));
      for (const k of keys.slice(0, keys.length - 60)) delete all[k];
    }
    localStorage.setItem(CACHE_LS_KEY, JSON.stringify(all));
  } catch { /* quota localStorage : le cache mémoire seul reste actif */ }
}

function cacheDeleteKey(key: string) {
  try {
    const all = cacheReadAll();
    if (all[key]) { delete all[key]; localStorage.setItem(CACHE_LS_KEY, JSON.stringify(all)); }
  } catch { /* ignore */ }
}

// Auto-guérison : une source repliée du cache déjà marquée « vérifiée morte »
// par les sondes source-meta (4xx/410 mesuré) est un jeton expiré — la marque
// vit dans source-meta pour la session ; l'import est paresseux (aucun cycle :
// source-meta n'importe pas plugin-sources).
async function allCachedDead(sources: PluginSource[]): Promise<boolean> {
  if (!sources.length) return false;
  try {
    const { isVerifiedDead } = await import('@/lib/source-meta');
    return sources.every((s) => s.direct && isVerifiedDead(s.url));
  } catch { return false; }
}

// Pool partagé de résolution load()->links : les dépôts ne créent pas chacun
// leur propre pool. Les recherches de tous les plugins peuvent continuer à
// paginer pendant que ce pool résout les candidats, sans tempête de requêtes.
const PLUGIN_CHAIN_CONCURRENCY = 8;
const pluginChainQueue: Array<() => void> = [];
let activePluginChains = 0;

function pumpPluginChains() {
  while (activePluginChains < PLUGIN_CHAIN_CONCURRENCY && pluginChainQueue.length) {
    const start = pluginChainQueue.shift();
    if (start) start();
  }
}

function schedulePluginChain(task: () => Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    pluginChainQueue.push(() => {
      activePluginChains++;
      void task().catch((e) => {
        console.log(`[plugin-sources] chaîne plugin échec : ${String(e).slice(0, 90)}`);
      }).finally(() => {
        activePluginChains = Math.max(0, activePluginChains - 1);
        resolve();
        pumpPluginChains();
      });
    });
    pumpPluginChains();
  });
}

/** Chaîne plugin complète pour UN dépôt (search -> load -> loadLinks).
 * Chaque source produite appelle `add` IMMÉDIATEMENT (cascade P0-2). La
 * pagination search continue pendant les résolutions load->links, confiées
 * au pool global partagé de 8 tâches défini juste au-dessus. */
async function pluginSourcesForRepo(
  repo: string,
  titleNorm: string,
  opts: { title: string; season?: number; episode?: number },
  add: (s: PluginSource) => void,
  onState: (state: PluginRepoState) => void,
  onProgress: (progress: PluginSearchProgress) => void,
): Promise<number> {
  onState('search');
  let emitted = 0;
  let offset = 0;
  let page = 0;
  // Tous les dépôts actifs restent interrogés ; 8 providers pertinents par dépôt,
  // soit jusqu'à 40 providers pour 5 dépôts actifs. Ce n'est PAS un plafond de 8 sources.
  const pageSize = 8;
  const seenPluginUrls = new Set<string>();
  const seenDirectUrls = new Set<string>();
  const stats = {
    responded: 0, failed: 0, candidates: 0, matched: 0,
    loadsAttempted: 0, loadsSucceeded: 0, linksAttempted: 0,
    linksSucceeded: 0, directSources: 0,
  };
  const pendingChains: Promise<void>[] = [];
  let queried = 0;
  let total = 0;
  const emitProgress = () => onProgress({ repo, queried, total, page, ...stats });
  const countDirect = (url: string) => {
    if (seenDirectUrls.has(url)) return;
    seenDirectUrls.add(url);
    stats.directSources++;
  };

  const runChain = async (c: { pluginUrl: string; p: { plugin?: string; pluginUrl?: string; results?: PluginSearchResult[] } }) => {
    const hit = matchResult(c.p.results || [], titleNorm);
    if (!hit?.url) return;
    stats.loadsAttempted++;
    emitProgress();
    const load = await getJson<PluginLoadResponse>(
      `/plugin-load?${qs({ plugin: c.pluginUrl, data: hit.url, title: opts.title })}`, LOAD_TIMEOUT_MS);
    if (!load?.ok) return;
    stats.loadsSucceeded++;
    const data = opts.season != null && opts.episode != null
      ? pickEpisode(load.episodes || [], opts.season, opts.episode)
      : load.playableData || pickEpisode(load.episodes || [], opts.season, opts.episode);
    if (!data) return;
    stats.linksAttempted++;
    emitProgress();
    const links = await getJson<PluginLinksResponse>(
      `/plugin-links?${qs({ plugin: c.pluginUrl, data, title: opts.title })}`, LINKS_TIMEOUT_MS);
    if (links?.ok) stats.linksSucceeded++;
    const name = c.p.plugin || 'Plugin';
    let linkEmitted = false;
    for (const s of links?.sources || []) {
      if (!s.url) continue;
      if (isDirectUrl(s.url)) {
        countDirect(s.url);
        add({ url: s.url, hoster: name, provider: name, type: /\.m3u8/i.test(s.url) ? 'hls' : 'mp4',
          direct: true, quality: s.quality || undefined, lang: s.lang || undefined,
          referer: s.referer || originOf(hit.url) || undefined });
        emitted++; linkEmitted = true;
      }
    }
    if (!linkEmitted) {
      try {
        const u = String(JSON.parse(data)?.url || data);
        if (/^https?:\/\//i.test(u)) {
          const pr = await getJson<{ ok?: boolean }>(`/probe?u=${encodeURIComponent(u)}`, 20_000);
          if (pr?.ok) { add({ url: u, hoster: name, provider: name, type: 'embed', direct: false }); emitted++; }
          else console.log(`[plugin-sources] repli écarté (page morte) : ${u.slice(0, 80)}`);
        }
      } catch { /* data non JSON : ignoré */ }
    }
    emitProgress();
  };

  const scheduleChain = (c: { pluginUrl: string; p: { plugin?: string; pluginUrl?: string; results?: PluginSearchResult[] } }) => {
    const task = schedulePluginChain(async () => {
      try { await runChain(c); }
      finally { emitProgress(); }
    });
    pendingChains.push(task);
  };

  // Recherche et résolution sont pipelinées : on n'attend plus la fin de
  // load()->links d'une page pour demander la page de recherche suivante.
  // La file de chaînes reste bornée à 8 par dépôt ; le BFF applique en plus
  // son sémaphore JVM global à 8 opérations simultanées pour tous les dépôts.
  for (;;) {
    const search = await getJson<PluginSearchResponse>(
      `/plugin-search?${qs({ repo, title: opts.title, max: pageSize, offset })}`,
      SEARCH_TIMEOUT_MS,
    );
    if (!search?.ok) {
      if (page === 0) { onState('fail'); return emitted; }
      console.warn(`[plugin-sources] page ${page + 1} indisponible pour ${repo} (offset=${offset})`);
      break;
    }
    page++;
    onState('links');
    const pagePlugins = search.plugins || [];
    queried = offset + pagePlugins.length;
    total = Math.max(queried, Number(search.pluginCount || queried));
    stats.responded += pagePlugins.filter((p) => p.ok === true).length;
    stats.failed += pagePlugins.filter((p) => p.ok !== true).length;
    stats.candidates += pagePlugins.reduce((n, p) => n + (p.results || []).length, 0);

    for (const s of search.sources || []) {
      if (s.url && isDirectUrl(s.url)) {
        countDirect(s.url);
        add({ url: s.url, hoster: s.hoster || 'Plugin', provider: s.hoster || 'Plugin',
          type: /\.m3u8/i.test(s.url) ? 'hls' : 'mp4', direct: true, lang: 'VO' });
        emitted++;
      }
    }

    const chains = pagePlugins
      .filter((p) => {
        const url = p.pluginUrl || '';
        if (!url || seenPluginUrls.has(url)) return false;
        seenPluginUrls.add(url);
        return !!matchResult(p.results || [], titleNorm)?.url;
      })
      .map((p) => ({ pluginUrl: p.pluginUrl || '', p }));
    stats.matched += chains.length;
    emitProgress();

    for (const chain of chains) scheduleChain(chain);

    // Un seul lot pertinent par dépôt : on évite de parcourir les centaines
    // d'extensions non pertinentes après avoir déjà interrogé les 8 meilleurs.
    if (page >= 1 || search.nextOffset == null || search.nextOffset <= offset) break;
    offset = search.nextOffset;
  }

  await Promise.allSettled(pendingChains);
  onState(emitted > 0 ? 'done' : 'fail');
  console.log(`[plugin-sources] ${repo} : ${page} page(s), ${queried}/${total} plugin(s) interrogé(s), ${stats.responded} réponse(s), ${stats.candidates} candidat(s), ${emitted} source(s) émises`);
  return emitted;
}
/**
 * CASCADE TEMPS RÉEL (P0-2) : chaque source plugin est livrée via `onSource`
 * dès qu'elle existe — l'UI l'append sans attendre les autres dépôts.
 * `onRepoState` remonte l'avancement de chaque dépôt pour le compteur live.
 *
 * P0-REG (mission 19/12, règle B) — « Le bouton Fermer ne doit pas tuer la
 * recherche en cours » : la cascade vit dans un REGISTRE MODULE (clé
 * titre|saison|épisode). Fermer le lecteur démonte le composant MAIS la
 * promesse continue et accumule ses sources ; à la réouverture on rejoue
 * l'instantané PUIS on se réabonne au même flux (aucun rappel upstream
 * inutile, aucune perte). TTL 5 min : au-delà, les jetons des hébergeurs
 * expirent — une nouvelle cascade repart proprement.
 */
interface LiveHooks {
  onSource?: (s: PluginSource) => void;
  onRepoState?: (p: PluginRepoProgress) => void;
  onRepoProgress?: (p: PluginSearchProgress) => void;
}
interface LiveCascade {
  key: string;
  startedAt: number;
  sources: PluginSource[];
  states: Record<string, string>;
  progress: Record<string, Omit<PluginSearchProgress, 'repo'>>;
  listeners: Set<LiveHooks>;
  promise: Promise<number> | null;
  finished: boolean;
  totalRepos: number;
}
const LIVE_TTL = 5 * 60 * 1000;
const liveCascadeRegistry = new Map<string, LiveCascade>();

function liveKey(title: string, season?: number, episode?: number): string {
  return `${norm(title)}|${season || 0}x${episode || 0}`;
}

function snapshotNotify(entry: LiveCascade, hooks: LiveHooks) {
  for (const s of entry.sources) hooks.onSource?.(s);
  for (const [repo, state] of Object.entries(entry.states)) hooks.onRepoState?.({ repo, state: state as PluginRepoState });
  for (const [repo, progress] of Object.entries(entry.progress)) hooks.onRepoProgress?.({ repo, ...progress });
}

function runCascade(entry: LiveCascade, opts: { title: string; season?: number; episode?: number; repos: string[] }): Promise<number> {
  const titleNorm = norm(opts.title);
  const seen = new Set(entry.sources.map((s) => s.url));
  const add = (s: PluginSource) => {
    if (!s.url || seen.has(s.url)) return;
    seen.add(s.url);
    entry.sources.push(s);
    for (const l of entry.listeners) l.onSource?.(s);
  };
  // Tous les dépôts activés du profil sont interrogés. La limite historique
  // de quatre masquait silencieusement les dépôts supplémentaires.
  entry.totalRepos = opts.repos.length;
  entry.promise = Promise.allSettled(
    opts.repos.map(async (repo) => {
      try {
        return await pluginSourcesForRepo(repo, titleNorm, opts, add, (state) => {
          entry.states[repo] = state;
          for (const l of entry.listeners) l.onRepoState?.({ repo, state });
        }, (progress) => {
          const { repo: progressRepo, ...value } = progress;
          entry.progress[progressRepo] = value;
          for (const l of entry.listeners) l.onRepoProgress?.(progress);
        });
      } catch (e) {
        entry.states[repo] = 'fail';
        for (const l of entry.listeners) l.onRepoState?.({ repo, state: 'fail' });
        console.log(`[plugin-sources] dépôt échec : ${String(e).slice(0, 90)}`);
        return 0;
      }
    }),
  ).then((settled) => {
    settled.forEach((r, i) => {
      if (r.status === 'rejected') console.log(`[plugin-sources] dépôt ${i} échec : ${String(r.reason).slice(0, 90)}`);
    });
    entry.finished = true;
    // P57 P0-1 : cascade finie avec ≥ 1 source → persistance 24 h. La
    // réouverture de l'épisode (même session, même appareil) replie toutes
    // les sources SANS un seul appel réseau.
    if (entry.sources.length > 0) {
      cacheWrite(entry.key, { at: Date.now(), sources: entry.sources, states: { ...entry.states } });
      console.log(`[plugin-sources] cache 24h posé : ${entry.sources.length} source(s) (${entry.key})`);
    }
    return entry.sources.length;
  });
  return entry.promise;
}

/**
 * P57 P0-1 — FAST-PATH CACHE : si une cascade finie a été persistée (< 24 h)
 * pour ce titre|saison|épisode, TOUTES ses sources sont livrées immédiatement
 * via les hooks (aucun appel réseau, aucune attente) — l'objectif mission est
 * « réouverture < 500 ms ». Auto-guérison : si toutes les sources repliées
 * sont déjà connues mortes (sondes source-meta), le cache est purgé et une
 * cascade fraîche repart normalement.
 */
export async function pluginSourcesForTitleLive(opts: {
  title: string;
  season?: number;
  episode?: number;
  repos: string[];
}, hooks: LiveHooks): Promise<number> {
  if (!norm(opts.title) || !opts.repos?.length) return 0;
  const key = liveKey(opts.title, opts.season, opts.episode);
  // 1. Cache persistant 24 h — instantané.
  const cached = cacheReadAll()[key];
  if (cached?.sources?.length) {
    const rotten = await allCachedDead(cached.sources);
    if (!rotten) {
      const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      for (const s of cached.sources) hooks.onSource?.(s);
      for (const [repo, state] of Object.entries(cached.states || {})) hooks.onRepoState?.({ repo, state: state as PluginRepoState });
      const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
      console.log(`[plugin-sources] cache 24h HIT : ${cached.sources.length} source(s) en ${ms}ms (${key})`);
      return cached.sources.length;
    }
    console.log(`[plugin-sources] cache 24h pourri (toutes sources mortes) — purge + cascade fraîche (${key})`);
    cacheDeleteKey(key);
  }
  // 2. Cascade temps réel (registre module, dédup upstream).
  let entry = liveCascadeRegistry.get(key);
  // TTL dépassé : les jetons d'hébergeurs ont expiré — on repart à zéro.
  if (entry && (Date.now() - entry.startedAt > LIVE_TTL)) liveCascadeRegistry.delete(key);
  entry = liveCascadeRegistry.get(key);
  if (!entry) {
    entry = { key, startedAt: Date.now(), sources: [], states: {}, progress: {}, listeners: new Set(), promise: null, finished: false, totalRepos: opts.repos.length };
    liveCascadeRegistry.set(key, entry);
    runCascade(entry, opts);
  } else if (entry.finished && entry.sources.length === 0) {
    // Cascade finie et vide : relance légitime (l'amont a peut-être repris).
    entry.startedAt = Date.now();
    runCascade(entry, opts);
  }
  // Abonnement + rejeu de l'instantané (ce qui est déjà arrivé est affiché
  // IMMÉDIATEMENT — même après fermeture/réouverture du lecteur).
  snapshotNotify(entry, hooks);
  entry.listeners.add(hooks);
  try { return await (entry.promise || Promise.resolve(entry.sources.length)); }
  finally { entry.listeners.delete(hooks); }
}

/**
 * P57 P0-1 — PRÉCHAUFFAGE (CloudStream-like) : lance la cascade plugin EN
 * ARRIÈRE-PLAN dès l'ouverture de la fiche, AVANT le clic « Regarder ». Le
 * clic ne fait que consommer le registre (instantané si déjà prêt) — c'est
 * l'exact comportement CloudStream décrit par l'utilisateur.
 * Fire-and-forget : jamais d'erreur remontée, jamais d'UI bloquée.
 */
export function preheatTitleSources(opts: { title: string; season?: number; episode?: number; repos: string[] }): void {
  try {
    if (!norm(opts.title) || !opts.repos?.length) return;
    const key = liveKey(opts.title, opts.season, opts.episode);
    // Déjà en cours / déjà fini avec des sources / déjà en cache : rien à faire.
    if (liveCascadeRegistry.get(key)?.sources.length) return;
    if (cacheReadAll()[key]?.sources?.length) return;
    console.log(`[plugin-sources] préchauffage lancé en arrière-plan (${key})`);
    void pluginSourcesForTitleLive(opts, {}).catch(() => { /* silencieux */ });
  } catch { /* environnement sans window : ignoré */ }
}

/** P57 P0-1 — INVALIDATION explicite (auto-guérison côté lecteur). */
export function invalidateTitleSources(title: string, season?: number, episode?: number): void {
  const key = liveKey(title, season, episode);
  liveCascadeRegistry.delete(key);
  cacheDeleteKey(key);
  console.log(`[plugin-sources] cache invalidé (${key})`);
}

/** P0-REG : état SYNCHRONE de la cascade (lu au rendu, sans abonnement).
 * `running` = la recherche n'est PAS finie -> interdit d'afficher
 * « Bientôt disponible » tant que c'est vrai. */
export function liveCascadeState(title: string, season?: number, episode?: number): { total: number; done: number; count: number; running: boolean } | null {
  const entry = liveCascadeRegistry.get(liveKey(title, season || 0, episode || 0));
  if (!entry) return null;
  const vals = Object.values(entry.states);
  const done = vals.filter((v) => v === 'done' || v === 'fail').length;
  return { total: entry.totalRepos || vals.length, done, count: entry.sources.length, running: !entry.finished };
}

/** Compat : chaîne complète en un seul appel (sources livrées à la fin).
 * Utilisée par les tests unitaires — l'UI utilise la variante LIVE. */
export async function pluginSourcesForTitle(opts: {
  title: string;
  season?: number;
  episode?: number;
  repos: string[];
}): Promise<PluginSource[]> {
  const out: PluginSource[] = [];
  await pluginSourcesForTitleLive(opts, { onSource: (s) => out.push(s) });
  return out;
}
