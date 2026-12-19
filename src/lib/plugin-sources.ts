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
}

export type PluginRepoState = 'search' | 'links' | 'done' | 'fail';

export interface PluginRepoProgress {
  repo: string;
  state: PluginRepoState;
}

interface PluginSearchResult { name?: string; url?: string }
interface PluginSearchResponse {
  ok?: boolean;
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
  sources?: Array<{ url?: string; type?: string; quality?: string; lang?: string }>;
  sourceCount?: number;
}

function norm(s: string): string {
  return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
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
function pickEpisode(episodes: Array<{ season?: string | number; episode?: string | number; data?: string }>, season?: number, episode?: number): string | null {
  const list = episodes || [];
  if (season && episode) {
    const hit = list.find((e) => Number(e.season) === Number(season) && Number(e.episode) === Number(episode));
    if (hit?.data) return hit.data;
  }
  if (!season && episode) {
    const hit = list.find((e) => Number(e.episode) === Number(episode));
    if (hit?.data) return hit.data;
  }
  return list.length ? (list[0].data || null) : null;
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

/** Budgets P0-2 : le menu doit montrer des sources plugin en < 30 s. L'ancien
 * empilement (search 150 s + load 100 s + links 130 s × 6 plugins séquentiels)
 * poussait le premier append à 3-5 minutes. Chaque étape reste bornée mais
 * courte : un dépôt lent n'entraîne plus les autres (chaînes parallèles,
 * livraisons au fil de l'eau). */
const SEARCH_TIMEOUT_MS = 60_000;
const LOAD_TIMEOUT_MS = 45_000;
const LINKS_TIMEOUT_MS = 60_000;

/** Chaîne plugin complète pour UN dépôt (search -> load -> loadLinks).
 * Chaque source produite appelle `add` IMMÉDIATEMENT (cascade P0-2) — plus
 * d'accumulation jusqu'à la fin du dépôt. Les chaînes load->links des plugins
 * appariés tournent en parallèle (pool 3) : un plugin lent ne retarde plus
 * les autres. */
async function pluginSourcesForRepo(
  repo: string,
  titleNorm: string,
  opts: { title: string; season?: number; episode?: number },
  add: (s: PluginSource) => void,
  onState: (state: PluginRepoState) => void,
): Promise<number> {
  onState('search');
  // CHANTIER 12 (recadrage 19/12) : plusieurs plugins par dépôt — Senpai Stream
  // prioritaire, mais ses replis (Frenchstream, HDss, Wookafr…) sont
  // également exécutés quand son amont répond vide.
  const search = await getJson<PluginSearchResponse>(
    `/plugin-search?${qs({ repo, title: opts.title, max: 6 })}`, SEARCH_TIMEOUT_MS);
  if (!search?.ok) { onState('fail'); return 0; }
  onState('links');
  let emitted = 0;
  // 1. Flux directs déjà présents dans les résultats (plugins IPTV/M3U8) —
  //    disponibles DÈS la réponse du search : livrés tout de suite.
  for (const s of search.sources || []) {
    if (s.url && isDirectUrl(s.url)) {
      add({ url: s.url, hoster: s.hoster || 'Plugin', provider: s.hoster || 'Plugin',
            type: /\.m3u8/i.test(s.url) ? 'hls' : 'mp4', direct: true, lang: 'VO' });
      emitted++;
    }
  }
  // 2. Résultats correspondant au titre -> load -> loadLinks, en parallèle.
  const chains = (search.plugins || [])
    .map((p) => ({ pluginUrl: p.pluginUrl || '', p }))
    .filter((c) => !!c.pluginUrl && !!matchResult(c.p.results || [], titleNorm)?.url);
  const runChain = async (c: { pluginUrl: string; p: { plugin?: string; pluginUrl?: string; results?: PluginSearchResult[] } }) => {
    const hit = matchResult(c.p.results || [], titleNorm);
    if (!hit?.url) return;
    const load = await getJson<PluginLoadResponse>(
      `/plugin-load?${qs({ plugin: c.pluginUrl, data: hit.url, title: opts.title })}`, LOAD_TIMEOUT_MS);
    if (!load?.ok) return;
    const data = load.playableData || pickEpisode(load.episodes || [], opts.season, opts.episode);
    if (!data) return;
    const links = await getJson<PluginLinksResponse>(
      `/plugin-links?${qs({ plugin: c.pluginUrl, data, title: opts.title })}`, LINKS_TIMEOUT_MS);
    const name = c.p.plugin || 'Plugin';
    let linkEmitted = false;
    for (const s of links?.sources || []) {
      if (!s.url) continue;
      if (isDirectUrl(s.url)) {
        add({ url: s.url, hoster: name, provider: name, type: /\.m3u8/i.test(s.url) ? 'hls' : 'mp4',
              direct: true, quality: s.quality || undefined, lang: s.lang || undefined });
        emitted++; linkEmitted = true;
      }
    }
    // Repli documenté : le plugin a répondu (search + load réels) mais
    // n'émet pas de flux — le panneau de l'épisode reste proposé, marqué
    // « plugin », comme un lecteur hébergeur en dernier recours.
    // CI 50334993951 + mission 19/12 : le repli n'est ajouté QUE si la page
    // répond réellement (/probe) — nebryx.fr (amont Senpai) est mort (DNS
    // introuvable, preuve curl 19/12) : montrer son embed ne servirait à rien.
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
  };
  // Pool de 3 : la charge résolveur reste polie, la latence ne s'empile plus.
  let cursor = 0;
  const workers = Array.from({ length: Math.min(3, chains.length) }, async () => {
    for (;;) {
      const next = chains[cursor++];
      if (!next) return;
      try { await runChain(next); } catch { /* un plugin qui échoue n'arrête pas les autres */ }
    }
  });
  await Promise.allSettled(workers);
  onState(emitted > 0 ? 'done' : 'fail');
  return emitted;
}

/**
 * CASCADE TEMPS RÉEL (P0-2) : chaque source plugin est livrée via `onSource`
 * dès qu'elle existe — l'UI l'append sans attendre les autres dépôts.
 * `onRepoState` remonte l'avancement de chaque dépôt pour le compteur live.
 * Retourne le nombre total de sources livrées.
 */
export async function pluginSourcesForTitleLive(opts: {
  title: string;
  season?: number;
  episode?: number;
  repos: string[];
}, hooks: {
  onSource?: (s: PluginSource) => void;
  onRepoState?: (p: PluginRepoProgress) => void;
}): Promise<number> {
  const titleNorm = norm(opts.title);
  if (!titleNorm || !opts.repos?.length) return 0;
  const seen = new Set<string>();
  let count = 0;
  const add = (s: PluginSource) => {
    if (!s.url || seen.has(s.url) || count >= 10) return;
    seen.add(s.url);
    count++;
    hooks.onSource?.(s);
  };
  const repos = [...opts.repos].sort((a, b) => repoPriority(a) - repoPriority(b)).slice(0, 4);
  const perRepo = await Promise.allSettled(
    repos.map(async (repo) => {
      try {
        return await pluginSourcesForRepo(repo, titleNorm, opts, add, (state) => hooks.onRepoState?.({ repo, state }));
      } catch (e) {
        hooks.onRepoState?.({ repo, state: 'fail' });
        console.log(`[plugin-sources] dépôt échec : ${String(e).slice(0, 90)}`);
        return 0;
      }
    }),
  );
  perRepo.forEach((r, i) => {
    if (r.status === 'rejected') console.log(`[plugin-sources] dépôt ${i} échec : ${String(r.reason).slice(0, 90)}`);
  });
  return count;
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
