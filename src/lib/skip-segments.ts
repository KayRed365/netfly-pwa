/**
 * Segments Skip Intro / Outro.
 *
 * Le navigateur ne connaît que des jetons Netfly opaques (`nf_…`) : il ne peut
 * donc pas interroger TheIntroDB, SkipDB ou AniSkip, qui exigent un ID IMDb ou
 * MyAnimeList. C'est le BFF qui le fait :
 *
 *   GET /api/v2/title/<jeton>/skip?season=1&episode=1&duration=<ms>
 *
 * Réponse unifiée en millisecondes. Toute panne renvoie des segments nuls :
 * la lecture n'est jamais bloquée par ce module.
 */

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export interface SkipSegment {
  start: number;
  end: number;
}

export interface SkipSegments {
  intro: SkipSegment | null;
  outro: SkipSegment | null;
  sources: string[];
}

export const EMPTY_SKIP: SkipSegments = { intro: null, outro: null, sources: [] };

const cache = new Map<string, SkipSegments>();
const inflight = new Map<string, Promise<SkipSegments>>();

function valid(seg: unknown): seg is SkipSegment {
  if (!seg || typeof seg !== 'object') return false;
  const { start, end } = seg as Partial<SkipSegment>;
  return (
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    (end as number) > (start as number) &&
    (start as number) >= 0
  );
}

function normalize(raw: unknown): SkipSegments {
  if (!raw || typeof raw !== 'object') return EMPTY_SKIP;
  const d = raw as Record<string, unknown>;
  return {
    intro: valid(d.intro) ? { start: Number((d.intro as SkipSegment).start), end: Number((d.intro as SkipSegment).end) } : null,
    outro: valid(d.outro) ? { start: Number((d.outro as SkipSegment).start), end: Number((d.outro as SkipSegment).end) } : null,
    sources: Array.isArray(d.sources) ? (d.sources as unknown[]).slice(0, 6).map(String) : [],
  };
}

/**
 * Segments d'un titre. `token` est le jeton `nf_…` de la fiche ; `durationMs`
 * permet à SkipDB de recaler ses bornes (facultatif).
 */
export async function getSkipSegments(
  token: string,
  opts: { season?: number; episode?: number; durationMs?: number } = {}
): Promise<SkipSegments> {
  if (!token) return EMPTY_SKIP;
  const season = Math.max(0, Math.floor(opts.season ?? 1));
  const episode = Math.max(0, Math.floor(opts.episode ?? 1));
  const duration = Math.max(0, Math.floor(opts.durationMs ?? 0));
  // La minute suffit comme granularité de cache : SkipDB n'est pas plus précis.
  const key = `${token}:${season}:${episode}:${Math.floor(duration / 60000)}`;

  const hit = cache.get(key);
  if (hit) return hit;
  const pending = inflight.get(key);
  if (pending) return pending;

  const qs = new URLSearchParams({ season: String(season), episode: String(episode) });
  if (duration) qs.set('duration', String(duration));
  const url = `${API_BASE_URL}/v2/title/${encodeURIComponent(token)}/skip?${qs.toString()}`;

  const task = (async () => {
    try {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? window.setTimeout(() => controller.abort(), 8000) : 0;
      const response = await fetch(url, controller ? { signal: controller.signal } : undefined);
      if (timer) window.clearTimeout(timer);
      if (!response.ok) return EMPTY_SKIP;
      const data = normalize(await response.json());
      cache.set(key, data);
      return data;
    } catch {
      // API muette, hors-ligne, requête annulée : on n'affiche simplement aucun bouton.
      return EMPTY_SKIP;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, task);
  return task;
}
