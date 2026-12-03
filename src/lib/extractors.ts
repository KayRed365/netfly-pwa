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
 * Lecteurs hébergeurs (type « embed ») : avant, ils étaient TOUS jetés. Sur un anime
 * (ex. The Promised Neverland S1É1) il ne restait que les 2 flux Ansembed extraits côté
 * serveur ; si ces flux refusent le navigateur, la fiche n'avait plus aucune issue alors
 * que Voe, Uqload et Vidmoly existaient chez AnimeSama. Ils sont maintenant conservés et
 * placés APRÈS les flux directs : le Player les ouvre en iframe si les flux échouent.
 * Passer `embeds: false` pour n'obtenir que des flux synchronisables (Watch Party).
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
}

export interface ExtractQuery {
  title: string;
  /** Titre original (IMDb) : souvent celui qu'utilisent les sites anime. */
  originalTitle?: string;
  year?: number;
  kind: 'movie' | 'series';
  season?: number;
  episode?: number;
  /** Garder les lecteurs hébergeurs (iframe) en repli. Défaut : true. */
  embeds?: boolean;
}

const DECOY = /test-videos\.co\.uk|bigbuckbunny|big_buck_bunny/i;
const CACHE = new Map<string, { at: number; data: ExtractedSource[] }>();
const TTL = 10 * 60 * 1000;
const KNOWN = /^(uqload|voe|dood|vidzy|vidmoly|filemoon|ansembed|vidara|streamtape|mixdrop|sibnet|sendvid|frembed)/i;

/** Voe change de domaine en permanence (megankiddifference.com, shannonpersonalcost.com…) :
 *  son format d'embed /e/<12 caractères> permet de le reconnaître et de l'afficher sous son vrai nom. */
function hosterName(raw: string, url: string): string {
  const name = String(raw || '').trim();
  if (KNOWN.test(name)) return name;
  try {
    const u = new URL(url);
    if (/vidmoly/i.test(u.hostname)) return 'Vidmoly';
    if (/^\/e\/[a-z0-9]{10,14}\/?$/i.test(u.pathname)) return 'Voe';
  } catch {
    /* ignore */
  }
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

/** Correspondance de titre : égalité, ou l'un contient l'autre (mots entiers). */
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
  const wanted = [p.title, p.originalTitle].filter(Boolean).map((t) => normTitle(t as string));
  const byTitle = entries.filter((e) => titleMatches(e?.title || e?.name || '', wanted));
  if (!byTitle.length) return null;

  const byKind = group === 'anime'
    ? byTitle
    : byTitle.filter((e) => (p.kind === 'movie' ? e?.kind === 'movie' : e?.kind !== 'movie'));
  if (!byKind.length) return null;

  if (!p.year) return byKind[0];
  const ok = byKind.filter((e) => !e?.year || Math.abs(Number(e.year) - p.year!) <= 1);
  if (!ok.length) return null;
  const exact = ok.find((e) => wanted.includes(normTitle(e?.title || e?.name || '')));
  return exact || ok[0];
}

async function sourcesForGroup(p: ExtractQuery, group?: 'anime'): Promise<ExtractedSource[]> {
  const withEmbeds = p.embeds !== false;
  const queries = Array.from(new Set([p.title, p.originalTitle].filter(Boolean))) as string[];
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
      .sort((a, b) => RANK[a.type] - RANK[b.type]);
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
