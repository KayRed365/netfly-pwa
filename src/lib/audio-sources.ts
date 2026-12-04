import type { BridgeSource } from './player-bridge';

/**
 * Pistes audio externes tirées des AUTRES sources du même titre/épisode.
 *
 * Cas d'usage : la vidéo en VO 1080p (HLS, torrent MKV…) et la voix française
 * qui n'existe que sur une autre source MP4 en VF. Le Player lit le MP4 dans
 * un <audio> séparé et le cale sur la vidéo avec un décalage réglable.
 *
 * Une page embed Uqload n'est PAS une piste audio. Seule l'URL média finale
 * avec un chemin .mp4 explicite est acceptée.
 */
export interface ExternalAudioTrack {
  url: string;
  label: string;
  lang: string;
  offset: number;
}

const LANG_LABEL: Record<string, string> = {
  vf: 'VF', fr: 'VF', fra: 'VF', fre: 'VF', vff: 'VF', vfq: 'VFQ',
  vo: 'VO', en: 'VO', eng: 'VO', vostfr: 'VOSTFR', vl: 'VL', lv: 'VL',
};

export function langKey(lang?: string): string {
  const k = String(lang || '').trim().toLowerCase();
  if (!k) return '';
  if (/vostfr/.test(k)) return 'vostfr';
  if (/^(vf|vff|fr|fra|fre|fran)/.test(k)) return 'vf';
  if (/^(vo|en|eng|ov|oc|orig)/.test(k)) return 'vo';
  if (/^(vl|lv)$/.test(k)) return 'vl';
  return k;
}

/** Accepte uniquement une URL de média MP4 finale, jamais une page embed. */
const isMp4 = (raw: string): boolean => {
  try {
    const u = new URL(raw);
    return /^https?:$/.test(u.protocol) && /\.mp4$/i.test(u.pathname);
  } catch {
    return false;
  }
};

function hoster(url: string): string {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '');
    const name = h.split('.').slice(-2, -1)[0] || h;
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return 'Source';
  }
}

/**
 * Pistes audio proposées pour la source `current` : les MP4 des autres sources,
 * en priorité ceux dont la langue diffère de la source courante.
 */
export function externalAudioFor(list: BridgeSource[], current: number): ExternalAudioTrack[] {
  const cur = list[current];
  const curLang = langKey(cur?.lang);
  const seen = new Set<string>();
  const out: ExternalAudioTrack[] = [];
  list.forEach((s, i) => {
    if (i === current || !s?.url || !isMp4(s.url)) return;
    const key = langKey(s.lang) || 'und';
    const dedupe = `${key}:${s.url}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    const tag = LANG_LABEL[key] || (s.lang ? s.lang.toUpperCase() : 'Audio');
    out.push({ url: s.url, label: `${tag} · ${hoster(s.url)}`, lang: key, offset: 0 });
  });
  // Langue différente de la vidéo d'abord : c'est l'usage principal (VF sur VO).
  out.sort((a, b) => Number(a.lang === curLang) - Number(b.lang === curLang));
  return out.slice(0, 6);
}
