/**
 * Pipeline de lecture partagé (BUG 5, QA réelle 2026-12).
 *
 * Avant, le chemin « Continuer à regarder » (Index.handleResumePlay) et le
 * chemin fiche détail (TitleDetail.playMovie/playEpisode) appliquaient des
 * pipelines DIFFÉRENTS : la reprise n'extrait pas les lecteurs hébergeurs en
 * flux directs et ne dédupliquait pas les panneaux — d'où « 4 sources, 0
 * direct, que des iframes » depuis « Continuer à regarder » contre « 11
 * sources, 6 directes » depuis la fiche. Les deux chemins partagent désormais
 * EXACTEMENT le même pipeline : le compteur de sources est identique partout.
 *
 * Règle d'or : une source n'est jamais supprimée — les flux extraits (.m3u8/
 * .mp4) passent en tête (badge vert), les lecteurs hébergeurs restent en
 * repli (badge gris), un seul panneau par (hébergeur, média).
 */

import { extractEmbed } from '@/lib/native-sources';
import { nativeExtensionsAvailable } from '@/lib/native-extensions';
import { dedupeProviderPanels, type ExtractedSource } from '@/lib/extractors';

export type PlayOption = { url: string; player: string; version: string };

/** Flux extraits (Player / natif) -> options avec label « Flux direct ». */
export function extractedToOptions(list: ExtractedSource[]): PlayOption[] {
  return list.map((s) => ({
    url: s.url,
    player: s.type === 'embed'
      ? `${s.hoster} · Lecteur externe`
      : `${s.hoster} · Flux direct${s.quality ? ` · ${s.quality}` : ''}`,
    version: s.lang || 'VF',
  }));
}

/** Fusion sans doublon d'URL, flux directs en premier. */
export function mergeOptions(direct: PlayOption[], hosted: PlayOption[]): PlayOption[] {
  const seen = new Set<string>();
  return [...direct, ...hosted].filter((o) => (seen.has(o.url) ? false : (seen.add(o.url), true)));
}

/**
 * Phase 5.3 appliquée aux chemins lecture : un seul panneau par
 * (hébergeur, média). Quand un flux direct du MÊME média existe (hls
 * pré-résolu du Player ou extraction réussie), l'iframe hébergeur du
 * même média disparaît — jamais les deux panneaux. Une iframe sans
 * flux extrait reste affichée (BUG 1 : aucune source perdue).
 */
export function dedupePanels(options: PlayOption[]): PlayOption[] {
  const external = (o: PlayOption) => /lecteur externe/i.test(o.player || '');
  const conv: ExtractedSource[] = options.map((o) => ({
    url: o.url,
    hoster: (o.player || 'Source').split('·')[0].trim() || 'Source',
    lang: o.version,
    type: external(o) ? 'embed' : 'hls',
    direct: !external(o),
  }));
  const kept = new Set(dedupeProviderPanels(conv).map((s) => s.url));
  return options.filter((o) => kept.has(o.url));
}

/**
 * Ticket test Android #2 : chaque option « hosted » (embed/iframe) passe par
 * les extracteurs natifs (Uqload, Dood, Voe, ...) — les flux directs trouvés
 * passent en tête, l'embed reste en repli si l'extraction échoue.
 *
 * MISSION P2 (QA 2026-12-18) : sur la PWA WEB, le pont natif n'existe pas —
 * chaque embed passe par le BFF `/extract` (chaîne résolveur JVM -> Onyx ->
 * scrape jwplayer). Preuve du jour : les liens voembed.net de Frembed
 * (Black Clover S1E1) étaient renvoyés « lecteur externe » alors que la
 * chaîne BFF extrait un master HLS 1080p en ~2 s. Sans ce pass, le compteur
 * « 4 sources, 0 directes » ; avec, les mêmes liens deviennent « Flux direct ».
 */
const WEB_EXTRACT_TTL = 10 * 60 * 1000;
const webExtractCache = new Map<string, { at: number; url?: string; type?: string; hoster?: string }>();

async function webExtractDirect(url: string): Promise<{ url?: string; type?: string; hoster?: string } | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const hit = webExtractCache.get(url);
  if (hit && Date.now() - hit.at < WEB_EXTRACT_TTL) return hit.url ? hit : null;
  let out: { url?: string; type?: string; hoster?: string } | null = null;
  try {
    const base = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
    // Le BFF sert /extract à la racine du même domaine (server.mjs).
    const endpoint = base && !base.endsWith('/api') ? base : (base || '');
    const res = await fetch(`${endpoint}/extract?url=${encodeURIComponent(url)}&label=`, {
      signal: AbortSignal.timeout(90_000),
    });
    if (res.ok) {
      const j = (await res.json()) as { ok?: boolean; direct?: boolean; url?: string; type?: string; hoster?: string };
      if (j?.ok && j?.direct && j.url && /^https?:\/\//i.test(j.url)) {
        out = { url: j.url, type: j.type, hoster: j.hoster };
      }
    }
  } catch { /* extraction lente/échouée : l'embed reste en repli */ }
  webExtractCache.set(url, { at: Date.now(), url: out?.url, type: out?.type, hoster: out?.hoster });
  return out;
}

export async function withExtractedDirect(hosted: PlayOption[], limit = 6): Promise<PlayOption[]> {
  if (hosted.length === 0) return hosted;
  const targets = hosted.slice(0, limit);
  const results = await Promise.allSettled(targets.map((o) => extractEmbed(o.url)));
  const direct: PlayOption[] = [];
  const seen = new Set<string>();
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') return;
    for (const s of r.value.slice(0, 3)) {
      if (seen.has(s.url)) continue;
      seen.add(s.url);
      direct.push({
        url: s.url,
        player: `${s.hoster} · Flux direct${s.quality ? ` · ${s.quality}` : ''}`,
        version: s.lang || targets[i].version,
      });
    }
  });
  // MISSION P2 : chemin WEB — le pont natif est absent du navigateur ; les
  // embeds encore non couverts sont extraits par la chaîne BFF (/extract).
  if (!nativeExtensionsAvailable()) {
    const rest = targets.filter((o) => !seen.has(o.url));
    const webResults = await Promise.allSettled(rest.map((o) => webExtractDirect(o.url)));
    webResults.forEach((r, i) => {
      if (r.status !== 'fulfilled' || !r.value?.url || seen.has(r.value.url)) return;
      seen.add(r.value.url);
      direct.push({
        url: r.value.url,
        player: `${r.value.hoster || targets[i].player.split('·')[0].trim()} · Flux direct`,
        version: targets[i].version,
      });
    });
  }
  return [...direct, ...hosted.filter((o) => !seen.has(o.url))];
}

/**
 * Pipeline COMPLET partagé par la fiche détail ET « Continuer à regarder » :
 * fusion (directs d'abord) -> extraction des hébergeurs -> dédup panneaux.
 */
export async function buildPlayOptions(
  direct: ExtractedSource[],
  hosted: PlayOption[],
): Promise<PlayOption[]> {
  return dedupePanels(await withExtractedDirect(mergeOptions(extractedToOptions(direct), hosted)));
}
