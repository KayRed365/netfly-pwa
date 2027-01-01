import { nativeExtensionsAvailable, nativeExt, type InstalledPlugin } from '@/lib/native-extensions';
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

async function searchInstalled(plugins: InstalledPlugin[], query: string, timeoutMs = 6500) {
  const t = tauri();
  if (!t?.event?.listen) return [] as Array<{ plugin: string; pluginPath: string; data: string; name: string }>;
  const found: Array<{ plugin: string; pluginPath: string; data: string; name: string }> = [];
  const byName = new Map(plugins.map((p) => [p.name, p]));
  let off: (() => void) | null = null;
  try {
    off = await t.event.listen<SearchEnvelope>('cloudstream-search-result', (e) => {
      const payload = e.payload.data || e.payload;
      const pluginName = payload.plugin || '';
      const plugin = byName.get(pluginName) || plugins.find((p) => p.name === pluginName);
      if (!plugin?.installedPath) return;
      for (const r of payload.results || []) {
        const data = String(r.data || r.url || '');
        if (data) found.push({ plugin: plugin.name, pluginPath: plugin.installedPath, data, name: String(r.name || r.title || data) });
      }
    });
    // Le pont desktop avait un timeout natif par défaut de 5 s. Sur un
    // premier lancement, dex2jvm + load() dépassent régulièrement ce budget :
    // l'UI retirait alors l'écouteur avant l'arrivée des résultats et concluait
    // à tort qu'aucun plugin n'avait trouvé de lien. Transmettre explicitement
    // 20 s au pont et garder l'écoute ouverte un peu plus longtemps.
    await Promise.race([
      invoke('jvm_search_plugins', {
        plugins: plugins.map((p) => ({ pluginPath: p.installedPath, name: p.name })),
        query,
        timeoutMs: 20_000,
      }),
      new Promise((resolve) => setTimeout(resolve, Math.max(timeoutMs, 22_000))),
    ]).catch((error) => {
      console.warn('[native-sources] recherche JVM interrompue', error);
    });
  } finally { off?.(); }
  const seen = new Set<string>();
  return found.filter((x) => { const k = `${x.pluginPath}|${x.data}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
}

export async function nativeDirectSources(query: { title: string; originalTitle?: string; season?: number; episode?: number }): Promise<ExtractedSource[]> {
  if (!nativeExtensionsAvailable() || !query.title) return [];
  const installed = (await nativeExt.installed().catch(() => [])).filter((p) => !!p.installedPath);
  if (!installed.length) return [];
  const terms = [query.title, query.originalTitle].filter(Boolean) as string[];
  const hits = [] as Awaited<ReturnType<typeof searchInstalled>>;
  for (const term of terms.slice(0, 2)) {
    hits.push(...await searchInstalled(installed, term));
    if (hits.length) break;
  }
  const links: ExtractedSource[] = [];
  for (const h of hits) {
    const res = await invoke<BridgeResponse>('jvm_load_links', { pluginPath: h.pluginPath, data: h.data }).catch(() => null);
    if (res?.ok) links.push(...normalizeNativeLinks(res.result).map((s) => ({ ...s, provider: h.plugin })));
    if (links.length >= 12) break;
  }
  // Preuve CI (app.log) : la chaîne plugin -> loadLinks -> sources directes.
  console.log(`[native-sources] ${installed.length} plugin(s) transmis au moteur JVM ; ${hits.length} résultat(s) de recherche exploitable(s) ; ${links.length} flux direct(s) extraits pour « ${query.title} »`);
  return dedupeSources(links).slice(0, 12);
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
