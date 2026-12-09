export type MediaKind = 'movie' | 'series';

export interface MatchCandidate {
  title?: string;
  name?: string;
  year?: number | string | null;
  kind?: string | null;
  type?: string | null;
  imdb_id?: string | null;
  imdbId?: string | null;
  imdb?: string | null;
}

export interface StrictMatchRequest {
  titles: string[];
  year?: number;
  kind: MediaKind;
  imdbId?: string;
}

const normalizeImdb = (value?: string | null) => {
  const m = String(value || '').toLowerCase().match(/tt\d{5,12}/);
  return m?.[0] || '';
};

const normalizeKind = (value?: string | null): MediaKind | '' => {
  const v = String(value || '').toLowerCase();
  if (/movie|film/.test(v)) return 'movie';
  if (/series|tv|show|anime/.test(v)) return 'series';
  return '';
};

export function normalizeSourceTitle(value: string): string {
  return String(value || '')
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

function titleMatches(candidate: string, wanted: string[]): boolean {
  const c = normalizeSourceTitle(candidate);
  if (!c) return false;
  return wanted.some((raw) => {
    const w = normalizeSourceTitle(raw);
    if (!w) return false;
    if (c === w) return true;
    const pad = (x: string) => ` ${x} `;
    return pad(c).includes(pad(w)) || pad(w).includes(pad(c));
  });
}

/**
 * Matching strict des catalogues tiers.
 * - un IMDb différent est toujours rejeté ;
 * - film et série ne se mélangent jamais quand le type est fourni ;
 * - une année fournie doit être compatible (±1), sans fallback vers une année
 *   explicitement différente ;
 * - si plusieurs homonymes restent sans IMDb/année, aucun choix arbitraire.
 */
export function pickStrictCandidate<T extends MatchCandidate>(items: T[], req: StrictMatchRequest): T | null {
  const wantedImdb = normalizeImdb(req.imdbId);
  let pool = items.filter((item) => titleMatches(item.title || item.name || '', req.titles));

  pool = pool.filter((item) => {
    const kind = normalizeKind(item.kind || item.type);
    return !kind || kind === req.kind;
  });

  if (wantedImdb) {
    const exact = pool.filter((item) => normalizeImdb(item.imdb_id || item.imdbId || item.imdb) === wantedImdb);
    if (exact.length) pool = exact;
    else pool = pool.filter((item) => !normalizeImdb(item.imdb_id || item.imdbId || item.imdb));
  }

  if (req.year) {
    pool = pool.filter((item) => {
      if (item.year == null || item.year === '') return true;
      const year = Number(item.year);
      return Number.isFinite(year) && Math.abs(year - req.year!) <= 1;
    });
  }

  if (!pool.length) return null;
  const exactTitle = pool.filter((item) => req.titles.some((t) => normalizeSourceTitle(item.title || item.name || '') === normalizeSourceTitle(t)));
  if (exactTitle.length) pool = exactTitle;

  if (pool.length > 1) {
    const identified = pool.filter((item) => normalizeImdb(item.imdb_id || item.imdbId || item.imdb));
    if (wantedImdb && identified.length === 1) return identified[0];
    const dated = pool.filter((item) => item.year != null && item.year !== '');
    if (req.year && dated.length === 1) return dated[0];
    return null;
  }
  return pool[0];
}

function normalizeLang(value?: string): string {
  const v = String(value || '').toLowerCase().replace(/[^a-z]/g, '');
  if (v.includes('vostfr')) return 'vostfr';
  if (v.includes('vfq')) return 'vfq';
  if (v.includes('vf')) return 'vf';
  if (v.includes('vo')) return 'vo';
  return v || 'unknown';
}

/** Même hash/chemin média + même langue = une seule source. */
export function sourceFingerprint(url: string, language?: string): string {
  const lang = normalizeLang(language);
  const magnet = String(url).match(/(?:btih:)([a-f0-9]{32,40})/i)?.[1]?.toLowerCase();
  if (magnet) return `btih:${magnet}|${lang}`;
  try {
    const u = new URL(url);
    const stable = `${u.hostname.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
    return `${stable}|${lang}`;
  } catch {
    return `${String(url).split(/[?#]/)[0].toLowerCase()}|${lang}`;
  }
}
