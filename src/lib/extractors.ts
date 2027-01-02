/**
 * Sources d'un titre, fusionnées depuis deux origines :
 *
 * A. Application native (fenêtre Tauri) : les modules installés sur le disque
 *    sont interrogés via le pont (recherche parallèle puis loadLinks).
 * B. Netfly Player (via Onyx) : recherche du titre, choix STRICT de l'entrée
 *    (IMDb exact, type exact, année ±1, aucun repli vers un homonyme), puis
 *    extraction des flux.
 *
 * RÈGLE ABSOLUE (BUG 1, QA réelle 2026-12 — Vikings S1E1 : 10 sources devenues
 * 2) : UNE SOURCE N'EST JAMAIS SUPPRIMÉE. Toutes les sources brutes renvoyées
 * par le Player / les plugins apparaissent dans le menu :
 *  - les flux extraits (.m3u8 / .mp4) en tête, `direct: true`, badge vert ;
 *  - les lecteurs hébergeurs non extraits (iframe) en queue, `type: 'embed'`,
 *    `direct: false`, badge gris « Lecteur externe ».
 * Le flux direct est préféré automatiquement à la lecture ; l'utilisateur peut
 * toujours choisir un lecteur externe. Seuls les vrais déchets (entrées sans
 * URL, vidéos de test type Big Buck Bunny, DOUBLONS D'EMPREINTE) et — hors
 * app native — les torrents (Phase 9.1) sont retirés.
 */

import { PLAYER_URL } from './player-bridge';
import { pickStrictCandidate, sourceFingerprint } from './source-match';
import { declaredHeight } from './source-meta';

export interface ExtractedSource {
  url: string;
  hoster: string;
  lang?: string;
  quality?: string;
  type: 'hls' | 'mp4' | 'embed';
  provider?: string;
  /** Flux lisible sans relais (champ `direct` de l'API). */
  direct?: boolean;
}

export interface ExtractQuery {
  title: string;
  originalTitle?: string;
  year?: number;
  kind: 'movie' | 'series';
  imdbId?: string;
  season?: number;
  episode?: number;
  /** Obsolète (BUG 1) : plus aucun filtrage — les lecteurs hébergeurs sont
   *  TOUJOURS conservés (badge gris « Lecteur externe »). */
  embeds?: boolean;
  /** Return native sources as soon as the first provider resolves, while the
   *  remaining providers continue and call onSources with cumulative results. */
  fastOnly?: boolean;
  onSources?: (sources: ExtractedSource[]) => void;
}

const DECOY = /test-videos\.co\.uk|bigbuckbunny|big_buck_bunny/i;
const CACHE = new Map<string, { at: number; data: ExtractedSource[] }>();
// BUG 4 (QA réelle 2026-12) : les flux directs portent des jetons temporaires
// (t=…) qui expirent souvent avant 10 min — le cache servait des URLs mortes.
// 5 min aligne ce TTL sur celui des sources du catalogue (catalog.ts).
const TTL = 5 * 60 * 1000;
const KNOWN = /^(uqload|voe|dood|vidzy|vidmoly|filemoon|ansembed|vidara|streamtape|mixdrop|sibnet|sendvid|frembed|multiup|smoothpre)/i;

function hosterName(raw: string, url: string): string {
  const name = String(raw || '').trim();
  let host = '';
  let pathname = '';
  try {
    const u = new URL(url);
    host = u.hostname.replace(/^www\./, '');
    pathname = u.pathname;
  } catch {
    /* URL invalide : on garde le nom fourni */
  }
  if (/trakx\.lol$/i.test(host)) {
    const seg = pathname.replace(/\/+/g, '/').split('/').filter(Boolean)[0] || '';
    if (/^voe/i.test(seg)) return 'Voe';
    if (/^moon/i.test(seg)) return 'Dood';
    if (/^fembed/i.test(seg)) return 'Fembed';
    if (/^doo/i.test(seg)) return 'Dood';
    return 'Lecteur';
  }
  if (/multiup\./i.test(host)) return 'MultiUp';
  if (/vidmoly/i.test(host)) return 'Vidmoly';
  if (/uqload/i.test(host)) return 'Uqload';
  if (/vidzy/i.test(host)) return 'Vidzy';
  if (/ansembed/i.test(host)) return 'Ansembed';
  if (/smoothpre/i.test(host)) return 'Smoothpre';
  if (/dood|d0o0d|ds2play|dsvplay/i.test(host)) return 'Dood';
  // Phase 5.2 (QA 2026-12) : les miroirs Voe tournent leurs domaines en
  // permanence (trakx.lol, teresapoliticallearn.com, megankiddifference.com…)
  // mais gardent le chemin /e/<id> : c'est l'empreinte fiable de la famille.
  if (/^\/e\/[a-z0-9]{8,24}\/?$/i.test(pathname)) return 'Voe';
  if (KNOWN.test(name)) return name;
  return name || 'Lecteur';
}

async function getJson(url: string, ms: number): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function normTitle(s: string): string {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\u2018\u2019'`]/g, '')
    .replace(/\b(vf|vostfr|vfq|multi|french|truefrench|hd|4k|uhd)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^(le|la|les|l|un|une|des|the|a|an)\s+/, '')
    .trim()
    .replace(/\s+/g, ' ');
}

function searchVariants(p: ExtractQuery): string[] {
  const base = [p.title, p.originalTitle].filter(Boolean) as string[];
  const out: string[] = [];
  const push = (s: string) => {
    const v = s.trim().replace(/\s{2,}/g, ' ');
    if (v.length >= 2 && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  };
  for (const raw of base) {
    push(raw);
    push(
      raw
        .replace(/[,:–—-]?\s*(la\s+)?s[ée]rie\s+anim[ée]\s*$/i, '')
        .replace(/[,:–—-]?\s*(the\s+)?animated\s+series\s*$/i, '')
        .replace(/\s+animated\s*$/i, '')
        .replace(/[,:–—-]?\s*(le\s+)?dessin\s+anim[ée]\s*$/i, '')
    );
    push(raw.replace(/\./g, ' '));
    const colon = raw.split(/\s*[:–—]\s*/)[0];
    if (colon && colon.length >= 3) push(colon);
  }
  return out.slice(0, 6);
}

function pickEntry(entries: any[], p: ExtractQuery, group?: 'anime'): any | null {
  const normalized = group === 'anime' ? entries.map((e) => ({ ...e, kind: e?.kind ?? null })) : entries;
  return pickStrictCandidate(normalized, { titles: searchVariants(p), year: p.year, kind: p.kind, imdbId: p.imdbId });
}

async function sourcesForGroup(p: ExtractQuery, group?: 'anime'): Promise<ExtractedSource[]> {
  const queries = searchVariants(p);
  let pick: any = null;
  for (const q of queries) {
    const sq = new URLSearchParams({ q });
    if (group) sq.set('group', group);
    const s = await getJson(`${PLAYER_URL}/api/catalog/search?${sq.toString()}`, 15000);
    const entries: any[] = Array.isArray(s?.entries) ? s.entries : [];
    pick = pickEntry(entries, p, group);
    if (pick) break;
  }
  if (!pick?.refs?.length) return [];
  const q = new URLSearchParams({ refs: JSON.stringify(pick.refs), sa: String(p.season || 1), epi: String(p.episode || 1) });
  const r = await getJson(`${PLAYER_URL}/api/catalog/sources?${q.toString()}`, 30000);
  const list: any[] = Array.isArray(r?.sources) ? r.sources : [];
  // BUG 1 : TOUTES les sources brutes sont conservées. Une entrée dont le type
  // n'est pas hls/mp4 (iframe hébergeur) devient un lecteur externe
  // (`type: 'embed'`, `direct: false`) — jamais une source supprimée.
  return list
    .filter((x) => x?.success !== false && x?.url && !DECOY.test(String(x.url)))
    .map((x) => ({
      url: String(x.url),
      hoster: hosterName(x.hoster || x.name, String(x.url)),
      lang: x.lang || x.version || undefined,
      quality: x.quality && x.quality !== 'auto' ? x.quality : undefined,
      type: (x.type === 'hls' || x.type === 'mp4' ? x.type : 'embed') as 'hls' | 'mp4' | 'embed',
      provider: x.provider || undefined,
      direct: x.type === 'hls' || x.type === 'mp4' ? x.direct === true || x.metered === false : false,
    }));
}

const RANK: Record<string, number> = { hls: 0, mp4: 1, embed: 2 };

/**
 * Phase 9.3 (QA 2026-12) : bonus de tri par qualité. Les sources 1080p+
 * remontent dans le menu (profile `defaultQuality: '1080'` le demande) ;
 * les 720p gardent leur rang naturel. Le bonus est un offset NÉGATIF :
 * plus il est petit, plus la source sort tôt dans la liste triée.
 */
function qualitySortBonus(s: ExtractedSource): number {
  const h = declaredHeight(s.quality, s.hoster) ?? declaredHeight(s.quality, s.url);
  if (h !== undefined && h >= 1080) return -3;
  if (h !== undefined && h >= 720) return -1;
  return 0;
}

/** Phase 9.1 (QA 2026-12) : la PWA (navigateur/WebView) ne peut pas lire un
 *  torrent — seuls les clients natifs le gèrent (src-tauri/src/torrent.rs). */
function isTorrentish(url: string): boolean {
  return /^magnet:/i.test(url) || /\.torrent($|[?#])/i.test(url);
}
const IS_NATIVE_APP = typeof window !== 'undefined' && !!(window as unknown as { __TAURI__?: unknown }).__TAURI__;

/**
 * Phase 5.3 (QA 2026-12) : jeton média d'un lien hébergeur. Le même épisode
 * chez le même hébergeur apparaît souvent DEUX fois dans l'amont : le flux
 * déjà extrait (…/hls2/…/<id>_/master.m3u8) ET l'iframe d'origine
 * (embed-<id>.html). Le jeton est l'identifiant partagé des deux formes.
 */
export function mediaIdOf(url: string): string | null {
  const u = String(url || '');
  // Formes observées en réel : …/hls2/02/05876/<id>_,l,n,h,….m3u8 (Uqload),
  // …/engine/download/01/18486/<id>_n.mp4 (miroirs Voe), embed-<id>.html
  // (Uqload/Ansembed), /e/<id> (Voe et ses miroirs tournants).
  let m = u.match(/\/(?:hls2|engine)\/(?:[^/]+\/){2,3}([a-z0-9]{8,24})_/i);
  if (m) return m[1].toLowerCase();
  m = u.match(/embed-([a-z0-9]{8,24})\.html?/i);
  if (m) return m[1].toLowerCase();
  m = u.match(/\/e\/([a-z0-9]{8,24})(?:\/?#|$)/i);
  if (m) return m[1].toLowerCase();
  return null;
}

/** Clé d'hébergeur canonique pour le regroupement des panneaux. */
function hosterKeyOf(s: { hoster: string; url: string }): string {
  const h = String(s.hoster || '').toLowerCase();
  if (/ansembed|kerapoxy/.test(h)) return 'ansembed';
  if (/uqload/.test(h)) return 'uqload';
  if (/voe/.test(h)) return 'voe';
  if (/dood|d0o0d|ds2play|dsvplay/.test(h)) return 'dood';
  if (/filemoon|moon/.test(h)) return 'filemoon';
  if (/vidmoly|vidzy/.test(h)) return 'vidzy';
  if (/multiup/.test(h)) return 'multiup';
  if (/smoothpre/.test(h)) return 'smoothpre';
  try {
    return new URL(s.url).hostname.replace(/^www\./, '').split('.').slice(-2)[0].toLowerCase();
  } catch {
    return h;
  }
}

const PANEL_RANK = (t: ExtractedSource['type']) => (t === 'hls' ? 0 : t === 'mp4' ? 1 : 2);

/**
 * Phase 5.3 (mission ANSEMBED) : un seul panneau par (hébergeur, média) — le
 * flux direct gagne, l'iframe hébergeur du MÊME média disparaît. Une iframe
 * sans flux extrait reste affichée (règle BUG 1 : jamais de source perdue).
 * Jamais les deux panneaux pour le même contenu.
 */
export function dedupeProviderPanels(list: ExtractedSource[]): ExtractedSource[] {
  const bestRank = new Map<string, number>();
  for (const s of list) {
    const id = mediaIdOf(s.url);
    if (!id) continue;
    const key = `${hosterKeyOf(s)}|${id}`;
    const r = PANEL_RANK(s.type);
    const prev = bestRank.get(key);
    if (prev === undefined || r < prev) bestRank.set(key, r);
  }
  const emitted = new Set<string>();
  return list.filter((s) => {
    const id = mediaIdOf(s.url);
    if (!id) return true;
    const key = `${hosterKeyOf(s)}|${id}`;
    if (emitted.has(key)) return false;
    if (PANEL_RANK(s.type) !== bestRank.get(key)) return false;
    emitted.add(key);
    return true;
  });
}

/** Déduplique par empreinte (même hash/chemin média + même langue), garde la première. */
export function dedupeSources<T extends { url: string; lang?: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const key = sourceFingerprint(s.url, s.lang);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Fusion finale : natifs d'abord, puis Player — AUCUNE source supprimée
 * (BUG 1). Les lecteurs externes (embed) restent dans la liste, en bas du
 * menu, badge gris. Le paramètre `embeds` (obsolète) est accepté mais ignoré.
 * Phase 9.1 : les torrents/magnets ne passent QUE dans l'app native.
 */
export function mergeSourceLists(native: ExtractedSource[], player: ExtractedSource[], _embeds = false): ExtractedSource[] {
  const all = [
    ...native.map((s) => ({ ...s, direct: s.type === 'embed' ? false : true })),
    ...player.map((s) => ({ ...s, direct: s.type === 'embed' ? false : s.direct })),
  ];
  // PHASE 7.1 (QA 2026-12) : les sources « client-power » (torrents/magnets)
  // existent dans l'amont mais ne peuvent être lues que par l'app native
  // (src-tauri/src/torrent.rs). Hors natif, elles sont retirées du menu — et
  // l'utilisateur en est prévenu : PlayerBridge écoute l'événement ci-dessous
  // et affiche « N source(s) requièrent l'application native » + bouton APK.
  let dropped = 0;
  if (!IS_NATIVE_APP) {
    dropped = all.filter((s) => isTorrentish(s.url)).length;
    if (dropped > 0) {
      try {
        window.dispatchEvent(new CustomEvent('netfly:native-sources-dropped', { detail: { count: dropped } }));
      } catch { /* environnement sans événements (tests SSR) */ }
    }
  }
  const kept = all.filter((s) => (IS_NATIVE_APP || !isTorrentish(s.url)) && !!s.url);
  const nativeKeys = new Set(native.map((s) => sourceFingerprint(s.url, s.lang)));
  return dedupeProviderPanels(dedupeSources(kept)).sort((a, b) => {
    const na = nativeKeys.has(sourceFingerprint(a.url, a.lang)) ? 0 : 1;
    const nb = nativeKeys.has(sourceFingerprint(b.url, b.lang)) ? 0 : 1;
    if (na !== nb) return na - nb;
    const ra = RANK[a.type] * 2 - (a.direct && a.type === 'hls' ? 1 : 0) + qualitySortBonus(a);
    const rb = RANK[b.type] * 2 - (b.direct && b.type === 'hls' ? 1 : 0) + qualitySortBonus(b);
    return ra - rb;
  });
}

/** Sources natives, chargées paresseusement : hors application native, []. */
async function nativeSources(p: ExtractQuery, onSources?: (sources: ExtractedSource[]) => void): Promise<ExtractedSource[]> {
  if (typeof window === 'undefined' || !(window as unknown as { __TAURI__?: unknown }).__TAURI__) return [];
  try {
    const m = await import('./native-sources');
    return await m.nativeDirectSources(
      { title: p.title, originalTitle: p.originalTitle, season: p.season, episode: p.episode },
      onSources,
    );
  } catch {
    return [];
  }
}

export async function extractedSources(p: ExtractQuery): Promise<ExtractedSource[]> {
  if (!p.title) return [];
  const key = JSON.stringify(p);
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < TTL) {
    p.onSources?.(hit.data);
    return hit.data;
  }
  try {
    if (p.fastOnly) {
      const native = await nativeSources(p, (sources) => {
        if (sources.length) CACHE.set(key, { at: Date.now(), data: sources });
        p.onSources?.(sources);
      });
      if (native.length) CACHE.set(key, { at: Date.now(), data: native });
      return native;
    }
    const [native, vod, anime] = await Promise.all([
      nativeSources(p).catch(() => [] as ExtractedSource[]),
      PLAYER_URL ? sourcesForGroup(p).catch(() => [] as ExtractedSource[]) : Promise.resolve([] as ExtractedSource[]),
      PLAYER_URL ? sourcesForGroup(p, 'anime').catch(() => [] as ExtractedSource[]) : Promise.resolve([] as ExtractedSource[]),
    ]);
    const data = mergeSourceLists(native, [...vod, ...anime]);
    if (data.length) CACHE.set(key, { at: Date.now(), data });
    return data;
  } catch {
    return [];
  }
}

/** Libellé de menu : « Voe · Lecteur externe », « Ansembed · Flux direct · 1080p ».
 *  Phase 9.3 : une source 720p affiche « 720p » pour que l'utilisateur sache
 *  qu'une meilleure qualité existe peut-être dans une autre source. */
export function sourceLabel(s: ExtractedSource): string {
  if (s.type === 'embed') return `${s.hoster} · Lecteur externe`;
  const h = declaredHeight(s.quality, s.url) ?? declaredHeight(s.quality, s.hoster);
  const q = s.quality || (h !== undefined && h < 1080 ? `${h}p` : undefined);
  return `${s.hoster} · Flux direct${q ? ` · ${q}` : ''}`;
}
