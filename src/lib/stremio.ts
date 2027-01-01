/**
 * Feature C (mission Phase 2) — addons Stremio (Torrentio / MediaFusion /
 * Comet) agrégés par le BFF `/stremio-streams`. La résolution du titre en id
 * IMDb passe par `/imdb-suggest` (l'endpoint public IMDb n'envoie pas de CORS,
 * seul le BFF peut le joindre). Zéro mock : chaque appel part vers un vrai
 * addon public, les torrents arrivent avec infoHash + seeders réels.
 *
 * Côté PWA navigateur, un torrent n'est PAS lisible (aucun moteur) : le clic
 * affiche le modal « Utilisez l'app native ». Dans les shells natifs (EXE /
 * APK), `resolveTorrentStream` (librqbit) prend le relais.
 */

export interface StremioTorrent {
  url: string;
  infoHash?: string;
  title: string;
  addon: string;
  seeders?: number;
  quality?: string;
  lang?: string;
}

const BFF = '';

/* P57 P0-1 (26/12) — CACHE MODULE STREMIO 1 h + PRÉCHAUFFAGE.
 * Le BFF cache désormais 6 h côté serveur, mais le client refaisait quand
 * même l'aller-retour à CHAQUE ouverture du lecteur. Cache module (mémoire)
 * 1 h par imdb|kind|s|e : la réouverture d'un épisode dans la même session
 * est instantanée. `preheatStremioStreams` est appelé par la fiche dès
 * l'ouverture (idle) — quand l'utilisateur clique « Regarder », les torrents
 * sont déjà là (CloudStream-like). */
const STREMIO_CACHE_TTL = 60 * 60 * 1000;
const stremioCache = new Map<string, { at: number; list: StremioTorrent[] }>();
const stremioInFlight = new Map<string, Promise<StremioTorrent[]>>();

function stremioCacheKey(o: { imdbId?: string; token?: string; kind: 'movie' | 'series'; season?: number; episode?: number }): string {
  return `${o.token ? `token:${o.token}` : `imdb:${o.imdbId || ''}`}|${o.kind}|${o.season ?? 1}x${o.episode ?? 1}`;
}

export async function resolveImdbId(
  title: string,
  opts: { year?: number; kind?: 'movie' | 'series' } = {},
): Promise<{ imdbId: string; title: string; year?: number | null } | null> {
  if (!title) return null;
  const q = new URLSearchParams({ q: title.slice(0, 80) });
  if (opts.year) q.set('year', String(opts.year));
  if (opts.kind) q.set('kind', opts.kind);
  try {
    const r = await fetch(`${BFF}/imdb-suggest?${q.toString()}`, { signal: AbortSignal.timeout(12_000) });
    if (!r.ok) { console.warn(`[stremio] IMDb suggest HTTP ${r.status} pour « ${title} »`); return null; }
    const j = await r.json() as { ok?: boolean; imdb_id?: string; title?: string; year?: number | null };
    if (!j.ok || !j.imdb_id) { console.warn(`[stremio] IMDb introuvable pour « ${title} »`, j); return null; }
    return { imdbId: j.imdb_id, title: j.title || title, year: j.year ?? null };
  } catch (error) {
    console.warn(`[stremio] IMDb suggest réseau indisponible pour « ${title} »`, error);
    return null;
  }
}

export async function stremioStreams(opts: { token?: string; imdbId?: string; kind: 'movie'|'series'; season?: number; episode?: number }): Promise<StremioTorrent[]> {
  if (!opts.token && !opts.imdbId) return [];
  const ck = stremioCacheKey(opts);
  const cached = stremioCache.get(ck);
  if (cached && Date.now() - cached.at < STREMIO_CACHE_TTL) return cached.list;
  // Title-detail preheat and PlayerBridge can overlap. Share one BFF request
  // instead of launching two 12-second addon fan-outs for the same episode.
  const pending = stremioInFlight.get(ck);
  if (pending) return pending;

  const request = (async(): Promise<StremioTorrent[]> => {
    const startedAt = Date.now();
    try {
      const qs = new URLSearchParams({ type: opts.kind });
      if (opts.token) qs.set('token', opts.token);
      if (opts.imdbId) qs.set('imdb', opts.imdbId);
      if (opts.season != null) qs.set('season', String(opts.season));
      if (opts.episode != null) qs.set('episode', String(opts.episode));
      const r = await fetch(`${BFF}/stremio-streams?${qs}`, {
        signal: AbortSignal.timeout(18_000),
      });
      if (!r.ok) { console.warn(`[stremio] BFF HTTP ${r.status} pour token=${opts.token ? 'oui' : 'non'} type=${opts.kind}`); return []; }
      const j = await r.json();
      const list: StremioTorrent[] = Array.isArray(j.streams) ? j.streams : [];
      console.log(`[stremio] BFF ${list.length} torrent(s) en ${Date.now() - startedAt}ms (HTTP ${r.status}, ${opts.kind})`);
      if (!list.length) console.warn(`[stremio] BFF réponse vide pour ${opts.token ? 'token' : opts.imdbId} type=${opts.kind}`, j);
      if (list.length) stremioCache.set(ck, { at: Date.now(), list });
      return list;
    } catch (error) {
      console.warn('[stremio] BFF torrents réseau indisponible', error);
      return [];
    }
  })();
  stremioInFlight.set(ck, request);
  try {
    return await request;
  } finally {
    if (stremioInFlight.get(ck) === request) stremioInFlight.delete(ck);
  }
}

/** P57 P0-1 — préchauffage stremio : résolution IMDb + streams en
 * arrière-plan depuis la fiche (avant le clic « Regarder »). */
export async function preheatStremioStreams(title: string, opts: { token?: string; year?: number; kind: 'movie' | 'series'; season?: number; episode?: number }): Promise<StremioTorrent[]> {
  try {
    if (opts.token) {
      return await stremioStreams({ token: opts.token, kind: opts.kind, season: opts.season, episode: opts.episode });
    }
    if (!title) return [];
    const imdb = await resolveImdbId(title, { year: opts.year, kind: opts.kind });
    if (!imdb) return [];
    return await stremioStreams({ imdbId: imdb.imdbId, kind: opts.kind, season: opts.season, episode: opts.episode });
  } catch {
    return [];
  }
}

/** Libellé menu : « Torrentio · 2160p · 👤 2 » — badge violet côté CSS. */
export function torrentLabel(s: StremioTorrent): string {
  const bits = [s.addon || 'Torrent'];
  if (s.quality) bits.push(s.quality);
  if (s.seeders) bits.push(`${s.seeders} seeders`);
  if (s.lang) bits.push(s.lang);
  return bits.join(' · ');
}
