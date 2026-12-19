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

/** Chaîne plugin complète pour UN dépôt (search -> load -> loadLinks). */
async function pluginSourcesForRepo(repo: string, titleNorm: string, opts: { title: string; season?: number; episode?: number }, add: (s: PluginSource) => void): Promise<number> {
  // CHANTIER 12 (recadrage 19/12) : 6 plugins par dépôt — Senpai Stream
  // prioritaire, mais ses replis (Frenchstream, HDss, Wookafr…) sont
  // également exécutés quand son amont répond vide.
  const search = await getJson<PluginSearchResponse>(
    `/plugin-search?${qs({ repo, title: opts.title, max: 6 })}`, 150_000);
  if (!search?.ok) return 0;
  let emitted = 0;
  // 1. Flux directs déjà présents dans les résultats (plugins IPTV/M3U8).
  for (const s of search.sources || []) {
    if (s.url && isDirectUrl(s.url)) {
      add({ url: s.url, hoster: s.hoster || 'Plugin', provider: s.hoster || 'Plugin',
            type: /\.m3u8/i.test(s.url) ? 'hls' : 'mp4', direct: true, lang: 'VO' });
      emitted++;
    }
  }
  // 2. Résultat correspondant au titre -> load -> loadLinks.
  for (const p of search.plugins || []) {
    const pluginUrl = p.pluginUrl || '';
    if (!pluginUrl) continue;
    const hit = matchResult(p.results || [], titleNorm);
    if (!hit?.url) continue;
    const load = await getJson<PluginLoadResponse>(
      `/plugin-load?${qs({ plugin: pluginUrl, data: hit.url, title: opts.title })}`, 100_000);
    if (!load?.ok) continue;
    const data = load.playableData || pickEpisode(load.episodes || [], opts.season, opts.episode);
    if (!data) continue;
    const links = await getJson<PluginLinksResponse>(
      `/plugin-links?${qs({ plugin: pluginUrl, data, title: opts.title })}`, 130_000);
    const name = p.plugin || 'Plugin';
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
  }
  return emitted;
}

/**
 * Chaîne plugin complète pour un titre. `repos` = URLs des dépôts activés du
 * profil (profile_repos). Recadrage mission 19/12 (PREUVE 1) : les dépôts de
 * mission (GramFlix/Senpai, Movix, Phisher) sont exécutés EN PARALLÈLE —
 * l'ancien `slice(0, 2)` empêchait Movix (8ᵉ dépôt intégré) de jamais tourner
 * côté PWA. Budget ~2,5 min (le dépôt le plus lent) ; tout échec est
 * silencieux (les sources du catalogue restent seules), comme pour les
 * hébergeurs morts.
 */
export async function pluginSourcesForTitle(opts: {
  title: string;
  season?: number;
  episode?: number;
  repos: string[];
}): Promise<PluginSource[]> {
  const titleNorm = norm(opts.title);
  if (!titleNorm || !opts.repos?.length) return [];
  const out: PluginSource[] = [];
  const seen = new Set<string>();
  const add = (s: PluginSource) => {
    if (!s.url || seen.has(s.url) || out.length >= 10) return;
    seen.add(s.url);
    out.push(s);
  };

  const repos = [...opts.repos].sort((a, b) => repoPriority(a) - repoPriority(b)).slice(0, 4);
  const perRepo = await Promise.allSettled(
    repos.map((repo) => pluginSourcesForRepo(repo, titleNorm, opts, add)),
  );
  perRepo.forEach((r, i) => {
    if (r.status === 'rejected') console.log(`[plugin-sources] dépôt ${i} échec : ${String(r.reason).slice(0, 90)}`);
  });
  return out;
}
