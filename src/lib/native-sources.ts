import { nativeExtensionsAvailable, nativeExt, type InstalledPlugin } from '@/lib/native-extensions';
import { dedupeSources, type ExtractedSource } from '@/lib/extractors';

type TauriWindow = Window & {
  __TAURI__?: {
    core?: { invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
    event?: { listen?: <T>(event: string, cb: (e: { payload: T }) => void) => Promise<() => void> };
  };
};

type BridgeResponse<T = unknown> = { ok: boolean; result?: T; error?: { code?: string; message?: string; details?: string } };
type SearchEvent = { event?: string; plugin?: string; results?: Array<{ name?: string; title?: string; url?: string; data?: string; type?: string; quality?: string | number; lang?: string }> };
type LinkResult = { host?: string; source?: string; name?: string; url?: string; type?: string; quality?: string | number; lang?: string };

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

function playable(url: string, type?: string) {
  const u = url.toLowerCase().split('?')[0];
  return type === 'hls' || type === 'mp4' || u.endsWith('.m3u8') || u.endsWith('.mp4');
}

function normalizeLinks(result: unknown): ExtractedSource[] {
  const raw = Array.isArray(result)
    ? result
    : Array.isArray((result as { links?: unknown[] })?.links)
      ? (result as { links: unknown[] }).links
      : Array.isArray((result as { sources?: unknown[] })?.sources)
        ? (result as { sources: unknown[] }).sources
        : [];

  return (raw as LinkResult[])
    .map((x) => ({
      url: String(x.url || ''),
      hoster: String(x.host || x.source || x.name || 'Plugin'),
      lang: x.lang || undefined,
      quality: x.quality ? String(x.quality) : undefined,
      type: (String(x.type || '').toLowerCase().includes('hls') || String(x.url || '').toLowerCase().includes('.m3u8') ? 'hls' : 'mp4') as 'hls' | 'mp4',
      provider: x.source || x.host || undefined,
      direct: true,
    }))
    .filter((x) => x.url && playable(x.url, x.type));
}

async function searchInstalled(plugins: InstalledPlugin[], query: string, timeoutMs = 6500) {
  const t = tauri();
  if (!t?.event?.listen) return [] as Array<{ plugin: string; pluginPath: string; data: string; name: string }>;
  const found: Array<{ plugin: string; pluginPath: string; data: string; name: string }> = [];
  const byName = new Map(plugins.map((p) => [p.name, p]));
  let off: (() => void) | null = null;
  try {
    off = await t.event.listen<SearchEvent>('cloudstream-search-result', (e) => {
      const pluginName = e.payload.plugin || '';
      const plugin = byName.get(pluginName) || plugins.find((p) => p.name === pluginName || p.installedPath);
      if (!plugin?.installedPath) return;
      for (const r of e.payload.results || []) {
        const data = String(r.data || r.url || '');
        if (!data) continue;
        found.push({ plugin: plugin.name, pluginPath: plugin.installedPath, data, name: String(r.name || r.title || data) });
      }
    });
    await Promise.race([
      invoke('jvm_search_plugins', { plugins, query }),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]).catch(() => undefined);
  } finally {
    off?.();
  }
  const seen = new Set<string>();
  return found.filter((x) => {
    const k = `${x.pluginPath}|${x.data}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 8);
}

export async function nativeDirectSources(query: { title: string; originalTitle?: string; season?: number; episode?: number }): Promise<ExtractedSource[]> {
  if (!nativeExtensionsAvailable() || !query.title) return [];
  const installed = (await nativeExt.installed().catch(() => []))
    .filter((p) => !!p.installedPath);
  if (!installed.length) return [];

  const terms = [query.title, query.originalTitle].filter(Boolean) as string[];
  const hits = [] as Awaited<ReturnType<typeof searchInstalled>>;
  for (const term of terms.slice(0, 2)) {
    // eslint-disable-next-line no-await-in-loop
    hits.push(...await searchInstalled(installed, term));
    if (hits.length) break;
  }

  const links: ExtractedSource[] = [];
  for (const h of hits) {
    // eslint-disable-next-line no-await-in-loop
    const res = await invoke<BridgeResponse>('jvm_load_links', { pluginPath: h.pluginPath, data: h.data }).catch(() => null);
    if (res?.ok) links.push(...normalizeLinks(res.result).map((s) => ({ ...s, provider: h.plugin })));
    if (links.length >= 12) break;
  }
  return dedupeSources(links).slice(0, 12);
}
