import { PLAYER_URL } from './player-bridge';

/**
 * Sources extraites par le Netfly Player (via Onyx).
 *
 * 1. recherche du titre chez le Player (/api/catalog/search), groupes vod ET anime
 *    interrogés EN PARALLÈLE puis fusionnés ;
 * 2. choix STRICT de l'entrée : titre proche (normalisé) ET année compatible ;
 * 3. extraction des flux (/api/catalog/sources) ;
 * 4. leurres écartés (Voe : vidéo de test), doublons retirés, HLS puis MP4 puis lecteurs.
 *
 * Correctifs vérifiés sur l'API de production (Gravity Falls, The Promised Neverland,
 * Outer Banks S1É1, Mr Bean) :
 *
 * a) Noms d'hébergeur mensongers. L'API renvoie `hoster:"Dood"` pour des URL
 *    `trakx.lol/voe1/...` (Voe), `trakx.lol/moon2/...` (DoodStream) et `1.multiup.us/e/...`
 *    (MultiUp). Le menu affichait donc trois « Dood » dont deux n'en sont pas, et un
 *    clic échouait sans raison visible. hosterName() reconnaît maintenant ces domaines.
 *
 * b) Recherche trop stricte. « Mr Bean Animated » renvoie 0 entrée : le catalogue
 *    connaît « Mr. Bean » (tmdb 4327). On tente donc aussi des variantes nettoyées
 *    (suffixes « animated », « la série animée », « the animated series », ponctuation).
 *
 * c) Ordre des sources. Une même source peut exister en HLS direct ET en lecteur
 *    (Ansembed, Uqload). Les flux marqués `direct` (donc sans relais) passent devant,
 *    puis les autres HLS, puis MP4, puis les lecteurs.
 *
 * La clé d'API reste côté serveur du Player. En cas d'échec, renvoie [].
 */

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
  /** Titre original (IMDb) : souvent celui qu'utilisent les sites anime. */
  originalTitle?: string;
  year?: number;
  kind: 'movie' | 'series';
  season?: number;
  episode?: number;
  /** Garder aussi les lecteurs hébergeurs (iframe) en repli. Défaut : false. */
  embeds?: boolean;
}

const DECOY = /test-videos\.co\.uk|bigbuckbunny|big_buck_bunny/i;
const CACHE = new Map<string, { at: number; data: ExtractedSource[] }>();
const TTL = 10 * 60 * 1000;
const KNOWN = /^(uqload|voe|dood|vidzy|vidmoly|filemoon|ansembed|vidara|streamtape|mixdrop|sibnet|sendvid|frembed|multiup|smoothpre)/i;

/**
 * Vrai nom de l'hébergeur à partir de l'URL. L'API se trompe souvent : tous les
 * liens `trakx.lol` sont étiquetés « Dood » alors que le segment de chemin dit
 * lequel c'est réellement (voe1 → Voe, moon2 → DoodStream, fembed44 → Fembed).
 * Voe change aussi de domaine en permanence (megankiddifference.com,
 * shannonpersonalcost.com, teresapoliticallearn.com…) : le format /e/<id> le trahit.
 */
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

  // Relais trakx.lol : le segment de chemin donne le vrai hébergeur.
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
  // Domaine jetable de Voe : /e/<id alphanumérique>
  if (/^\/e\/[a-z0-9]{10,16}\/?$/i.test(pathname)) return 'Voe';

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

/**
 * Variantes de recherche, de la plus précise à la plus large.
 * « Mr Bean Animated » / « Mr. Bean, la série animée » → « Mr Bean ».
 */
function searchVariants(p: ExtractQuery): string[] {
  const base = [p.title, p.originalTitle].filter(Boolean) as string[];
  const out: string[] = [];
  const push = (s: string) => {
    const v = s.trim().replace(/\s{2,}/g, ' ');
    if (v.length >= 2 && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  };
  for (const raw of base) {
    push(raw);
    // Suffixes « série animée » dans les deux langues.
    push(
      raw
        .replace(/[,:–—-]?\s*(la\s+)?s[ée]rie\s+anim[ée]e\s*$/i, '')
        .replace(/[,:–—-]?\s*(the\s+)?animated\s+series\s*$/i, '')
        .replace(/\s+animated\s*$/i, '')
        .replace(/[,:–—-]?\s*(le\s+)?dessin\s+anim[ée]\s*$/i, '')
    );
    // Ponctuation et articles collés : « Mr. Bean » ↔ « Mr Bean ».
    push(raw.replace(/\./g, ' '));
    // Partie avant les deux-points : « Maquia: When… » → « Maquia ».
    const colon = raw.split(/\s*[:–—]\s*/)[0];
    if (colon && colon.length >= 3) push(colon);
  }
  return out.slice(0, 6);
}

function titleMatches(entryTitle: string, wanted: string[]): boolean {
  const e = normTitle(entryTitle);
  if (!e) return false;
  return wanted.some((w) => {
    if (!w) return false;
    if (e === w) return true;
    const pad = (x: string) => ` ${x} `;
    return pad(e).includes(pad(w)) || pad(w).includes(pad(e));
  });
}

function pickEntry(entries: any[], p: ExtractQuery, group?: 'anime'): any | null {
  const wanted = searchVariants(p).map((t) => normTitle(t)).filter(Boolean);
  const byTitle = entries.filter((e) => titleMatches(e?.title || e?.name || '', wanted));
  if (!byTitle.length) return null;

  const byKind = group === 'anime'
    ? byTitle
    : byTitle.filter((e) => (p.kind === 'movie' ? e?.kind === 'movie' : e?.kind !== 'movie'));
  if (!byKind.length) return null;

  if (!p.year) return byKind[0];
  const ok = byKind.filter((e) => !e?.year || Math.abs(Number(e.year) - p.year!) <= 1);
  // Année absente du catalogue (fréquent chez french-stream) : on garde quand même
  // la meilleure correspondance de titre plutôt que de rendre une liste vide.
  const pool = ok.length ? ok : byKind;
  const exact = pool.find((e) => wanted.includes(normTitle(e?.title || e?.name || '')));
  return exact || pool[0];
}

async function sourcesForGroup(p: ExtractQuery, group?: 'anime'): Promise<ExtractedSource[]> {
  const withEmbeds = p.embeds === true;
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

  const q = new URLSearchParams({
    refs: JSON.stringify(pick.refs),
    sa: String(p.season || 1),
    epi: String(p.episode || 1),
  });
  const r = await getJson(`${PLAYER_URL}/api/catalog/sources?${q.toString()}`, 30000);
  const list: any[] = Array.isArray(r?.sources) ? r.sources : [];

  return list
    .filter((x) => x?.success !== false && x?.url && !DECOY.test(String(x.url)))
    .filter((x) => x.type === 'hls' || x.type === 'mp4' || (withEmbeds && x.type === 'embed'))
    .map((x) => ({
      url: String(x.url),
      hoster: hosterName(x.hoster || x.name, String(x.url)),
      lang: x.lang || x.version || undefined,
      quality: x.quality && x.quality !== 'auto' ? x.quality : undefined,
      type: x.type as 'hls' | 'mp4' | 'embed',
      provider: x.provider || undefined,
      direct: x.direct === true || x.metered === false,
    }));
}

const RANK: Record<string, number> = { hls: 0, mp4: 1, embed: 2 };

export async function extractedSources(p: ExtractQuery): Promise<ExtractedSource[]> {
  if (!PLAYER_URL || !p.title) return [];
  const key = JSON.stringify(p);
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;

  try {
    const [vod, anime] = await Promise.all([
      sourcesForGroup(p).catch(() => [] as ExtractedSource[]),
      sourcesForGroup(p, 'anime').catch(() => [] as ExtractedSource[]),
    ]);
    const seen = new Set<string>();
    const data = [...vod, ...anime]
      .filter((s) => (seen.has(s.url) ? false : (seen.add(s.url), true)))
      // Flux direct d'abord (pas de relais), puis HLS, MP4, lecteurs.
      .sort((a, b) => {
        const ra = RANK[a.type] * 2 - (a.direct && a.type === 'hls' ? 1 : 0);
        const rb = RANK[b.type] * 2 - (b.direct && b.type === 'hls' ? 1 : 0);
        return ra - rb;
      });
    CACHE.set(key, { at: Date.now(), data });
    return data;
  } catch {
    return [];
  }
}

/** Libellé de menu : « Voe · Lecteur », « Ansembed · Flux direct · 1080p ». */
export function sourceLabel(s: ExtractedSource): string {
  if (s.type === 'embed') return `${s.hoster} · Lecteur`;
  return `${s.hoster} · Flux direct${s.quality ? ` · ${s.quality}` : ''}`;
}
