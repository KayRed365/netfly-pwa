/**
 * Feature A (mission Phase 2) — section « My Torrent ».
 *
 * Coller un magnet → reconnaissance du titre (décodage `dn=` + recherche dans
 * le vrai catalogue Netfly /api/v2/search, qui indexe le même univers TMDB/
 * IMDb que les fiches) → cover, année, synopsis → deux actions :
 *   « Regarder en streaming » (moteur librqbit natif → player PWA in-app) ;
 *   « Télécharger » (moteur natif, fichiers dans AppData/Netfly/Downloads,
 *   app-only — Feature B).
 * La liste est persistée en localStorage ; tant que la section est ouverte,
 * le moteur natif partage (seeding) le torrent en cours — comme TorraStream.
 * Zéro mock : la recherche passe par le vrai catalogue.
 */

export interface MyTorrent {
  magnet: string;
  infoHash?: string;
  /** Technique lisible extraite du nom brut (« 1080p · 9.07 GB »). */
  tech?: string;
  /** Nom brut décodé du magnet (dn=) — avant reconnaissance. */
  rawName?: string;
  title?: string;
  year?: number;
  poster?: string;
  synopsis?: string;
  kind?: string;
  token?: string;
  addedAt: number;
}

import { activeProfileId } from '@/lib/profile-storage';

const KEY = 'netfly_my_torrents_v1';

// P0-5 (Phase 5.4) : la liste « Mes Torrents » appartient AU PROFIL —
// readScoped porte la clé par profil actif et migre la liste globale
// historique une seule fois (aucune perte au passage).
const scoped = () => `${KEY}::${activeProfileId() || 'anon'}`;
const readKey = (): string => {
  const k = scoped();
  try {
    if (localStorage.getItem(k) === null && localStorage.getItem(KEY) !== null) {
      localStorage.setItem(k, localStorage.getItem(KEY) as string);
    }
  } catch { /* ignore */ }
  return k;
};

/** Décode un magnet : infoHash + nom affichable (dn=, sinon torrent <nom>). */
export function parseMagnet(input: string): { magnet: string; infoHash?: string; rawName?: string } {
  const magnet = String(input || '').trim();
  const m = /^(magnet:\?xt=urn:(?:btih|sha1|sha256):[0-9a-z]{32,64})([^\s]*)/i.exec(magnet);
  if (!m) return { magnet };
  let infoHash: string | undefined;
  let rawName: string | undefined;
  try {
    const q = new URLSearchParams(m[2].replace(/^\?/, ''));
    infoHash = m[1].split(':').pop() || undefined;
    rawName = q.get('dn') || undefined;
  } catch {
    infoHash = m[1].split(':').pop();
  }
  return { magnet, infoHash, rawName };
}

export function listMyTorrents(): MyTorrent[] {
  try {
    const raw = localStorage.getItem(readKey());
    const arr = raw ? (JSON.parse(raw) as MyTorrent[]) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveMyTorrent(t: MyTorrent): MyTorrent[] {
  const list = listMyTorrents().filter((x) => x.magnet !== t.magnet);
  const next = [t, ...list].slice(0, 50);
  try {
    localStorage.setItem(readKey(), JSON.stringify(next));
  } catch { /* quota : la session reste utilisable */ }
  return next;
}

export function removeMyTorrent(magnet: string): MyTorrent[] {
  const next = listMyTorrents().filter((x) => x.magnet !== magnet);
  try {
    localStorage.setItem(readKey(), JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}

export interface TorrentMeta {
  token?: string;
  title: string;
  year?: number;
  poster?: string;
  kind?: string;
  synopsis?: string;
  /** Noms des 3 premiers membres du casting (mission 2.1 : fiche complète). */
  cast?: string[];
  /** Technique extraite du nom brut (2160p, 9.07 GB, seeders…). */
  tech?: string;
}

/** Reconnaissance : titre nettoyé → vrai catalogue (/api/v2/search). */
export async function lookupTorrentMeta(raw: string): Promise<TorrentMeta | null> {
  // « Spider-Man.Brand.New.Day.2026.1080p.MULTI… » → « Spider Man Brand New Day »
  let guess = String(raw || '')
    .replace(/\.(mkv|mp4|avi|webm|torrent)$/i, '')
    .replace(/[.\-_]+/g, ' ')
    .replace(/\b(1080p|2160p|720p|480p|4k|x264|x265|h\.?264|h\.?265|hevc|avc|aac5?(\.1)?|dts(-?hd)?(\.ma)?|ac3|ddp?5\.1|hdr10(\+)?|dv|web[- ]?dl|webrip|bdrip|dvdrip|brrip|bluray|remux|hdtv|multi|vff|vfq|vostfr|truefrench|french|ita|ntsc|pal|secam|proper|repack|extended|remastered)\b/gi, ' ')
    .replace(/\b\d+(\.\d+)?\s?(gb|mb|gib|mib)\b/gi, ' ')
    .replace(/\b\d{1,2}h\d{1,2}m?\b/gi, ' ')
    .replace(/👤\s*\d[\d ]*/g, ' ')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/\bs\d{1,2}\s?[eé]\d{1,2}\b/gi, ' ')
    .replace(/(^|\s)\d(\s|$)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!guess) return null;
  // Année pour l'affichage (la première trouvée avant nettoyage).
  const ym = /(?:^|[\s.\-])(19\d{2}|20\d{2})(?:[\s.\-]|$)/.exec(String(raw || ''));
  const year = ym ? Number(ym[1]) : undefined;
  const tech = describeTech(String(raw || ''));
  try {
    const r = await fetch(`/api/v2/search?q=${encodeURIComponent(guess)}`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return { title: guess, year, tech };
    // L'API /v2/search renvoie un OBJET {count, items, query} (_respond_list),
    // jamais un tableau nu : le Array.isArray sur le corps entier rejetait
    // TOUTE réponse valide -> fiche dégradée systématique (mesuré prod 20/12,
    // /api/v2/search?q=Vikings 200 {count:7} puis modal sans cover/synopsis).
    const payload = (await r.json().catch(() => null)) as
      | Array<Record<string, unknown>>
      | { items?: Array<Record<string, unknown>> }
      | null;
    const items = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.items)
        ? payload.items
        : null;
    if (!items || !items.length) return { title: guess, year, tech };
    const norm = (s: unknown) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const target = norm(guess);
    const scored = items
      .map((it) => {
        const t = norm(it.title) || norm(it.original_title);
        const overlap = t && (t.includes(target) || target.includes(t)) ? 2 : 0;
        const yv = Number(it.year) || 0;
        const yOk = year && yv ? (Math.abs(yv - year) <= 1 ? 2 : -1) : 0;
        return { it, score: overlap + yOk };
      })
      .sort((a, b) => b.score - a.score);
    const best = scored[0]?.it || items[0];
    const poster = (best.poster as { card?: string } | undefined)?.card;
    const base: TorrentMeta = {
      token: best.id ? String(best.id) : undefined,
      title: (best.title as string) || guess,
      year: (best.year as number) || year,
      kind: (best.kind as string) || undefined,
      poster,
      synopsis: (best.synopsis as string) || undefined,
      tech,
    };
    // Mission 2.1 : fiche COMPLÈTE — synopsis, casting, année, type. La
    // fiche détaillée (/v2/title/<token>) est la seule à porter le casting
    // et le vrai synopsis ; un échec reste non bloquant (niveau search).
    if (base.token) {
      // 2.1 (Phase 2.2) : retry ×2 — le premier appel après un redémarrage
      // Railway dépassait le timeout (fiche dégradée mesurée en prod 20/12).
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const dr = await fetch(`/api/v2/title/${encodeURIComponent(base.token)}`, { signal: AbortSignal.timeout(15_000) });
          if (dr.ok) {
            const d = (await dr.json()) as Record<string, unknown>;
            const posterDet = (d.poster as { card?: string } | undefined)?.card;
            const cast = Array.isArray(d.cast)
              ? (d.cast as Array<{ name?: string }>).map((p) => p.name).filter(Boolean).slice(0, 3)
              : undefined;
            return {
              ...base,
              title: (d.title as string) || base.title,
              year: (d.year as number) || base.year,
              poster: posterDet || base.poster,
              synopsis: (d.synopsis as string) || base.synopsis,
              cast: cast && cast.length ? cast : base.cast,
            };
          }
        } catch { /* fiche indisponible : on réessaie puis on reste au niveau search */ }
        if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
      }
    }
    return base;
  } catch {
    return { title: guess, year, tech };
  }
}

/** 2.2 : technique lisible depuis le nom brut — « 2160p · 9.07 GB · 2 seeders ». */
export function describeTech(raw: string): string | undefined {
  const t = String(raw || '');
  const bits: string[] = [];
  const q = /(\d{3,4})\s?p\b/i.exec(t);
  if (q) bits.push(`${q[1]}p`);
  const sz = /([\d.,]+)\s?(gb|mb)\b/i.exec(t);
  if (sz) bits.push(`${sz[1].replace(/^[.,]+|[.,]+$/g, '').replace(',', '.')} ${sz[2].toUpperCase()}`);
  const sd = /👤\s*(\d[\d ]*)/.exec(t) || /(\d[\d ]*)\s*seed(?:ers)?\b/i.exec(t);
  if (sd) bits.push(`${sd[1].trim()} seeders`);
  return bits.length ? bits.join(' · ') : undefined;
}
