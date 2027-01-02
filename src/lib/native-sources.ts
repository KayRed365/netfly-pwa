import { addPluginListener } from '@tauri-apps/api/core';
import { nativeExtensionsAvailable, nativeExt, loadProfileRepos, setRepoEnabled, type InstalledPlugin } from '@/lib/native-extensions';
import { dedupeSources, type ExtractedSource } from '@/lib/extractors';
import { isDirectStream, normalizeNativeLinks as normalizePure } from '@/lib/native-sources-pure';

// Réexport pour compatibilité des imports existants et des tests.
export { isDirectStream } from '@/lib/native-sources-pure';

type TauriWindow = Window & {
  __TAURI__?: {
    core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
    event?: { listen?: <T>(event: string, cb: (e: { payload: T }) => void) => Promise<() => void> };
  };
};

type BridgeResponse<T = unknown> = { ok: boolean; result?: T; error?: { code?: string; message?: string; details?: string } };
type SearchPayload = { event?: string; plugin?: string; results?: Array<{ name?: string; title?: string; url?: string; data?: string }> };
type SearchEnvelope = SearchPayload & { data?: SearchPayload };
type NativeSearchHit = { plugin: string; pluginPath: string; data: string; name: string };
type NativeSearchCacheEntry = { at: number; hits: NativeSearchHit[] };

/** Réponse `loadLinks()` du pont -> toutes les sources (directes marquées, lecteurs externes conservés). */
export function normalizeNativeLinks(result: unknown): ExtractedSource[] {
  return normalizePure(result).map((s) => ({
    url: s.url,
    hoster: s.hoster,
    lang: s.lang,
    quality: s.quality,
    type: s.type,
    provider: s.provider,
    direct: s.direct,
  }));
}

function tauri() {
  if (typeof window === 'undefined') return null;
  const t = (window as TauriWindow).__TAURI__;
  return t?.core?.invoke ? t : null;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const t = tauri();
  if (!t?.core?.invoke) throw new Error('shell_natif_absent');
  return t.core.invoke<T>(cmd, args);
}

const MAX_NATIVE_SEARCH_PLUGINS = 20;
const NATIVE_PLUGIN_CONCURRENCY = 8;
const NATIVE_LINK_TIMEOUT_MS = 8_000;
const NATIVE_LINK_WAIT_MS = 9_000;
const NATIVE_SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NATIVE_SEARCH_CACHE_PREFIX = 'netfly_native_search_v1:';

// Global loadLinks bound: search callbacks can arrive from many providers at
// once, but never run more than eight native extractor calls concurrently.
function createSemaphore(limit: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    active++;
    try { return await task(); }
    finally { active--; waiting.shift()?.(); }
  };
}

/** Sélection équilibrée des providers actifs FR/EN, sans lancer les 814 plugins. */
async function selectRelevantPlugins(installed: InstalledPlugin[]): Promise<InstalledPlugin[]> {
  const repos = await loadProfileRepos().catch(() => []);
  const enabledUrls = new Set(repos.filter((r) => r.enabled).map((r) => r.url));
  const hasProfileRepos = repos.length > 0;
  const allowedTypes = new Set(['movie', 'tvseries', 'anime']);
  const candidates = installed.filter((p) => {
    if (hasProfileRepos && p.repoUrl && !enabledUrls.has(p.repoUrl)) return false;
    const language = String(p.language || '').toLowerCase().split(/[-_]/)[0];
    if (language && language !== 'fr' && language !== 'en') return false;
    const types = (p.types || []).map((t) => String(t).toLowerCase());
    if (types.length && !types.some((t) => allowedTypes.has(t))) return false;
    return true;
  });

  // Répartition round-robin : un gros dépôt ne doit pas monopoliser les 20 slots.
  const groups = new Map<string, InstalledPlugin[]>();
  for (const p of candidates) {
    const key = p.repoUrl || p.repository || 'unknown';
    const group = groups.get(key) || [];
    group.push(p);
    groups.set(key, group);
  }
  const buckets = [...groups.values()];
  const selected: InstalledPlugin[] = [];
  for (let index = 0; selected.length < MAX_NATIVE_SEARCH_PLUGINS; index++) {
    let added = false;
    for (const bucket of buckets) {
      if (bucket[index]) {
        selected.push(bucket[index]);
        added = true;
        if (selected.length >= MAX_NATIVE_SEARCH_PLUGINS) break;
      }
    }
    if (!added) break;
  }
  console.info(`[native-sources] sélection providers FR/EN : ${selected.length}/${installed.length} (actifs, équilibrés par dépôt)`);
  return selected;
}

async function invokeWithTimeout<T>(cmd: string, args: Record<string, unknown>, timeoutMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      invoke<T>(cmd, args),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function searchInstalled(
  plugins: InstalledPlugin[],
  query: string,
  onHit?: (hit: NativeSearchHit) => void,
): Promise<NativeSearchHit[]> {
  const t = tauri();
  if (!t?.event?.listen) return [];
  const android = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
  // Rust deliberately grants Android 20s for a cold DexClassLoader/dex2oat
  // search. The old PWA hard-coded 5s and overrode that platform-safe budget,
  // silently dropping valid providers on slower phones.
  const perPluginTimeoutMs = android ? 20_000 : 5_000;
  const commandWaitMs = Math.ceil(plugins.length / NATIVE_PLUGIN_CONCURRENCY) * perPluginTimeoutMs + 1_500;
  const startedAt = Date.now();
  const found: NativeSearchHit[] = [];
  const seen = new Set<string>();
  const byName = new Map(plugins.map((p) => [p.name, p]));
  let off: (() => void) | null = null;
  const handlePayload = (raw: SearchEnvelope) => {
    const payload = raw.data || raw;
    const pluginName = payload.plugin || '';
    const plugin = byName.get(pluginName) || plugins.find((p) => p.name === pluginName);
    if (!plugin?.installedPath) return;
    const results = payload.results || [];
    console.info(`[plugin-search] ${plugin.name} -> ${results.length} résultat(s) en ${Date.now() - startedAt}ms`);
    for (const r of results) {
      const data = String(r.data || r.url || '');
      const key = `${plugin.installedPath}|${data}`;
      // Keep every distinct result from a provider. Limiting to its first
      // search hit hid exact sequel matches when a provider ranked a sibling
      // film first; the global loadLinks semaphore controls the work instead.
      if (!data || seen.has(key)) continue;
      seen.add(key);
      const hit = { plugin: plugin.name, pluginPath: plugin.installedPath, data, name: String(r.name || r.title || data) };
      found.push(hit);
      try { onHit?.(hit); } catch (error) { console.warn(`[plugin-search] onHit ${plugin.name}:`, error); }
    }
  };
  try {
    if (android) {
      // Kotlin emits one namespaced plugin event per provider completion;
      // this lets loadLinks start while the other DexClassLoader searches run.
      const listener = await addPluginListener<SearchEnvelope>('netflyplayer', 'cloudstream-search-result', handlePayload);
      off = () => { void listener.unregister(); };
    } else {
      off = await t.event.listen<SearchEnvelope>('cloudstream-search-result', (e) => handlePayload(e.payload));
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      invoke('jvm_search_plugins', {
        plugins: plugins.map((p) => ({ pluginPath: p.installedPath, name: p.name })),
        query,
        timeoutMs: perPluginTimeoutMs,
      }),
      new Promise((resolve) => { timer = setTimeout(resolve, commandWaitMs); }),
    ]).catch(() => undefined).finally(() => { if (timer !== undefined) clearTimeout(timer); });
  } finally { off?.(); }
  return found;
}

function nativeSearchCacheKey(query: { title: string; originalTitle?: string; season?: number; episode?: number }, selected: InstalledPlugin[]): string {
  const material = JSON.stringify({
    title: query.title.trim().toLowerCase(),
    originalTitle: query.originalTitle?.trim().toLowerCase() || '',
    season: query.season ?? null,
    episode: query.episode ?? null,
    plugins: selected.map((p) => `${p.installedPath}|${p.name}`).sort(),
  });
  let hash = 2166136261;
  for (let i = 0; i < material.length; i++) {
    hash ^= material.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${NATIVE_SEARCH_CACHE_PREFIX}${(hash >>> 0).toString(36)}`;
}

function readNativeSearchCache(key: string): NativeSearchHit[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as NativeSearchCacheEntry;
    if (!entry || !Number.isFinite(entry.at) || Date.now() - entry.at > NATIVE_SEARCH_CACHE_TTL_MS || !Array.isArray(entry.hits) || !entry.hits.length) {
      localStorage.removeItem(key);
      return null;
    }
    return entry.hits.filter((h) => !!h.pluginPath && !!h.data && !!h.plugin);
  } catch {
    return null;
  }
}

function writeNativeSearchCache(key: string, hits: NativeSearchHit[]): void {
  if (!hits.length) return;
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), hits } satisfies NativeSearchCacheEntry)); } catch { /* quota / privacy mode */ }
}

async function loadLinksForHits(
  hits: NativeSearchHit[],
  onPartial?: (hit: NativeSearchHit, source: ExtractedSource) => void,
): Promise<ExtractedSource[]> {
  const android = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
  // Some CloudStream providers resolve the show page before emitting links.
  // Allow 25s for that provider-specific step; Android and desktop both stream
  // each emitted link immediately, so the UI does not wait for the final list.
  const linkTimeoutMs = 25_000;
  const linkWaitMs = linkTimeoutMs + 1_000;
  const partials: ExtractedSource[] = [];
  let off: (() => void) | null = null;
  try {
    if (onPartial) {
      const handlePartial = (payload: { pluginPath?: string; data?: string; source?: unknown }) => {
        const hit = hits.find((item) => item.pluginPath === payload.pluginPath && item.data === payload.data);
        if (!hit || !payload.source) return;
        const source = normalizeNativeLinks([payload.source])
          .map((item) => ({ ...item, provider: hit.plugin }))[0];
        if (!source) return;
        partials.push(source);
        try { onPartial(hit, source); } catch (error) { console.warn('[plugin-loadLinks] partial callback:', error); }
      };
      if (android) {
        const listener = await addPluginListener<{ pluginPath?: string; data?: string; source?: unknown }>(
          'netflyplayer',
          'cloudstream-load-link',
          handlePartial,
        );
        off = () => { void listener.unregister(); };
      } else {
        const t = tauri();
        if (t?.event?.listen) {
          off = await t.event.listen('cloudstream-load-link', (event) => {
            handlePartial(event.payload as { pluginPath?: string; data?: string; source?: unknown });
          });
        }
      }
    }
    const linkResults = await Promise.all(hits.slice(0, NATIVE_PLUGIN_CONCURRENCY).map(async (h) => {
      const res = await invokeWithTimeout<BridgeResponse>(
        'jvm_load_links',
        { pluginPath: h.pluginPath, data: h.data, timeoutMs: linkTimeoutMs },
        linkWaitMs,
      );
      return res?.ok ? normalizeNativeLinks(res.result).map((s) => ({ ...s, provider: h.plugin })) : [];
    }));
    return dedupeSources([...partials, ...linkResults.flat()]);
  } finally {
    off?.();
  }
}

async function ensureRelevantPlugins(): Promise<InstalledPlugin[]> {
  const repos = (await loadProfileRepos().catch(() => [])).filter((repo) => repo.enabled);
  const installedBefore = (await nativeExt.installed().catch(() => [])).filter((p) => !!p.installedPath);
  if (!repos.length) return selectRelevantPlugins(installedBefore);

  // Fetch only repo metadata (cached for one hour by the native repo manager).
  // The previous startup reconciliation downloaded all 814 .cs3 files before
  // a title was even searched. Select the same balanced FR/EN provider set
  // first, then install only those providers, with Rust's four-download bound.
  const manifests = await Promise.all(repos.map(async (repo) => {
    try {
      const plugins = await nativeExt.listPlugins(repo.url);
      return plugins.map((plugin) => ({ ...plugin, repoUrl: plugin.repoUrl || repo.url }));
    } catch (error) {
      console.warn(`[native-sources] manifeste ignoré ${repo.name}:`, error);
      return [];
    }
  }));
  const candidates = manifests.flat();
  if (!candidates.length) return selectRelevantPlugins(installedBefore);

  const selectedMeta = await selectRelevantPlugins(candidates);
  const uniqueMeta = [...new Map(selectedMeta.map((plugin) => [plugin.name, plugin])).values()];
  if (!uniqueMeta.length) return [];

  const installedByName = new Map(installedBefore.map((plugin) => [plugin.name, plugin]));
  const missingByRepo = new Map<string, string[]>();
  for (const plugin of uniqueMeta) {
    if (installedByName.has(plugin.name)) continue;
    const repoUrl = plugin.repoUrl;
    if (!repoUrl) continue;
    const names = missingByRepo.get(repoUrl) || [];
    names.push(plugin.name);
    missingByRepo.set(repoUrl, names);
  }
  await Promise.all([...missingByRepo.entries()].map(async ([repoUrl, names]) => {
    try {
      await nativeExt.installSelected(repoUrl, names);
    } catch (error) {
      const reason = String(error);
      console.warn(`[native-sources] installation ciblée échouée pour ${repoUrl}:`, reason);
      const failedRepo = repos.find((repo) => repo.url === repoUrl);
      if (failedRepo?.name === 'GramFlix' && /\b404\b/.test(reason)) {
        await setRepoEnabled(failedRepo, false).catch((disableError) =>
          console.warn('[native-sources] désactivation GramFlix après 404 impossible:', disableError)
        );
        console.warn('[native-sources] GramFlix désactivé automatiquement après HTTP 404 sur ses archives .cs3');
      }
    }
  }));

  const installedAfter = (await nativeExt.installed().catch(() => installedBefore)).filter((p) => !!p.installedPath);
  const byName = new Map(installedAfter.map((plugin) => [plugin.name, plugin]));
  const selected = uniqueMeta
    .map((plugin) => byName.get(plugin.name))
    .filter((plugin): plugin is InstalledPlugin => !!plugin?.installedPath);
  console.info(`[native-sources] installation à la demande : ${selected.length}/${uniqueMeta.length} providers prêts (sur ${candidates.length} métadonnées, sans télécharger les autres)`);
  return selected;
}

export async function nativeDirectSources(
  query: { title: string; originalTitle?: string; season?: number; episode?: number },
  onSources?: (sources: ExtractedSource[]) => void,
): Promise<ExtractedSource[]> {
  const overallStartedAt = Date.now();
  let firstSourceLogged = false;
  if (!nativeExtensionsAvailable() || !query.title) return [];
  const selected = await ensureRelevantPlugins();
  if (!selected.length) return [];
  const terms = [query.title, query.originalTitle].filter(Boolean) as string[];
  const cacheKey = nativeSearchCacheKey(query, selected);
  const cachedHits = typeof localStorage !== 'undefined' ? readNativeSearchCache(cacheKey) : null;

  // Cache only search pages/provider data, never signed stream URLs.
  if (cachedHits?.length) {
    let resolveFirstCached!: (sources: ExtractedSource[]) => void;
    let firstCachedSettled = false;
    const firstCached = new Promise<ExtractedSource[]>((resolve) => { resolveFirstCached = resolve; });
    const cachedWork = (async () => {
      const cachedLinks: ExtractedSource[] = [];
      for (let offset = 0; offset < cachedHits.length; offset += NATIVE_PLUGIN_CONCURRENCY) {
        const chunk = cachedHits.slice(offset, offset + NATIVE_PLUGIN_CONCURRENCY);
        cachedLinks.push(...await loadLinksForHits(chunk, (_hit, source) => {
          cachedLinks.push(source);
          const partial = dedupeSources(cachedLinks);
          try { onSources?.(partial); } catch (error) { console.warn('[native-sources] cached onSources:', error); }
          if (partial.length && !firstCachedSettled) {
            firstCachedSettled = true;
            firstSourceLogged = true;
            console.info(`[native-sources] first source from cache in ${Date.now() - overallStartedAt}ms`);
            resolveFirstCached(partial);
          }
        }));
        const partial = dedupeSources(cachedLinks);
        if (partial.length) {
          try { onSources?.(partial); } catch (error) { console.warn('[native-sources] cached onSources:', error); }
          if (!firstCachedSettled) {
            firstCachedSettled = true;
            if (!firstSourceLogged) console.info(`[native-sources] first source from cache in ${Date.now() - overallStartedAt}ms`);
            firstSourceLogged = true;
            resolveFirstCached(partial);
          }
        }
      }
      const cachedSources = dedupeSources(cachedLinks);
      if (cachedSources.length) {
        console.info(`[native-sources] cache 24h : ${cachedHits.length} hit(s) -> ${cachedSources.length} flux pour « ${query.title} »`);
        if (!firstCachedSettled) { firstCachedSettled = true; resolveFirstCached(cachedSources); }
        return cachedSources;
      }
      try { localStorage.removeItem(cacheKey); } catch { /* stockage indisponible */ }
      console.info('[plugin-search] cache 24h invalide côté loadLinks — nouvelle recherche');
      if (!firstCachedSettled) { firstCachedSettled = true; resolveFirstCached([]); }
      return [];
    })();
    return onSources ? Promise.race([firstCached, cachedWork]) : cachedWork;
  }

  let resolveFirst!: (sources: ExtractedSource[]) => void;
  let firstSettled = false;
  const firstSources = new Promise<ExtractedSource[]>((resolve) => { resolveFirst = resolve; });
  const publish = (sources: ExtractedSource[]) => {
    if (!sources.length) return;
    if (!firstSourceLogged) {
      firstSourceLogged = true;
      console.info(`[native-sources] first playable source in ${Date.now() - overallStartedAt}ms`);
    }
    try { onSources?.(sources); } catch (error) { console.warn('[native-sources] onSources:', error); }
    if (!firstSettled) { firstSettled = true; resolveFirst(sources); }
  };
  const work = (async (): Promise<ExtractedSource[]> => {
    const allHits: NativeSearchHit[] = [];
    const allLinks: ExtractedSource[] = [];
    const withLoadSlot = createSemaphore(NATIVE_PLUGIN_CONCURRENCY);
    try {
      for (const term of terms.slice(0, 2)) {
        const searchStartedAt = Date.now();
        const termLinks: ExtractedSource[] = [];
        const loadTasks: Promise<void>[] = [];
        // Search all selected providers in one bounded native call. Android
        // emits each completed plugin immediately; loadLinks overlaps the
        // remaining search waves and publishes sources as soon as they exist.
        const termHits = await searchInstalled(selected, term, (hit) => {
          loadTasks.push(withLoadSlot(() => loadLinksForHits([hit], (_hit, source) => {
            termLinks.push(source);
            publish(dedupeSources([...allLinks, ...termLinks]));
          })).then((links) => {
            termLinks.push(...links);
            publish(dedupeSources([...allLinks, ...termLinks]));
            console.info(`[plugin-loadLinks] ${hit.plugin} -> ${links.length} flux en ${Date.now() - searchStartedAt}ms`);
          }).catch((error) => {
            console.warn(`[plugin-loadLinks] ${hit.plugin} échec:`, error);
          }));
        });
        await Promise.allSettled(loadTasks);
        allHits.push(...termHits);
        allLinks.push(...termLinks);
        console.info(`[native-sources] ${selected.length} provider(s), ${termHits.length} hit(s), ${termLinks.length} flux en ${Date.now() - searchStartedAt}ms (${dedupeSources(allLinks).length} cumulés)`);
        if (dedupeSources(allLinks).length) break;
      }
      if (allHits.length) writeNativeSearchCache(cacheKey, allHits);
      const sources = dedupeSources(allLinks);
      if (sources.length) publish(sources);
      else if (!firstSettled) { firstSettled = true; resolveFirst([]); }
      console.log(`[native-sources] ${selected.length} provider(s) pertinents interrogés -> ${sources.length} flux directs pour « ${query.title} »`);
      return sources;
    } catch (error) {
      if (!firstSettled) { firstSettled = true; resolveFirst([]); }
      console.warn('[native-sources] cascade failed:', error);
      return [];
    }
  })();
  // A fast-path caller receives the first playable source immediately while
  // the full provider cascade continues; normal callers still receive all.
  return onSources ? Promise.race([firstSources, work]) : work;
}
void isDirectStream;

/**
 * Ticket test Android #2 : extrait un flux direct depuis n'importe quelle URL
 * (embed « Fsprotect », iframe hébergeur) via le registre d'extracteurs natif
 * de la librairie CloudStream (Uqload, Dood, Voe, ...) — même chaîne que les
 * plugins. Retourne [] si aucun extracteur ne matche : l'embed reste alors
 * disponible en repli.
 */
export async function extractEmbed(url: string, referer?: string): Promise<ExtractedSource[]> {
  if (!nativeExtensionsAvailable() || !url) return [];
  const res = await invoke<BridgeResponse>('jvm_extract_url', { url, referer }).catch(() => null);
  if (!res?.ok) return [];
  return normalizeNativeLinks(res.result);
}
