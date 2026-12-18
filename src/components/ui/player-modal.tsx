import { useEffect, useMemo } from 'react';
import PlayerBridge from '@/components/player/PlayerBridge';
import { getContinueWatching, saveProgress } from '@/lib/api';
import { enterPip, exitPip, pipSession } from '@/lib/pip-store';

/**
 * Ancienne modale de lecture : conservée uniquement comme passerelle pour ne
 * pas casser les appels existants. Toute lecture passe désormais par le
 * Netfly Player séparé (PlayerBridge, iframe embed=player).
 *
 * Elle enregistre aussi la reprise « Continuer à regarder ». L'image gardée
 * est en paysage (grande image du titre, ou image de l'épisode) : la carte
 * « Continuer à regarder » est en 16:9, une affiche verticale y était rognée.
 */
interface StreamOption {
  url: string;
  player: string;
  version: string;
}

interface PlayerModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  streamingOptions: StreamOption[];
  initialPlayer?: number;
  trailerUrl?: string;
  trackingKey?: string;
  initialTimeSeconds?: number;
  durationSeconds?: number;
  onWatchParty?: () => void;
  /** Affichés à côté du lecteur en mode fenêtre. */
  description?: string;
  poster?: string;
  /** Image paysage (16:9) pour « Continuer à regarder ». */
  backdrop?: string;
  sub?: string;
  live?: boolean;
  /** Vrai catalogue : les liens sont encore en cours de résolution. */
  loading?: boolean;
  /** Jeton nf_ de la fiche, utilisé uniquement par le BFF Skip. */
  titleToken?: string;
  season?: number;
  episode?: number;
  hasNext?: boolean;
  onNextEpisode?: () => void;
}

function normalize(url?: string): string {
  const t = (url ?? '').trim();
  if (!t) return '';
  const u = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:' ? u : ''; } catch { return ''; }
}

export function filterPremiumPlayers(options: StreamOption[]): StreamOption[] {
  return options.filter((o) => !o.player.toLowerCase().includes('premium') && !!normalize(o.url));
}

/** « S1 · É3 » si le titre ou le sous-titre désigne un épisode. */
function episodeLabel(...texts: Array<string | undefined>): string | undefined {
  for (const t of texts) {
    const m = (t || '').match(/S\s*(\d+)\s*[·.\-\s]*[EÉ]\s*(\d+)/i)
      || (t || '').match(/Saison\s*(\d+)\s*[·.\-\s]*[EÉ]pisode\s*(\d+)/i);
    if (m) return `S${Number(m[1])} · É${Number(m[2])}`;
  }
  return undefined;
}

export default function PlayerModal({ isOpen, onClose, title, streamingOptions, initialPlayer = 0, trailerUrl, trackingKey, initialTimeSeconds, onWatchParty, description, poster, backdrop, sub, live, loading, titleToken, season, episode, hasNext, onNextEpisode }: PlayerModalProps) {
  const sources = useMemo(() => {
    const list = streamingOptions
      .map((o) => ({ url: normalize(o.url), label: [o.player, o.version].filter(Boolean).join(' · '), lang: o.version }))
      .filter((s) => !!s.url);
    // La source choisie par l'utilisateur passe en premier, les autres servent de repli.
    if (initialPlayer > 0 && initialPlayer < list.length) list.unshift(...list.splice(initialPlayer, 1));
    if (!list.length && trailerUrl) list.push({ url: normalize(trailerUrl), label: 'Bande-annonce', lang: '' });
    return list;
  }, [streamingOptions, initialPlayer, trailerUrl]);

  const isTrailer = sources.length > 0 && sources[0].label === 'Bande-annonce';

  // Clé de reprise : celle fournie, sinon la fiche /t/<jeton> en cours.
  const key = useMemo(() => {
    if (trackingKey) return trackingKey;
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/t/')) return window.location.pathname;
    return undefined;
  }, [trackingKey]);

  // Sur les nouvelles fiches, la clé /t/nf_… permet aussi d'activer Skip Intro.
  const token = useMemo(() => {
    if (titleToken) return titleToken;
    const fromKey = (key || '').match(/\/t\/(nf_[A-Za-z0-9_-]+)/);
    return fromKey?.[1];
  }, [titleToken, key]);

  const ep = episodeLabel(sub, title);

  // CHANTIER 1 (QA réelle 2026-12-17) — bouton PiP du lecteur de page : la
  // session passe au PipHost GLOBAL (racine de l'App, hors routeur) qui
  // affiche la vignette flottante draggable ; ce lecteur se ferme. La
  // navigation SPA ne détruit plus la vignette.
  //  - films/séries uniquement (Live TV et bande-annonce restent dans le
  //    lecteur de page : une vignette qui survit à la navigation n'a de sens
  //    que pour le catalogue) ;
  //  - la position de lecture (t) est capturée au moment du basculement.
  const handleEnterPip = useMemo(() => {
    if (live || isTrailer) return undefined;
    return (t: number) => {
      enterPip({
        sources: sources.map((s) => ({ url: s.url, label: s.label, lang: s.lang })),
        title,
        sub,
        kind: episode ? 'episode' : 'movie',
        startAt: Math.max(0, Math.floor(t) || 0),
        description,
        poster,
        backdrop,
        titleToken: token || undefined,
        trackingKey: key,
        season,
        episode,
      });
      return true;
    };
  }, [live, isTrailer, sources, title, sub, episode, description, poster, backdrop, token, key, season, episode]);

  // Réouverture d'une lecture pendant que la vignette PiP est active : la
  // session PiP est remplacée par ce lecteur (une seule lecture à la fois).
  useEffect(() => {
    if (isOpen && pipSession()) exitPip();
  }, [isOpen]);

  // CHANTIER 6 (QA 2026-12) : DÈS LE DÉMARRAGE de la lecture, le titre
  // remonte en tête de « Continuer à regarder » (lastWatched = maintenant,
  // progression conservée) — pas seulement au bout de 5 s de lecture.
  // AUCUN garde de fraîcheur : relancer immédiatement la série qu'on vient
  // de fermer DOIT la faire remonter (c'est le bug utilisateur).
  useEffect(() => {
    if (!isOpen || !key || live || isTrailer) return;
    const prev = getContinueWatching().find((i) => i.url === key);
    saveProgress({
      type: ep ? 'series' : 'movie',
      url: key,
      title: prev?.title && ep ? prev.title : title.replace(/\s*[·\-]\s*S\d+\s*[EÉ]\d+.*$/i, ''),
      cover: backdrop || prev?.cover || poster || '',
      progress: prev?.progress || 0,
      currentTime: prev?.currentTime || 0,
      duration: prev?.duration || 0,
      episodeInfo: ep || prev?.episodeInfo,
    });
  }, [isOpen, key, live, isTrailer]); // eslint-disable-line react-hooks/exhaustive-deps

  function track(t: number, d: number | null) {
    // BUG 5 (run 49904273651) : certains flux VOD n'exposent PAS de durée
    // (HLS sansDurée côté manifeste). L'ancien garde `!d` empêchait TOUTE
    // sauvegarde : l'épisode regardé n'apparaissait jamais dans « Continuer
    // à regarder ». Désormais t >= 5 s suffit — la progression reste à 0 %
    // tant que la durée est inconnue, la reprise démarre à currentTime.
    if (!key || live || isTrailer || t < 5) return;
    const prev = getContinueWatching().find((i) => i.url === key);
    saveProgress({
      type: ep ? 'series' : 'movie',
      url: key,
      title: prev?.title && ep ? prev.title : title.replace(/\s*[·\-]\s*S\d+\s*[EÉ]\d+.*$/i, ''),
      // Paysage d'abord : la carte « Continuer à regarder » est en 16:9.
      cover: backdrop || prev?.cover || poster || '',
      progress: 0,
      currentTime: t,
      duration: d,
      episodeInfo: ep || prev?.episodeInfo,
    });
  }

  if (!isOpen) return null;
  return (
    <PlayerBridge
      sources={sources}
      loading={loading}
      title={title}
      sub={sub}
      description={description}
      poster={poster}
      kind={live ? 'live' : isTrailer ? 'trailer' : episode ? 'episode' : 'movie'}
      startAt={Number(initialTimeSeconds) || 0}
      onClose={onClose}
      onWatchParty={onWatchParty}
      onProgress={track}
      titleToken={token}
      season={season}
      episode={episode}
      hasNext={hasNext}
      onNextEpisode={onNextEpisode}
      onEnterPip={handleEnterPip}
    />
  );
}
