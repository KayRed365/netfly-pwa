/**
 * Mixage audio VO/VF côté PWA (QA 2026-12, CHANTIER 5).
 *
 * Le player distant (iframe) expose `volume`/`mute` via le pont netfly-embed :
 * le volume « VO » = volume de la vidéo. La piste « VF » externe est jouée par
 * un élément <audio> DU HOST, calé sur l'horloge vidéo (messages progress /
 * seeked / pause) avec un offset réglable ±30 s.
 *
 * Deux familles de pistes externes :
 *  1. MP4 direct d'une autre source du même titre (instantané) ;
 *  2. extraction serveur FFmpeg (-map 0:a:0 -vn -c:a copy) de N'IMPORTE
 *     quelle autre source directe (HLS compris) via BFF /audio-extract ->
 *     /audio-stream/<id> — le résolveur JVM (Railway) télécharge, extrait et
 *     sert l'AAC.
 */

import type { BridgeSource } from './player-bridge';

export interface AudioTrackCandidate {
  /** Index de la source d'origine dans la liste du lecteur. */
  sourceIndex: number;
  url: string;
  label: string;
  lang: string;
  /** 'direct-mp4' : lisible tel quel ; 'extract' : nécessite un job serveur. */
  kind: 'direct-mp4' | 'extract';
}

export interface AudioMixState {
  url: string;
  label: string;
  volume: number;
  offset: number;
}

/** P1-7 (mission régression 19/12) : labels EXPLICITES — « Français (VF) »,
 *  « English (VO) » — et TOUTES les langues audio utilisables (ES, DE, IT,
 *  PT, RU, JA…), pas juste FR/EN. Les clés sont testées par préfixe : les
 *  variantes régionales (fr-CA, pt-BR, ja-JP…) tombent dans le bon libellé. */
const LANG_LABEL: Record<string, string> = {
  vf: 'Français (VF)', fr: 'Français (VF)', fra: 'Français (VF)', fre: 'Français (VF)', vff: 'Français (VF)',
  vfq: 'Français (VFQ)', 'fr-ca': 'Français (VFQ)',
  vo: 'Version originale (VO)', en: 'English (VO)', eng: 'English (VO)',
  es: 'Español', esp: 'Español', 'es-419': 'Español (LatAm)',
  de: 'Deutsch', deu: 'Deutsch', ger: 'Deutsch',
  it: 'Italiano', ita: 'Italiano',
  pt: 'Português', por: 'Português', 'pt-br': 'Português (Brasil)',
  ru: 'Русский', rus: 'Русский',
  ja: '日本語', jpn: '日本語', 'ja-jp': '日本語',
  zh: '中文', zho: '中文', cmn: '中文',
  ko: '한국어', kor: '한국어',
  ar: 'العربية', ara: 'العربية',
  hi: 'हिन्दी', hin: 'हिन्दी',
  nl: 'Nederlands', nld: 'Nederlands', dut: 'Nederlands',
  pl: 'Polski', pol: 'Polski',
  tr: 'Türkçe', tur: 'Türkçe',
  sv: 'Svenska', swe: 'Svenska',
  no: 'Norsk', nob: 'Norsk',
  da: 'Dansk', dan: 'Dansk',
  fi: 'Suomi', fin: 'Suomi',
  cs: 'Čeština', ces: 'Čeština',
  el: 'Ελληνικά', ell: 'Ελληνικά',
  he: 'עברית', heb: 'עברית',
  th: 'ไทย', tha: 'ไทย',
  vostfr: 'VOSTFR', vl: 'VL', lv: 'VL',
  ad: 'Audiodescription',
};

export function langLabel(lang?: string): string {
  const k = String(lang || '').trim().toLowerCase();
  if (!k) return 'Audio';
  if (LANG_LABEL[k]) return LANG_LABEL[k];
  for (const [needle, out] of Object.entries(LANG_LABEL)) {
    if (k.startsWith(needle)) return out;
  }
  return k.toUpperCase();
}

function hosterOf(url: string): string {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '');
    const name = h.split('.').slice(-2, -1)[0] || h;
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch { return 'Source'; }
}

const isMp4 = (raw: string): boolean => {
  try { return /^https?:$/.test(new URL(raw).protocol) && /\.mp4$/i.test(new URL(raw).pathname); }
  catch { return false; }
};

/**
 * Pistes audio externes candidates pour mixer avec la source courante :
 * les autres sources DU MÊME titre, langue différente en priorité. Un MP4
 * est lisible directement ; tout autre flux direct (HLS) passe par
 * l'extraction serveur.
 */
export function audioTrackCandidates(list: BridgeSource[], current: number): AudioTrackCandidate[] {
  const cur = list[current];
  const curLang = String(cur?.lang || '').trim().toLowerCase() || 'und';
  const seen = new Set<string>();
  const out: AudioTrackCandidate[] = [];
  list.forEach((s, i) => {
    if (i === current || !s?.url || !/^https?:\/\//i.test(s.url)) return;
    // Seules les sources DIRECTES (mp4/hls) portent une piste audio exploitable
    // — une page embed (iframe hébergeur) n'est pas un média.
    if (!isMp4(s.url) && !/\.m3u8(\?|$)/i.test(s.url.split('#')[0])) return;
    const lang = String(s.lang || '').trim().toLowerCase() || 'und';
    const key = `${lang}:${s.url}`;
    if (seen.has(key)) return;
    seen.add(key);
    const tag = langLabel(s.lang);
    out.push({
      sourceIndex: i,
      url: s.url,
      label: `${tag} · ${hosterOf(s.url)}`,
      lang,
      kind: isMp4(s.url) ? 'direct-mp4' : 'extract',
    });
  });
  // Langue différente de la vidéo d'abord : c'est l'usage principal (VF sur VO).
  out.sort((a, b) => Number(a.lang === curLang) - Number(b.lang === curLang));
  return out.slice(0, 8);
}

/** Réponse BFF /audio-extract / /audio-status. */
interface AudioJobResponse {
  ok?: boolean;
  audioId?: string;
  audioUrl?: string;
  status?: 'running' | 'done' | 'error';
  bytes?: number;
  error?: string;
}

export interface ServerAudioResult {
  /** URL BFF lisible par le <audio> (/audio-stream/<id>, Range + CORS). */
  url: string;
  /** Octets d'AAC déjà produits par le résolveur au moment du retour. */
  bytes: number;
  /** true quand l'extraction serveur est terminée (cache complet). */
  done: boolean;
}

/**
 * Lance l'extraction serveur d'une piste audio et rend le flux AAC DÈS QUE
 * LE SON EST DISPONIBLE — pas à la fin du job.
 *
 * P0-5 (mission régression 19/12) : l'ancien poll s'exécutait toutes les
 * 3 SECONDES — même quand le résolveur avait déjà produit 10 Mo à 500 ms
 * (preuve prod du 19/12 : audioId afff927ed-1s7s, bytes=9 961 472 au 1er
 * poll, Range 206 vérifié curl), l'attente client ajoutait 3 s à chaque
 * étape. Désormais : 1er poll à 400 ms, puis 700 ms ; chaque lecture passe
 * la progression (octets) à `onProgress` pour la barre « Extraction audio :
 * X% — lecture en cours » ; seuil de bascule inchangé (16 Ko de frames ADTS
 * valides, « tail -f » du .part.aac côté BFF).
 */
export async function extractServerAudio(
  url: string,
  referer?: string,
  budgetMs = 210_000,
  onProgress?: (bytes: number, done: boolean) => void,
): Promise<ServerAudioResult | null> {
  const qs = (o: Record<string, string | undefined>) =>
    Object.entries(o).filter(([, v]) => !!v).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
  try {
    const start = await fetch(`/audio-extract?${qs({ url, referer })}`, { signal: AbortSignal.timeout(40_000) });
    if (!start.ok) return null;
    const job = (await start.json()) as AudioJobResponse;
    if (!job?.ok || !job.audioId) return null;
    const firstPollMs = 400;
    const pollMs = 700;
    const t0 = Date.now();
    let first = true;
    while (Date.now() - t0 < budgetMs) {
      await new Promise((r) => setTimeout(r, first ? firstPollMs : pollMs));
      first = false;
      const st = await fetch(`/audio-status?id=${encodeURIComponent(job.audioId)}`, { signal: AbortSignal.timeout(20_000) });
      if (!st.ok) return null;
      const s = (await st.json()) as AudioJobResponse;
      // CI 50399087754 : le résolveur renvoie son chemin INTERNE
      // (/audio/file/<id>) dans audioUrl — résolu par le navigateur contre le
      // domaine PWA, il servait index.html au <audio> (paused=true, aucun
      // son). Le seul point d'entrée client valable est le BFF :
      // /audio-stream/<id> (Range + CORS + streaming du .part.aac).
      if (s.status === 'done') {
        onProgress?.(typeof s.bytes === 'number' ? s.bytes : 0, true);
        return { url: `/audio-stream/${job.audioId}`, bytes: typeof s.bytes === 'number' ? s.bytes : 0, done: true };
      }
      // CHANTIER 13 : STREAMING PUR — on ne attend PAS la fin du téléchargement.
      // Dès que le resolver a écrit >= 16 Ko de frames ADTS valides dans le
      // .part.aac, /audio-stream bascule en mode chunked « tail -f » : le
      // <audio> lit en direct pendant que FFmpeg continue d'extraire.
      if (s.status === 'running' && typeof s.bytes === 'number') {
        if (s.bytes >= 16_384) {
          console.info(`[audio-mix] streaming progressif démarré à ${s.bytes} o (extraction toujours en cours)`);
          return { url: `/audio-stream/${job.audioId}`, bytes: s.bytes, done: false };
        }
        onProgress?.(s.bytes, false);
      }
      if (s.status === 'error') { console.warn(`[audio-mix] extraction serveur échouée : ${s.error || '?'}`); return null; }
    }
    console.warn('[audio-mix] extraction serveur : délai dépassé');
    return null;
  } catch (e) {
    console.warn('[audio-mix] extraction serveur indisponible :', e);
    return null;
  }
}

/** Borne l'offset de synchronisation à ±30 s (spéc mission). */
export function clampOffset(v: number): number {
  return Math.max(-30, Math.min(30, Number.isFinite(v) ? v : 0));
}
