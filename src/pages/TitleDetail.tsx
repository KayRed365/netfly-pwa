import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import Hls from 'hls.js';
import { ArrowLeft, Play, Film, Loader2, Plus, Check, X, CalendarClock, SearchX } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import ImdbIcon from '@/components/ui/imdb-icon';
import PlayerModal from '@/components/ui/player-modal';
import Lightbox, { type LightboxSource } from '@/components/ui/lightbox';
import EpisodeRow from '@/components/ui/episode-row';
import type { EpisodeView } from '@/components/ui/episode-sheet';
import { TitleHonors, TitleTagline, TitleExtrasSections, SeriesPanel } from '@/components/ui/title-extras';
import {
  TitleCertificates,
  TitleNumbers,
  TitleCritics,
  MovieGlancePanel,
  TitleMoreFacts,
} from '@/components/ui/title-parity';
import { isFavorite, toggleFavorite } from '@/lib/api';
import { recordTaste } from '@/lib/taste';
import { getTitleExtra, type TitleExtra } from '@/lib/catalog-extra';
import { getEpisodeSources, getSeasonAvailable } from '@/lib/catalog-episodes';
import { dedupeProviderPanels, extractedSources, type ExtractedSource } from '@/lib/extractors';
import { extractEmbed } from '@/lib/native-sources';
import {
  getSeason,
  getSources,
  getTitle,
  posterFor,
  resolvePlayUrl,
  type Episode,
  type SourceLink,
  type TitleCard,
  type TitleDetails,
} from '@/lib/catalog';
import '@/styles/player-bridge.css';

type PlayOption = { url: string; player: string; version: string };

/** Bande-annonce IMDb lue directement (HLS ou MP4), sans passer par nos serveurs. */
function TrailerPlayer({ hls, mp4, onClose }: { hls?: string | null; mp4?: string | null; onClose: () => void }) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let instance: Hls | null = null;
    if (mp4) {
      video.src = mp4;
    } else if (hls && Hls.isSupported()) {
      instance = new Hls();
      instance.loadSource(hls);
      instance.attachMedia(video);
    } else if (hls && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = hls;
    }
    video.play().catch(() => undefined);
    return () => {
      instance?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [hls, mp4]);

  return (
    <div className="lightbox p-3" onClick={onClose}>
      <button onClick={onClose} className="glass-icon absolute right-4 top-4 z-10" aria-label="Fermer">
        <X className="h-5 w-5" strokeWidth={1.75} />
      </button>
      <div
        className="w-full max-w-5xl overflow-hidden rounded-[var(--radius-sheet)] border border-white/10 animate-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <video ref={ref} className="aspect-video w-full bg-black" controls playsInline />
      </div>
    </div>
  );
}

function formatRuntime(minutes?: number) {
  if (!minutes) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
}

/** Résout une liste de jetons de source en options de lecture (Premium exclu du web). */
async function resolveOptions(
  list: Array<{ id?: string; hoster?: string; lang?: string }>
): Promise<PlayOption[]> {
  const usable = list.filter((s) => !!s.id);
  const resolved = await Promise.allSettled(usable.map((s) => resolvePlayUrl(s.id as string)));
  return resolved
    .map((result, index) =>
      result.status === 'fulfilled'
        ? { url: result.value.url, player: usable[index].hoster || 'Lecteur', version: usable[index].lang || 'VF' }
        : null
    )
    .filter((option): option is PlayOption => !!option)
    .filter((option) => !option.player.toLowerCase().includes('premium'));
}

/** Flux extraits par le Player : passés en tête, marqués « Flux direct ». Les lecteurs hébergeurs restent dans la liste (badge gris) — BUG 1 : jamais supprimés. */
function extractedToOptions(list: ExtractedSource[]): PlayOption[] {
  return list.map((s) => ({
    url: s.url,
    player: s.type === 'embed'
      ? `${s.hoster} · Lecteur externe`
      : `${s.hoster} · Flux direct${s.quality ? ` · ${s.quality}` : ''}`,
    version: s.lang || 'VF',
  }));
}

/** Fusion sans doublon d'URL, flux directs en premier. */
function mergeOptions(direct: PlayOption[], hosted: PlayOption[]): PlayOption[] {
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
function dedupePanels(options: PlayOption[]): PlayOption[] {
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
 */
async function withExtractedDirect(hosted: PlayOption[]): Promise<PlayOption[]> {
  if (hosted.length === 0) return hosted;
  const targets = hosted.slice(0, 3);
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
  return [...direct, ...hosted.filter((o) => !seen.has(o.url))];
}

interface LightboxState {
  items: LightboxSource[];
  index: number;
  origin: DOMRect | null;
}

interface PlayerState {
  title: string;
  options: PlayOption[];
  sub?: string;
  description?: string;
  /** Image paysage gardée pour « Continuer à regarder ». */
  backdrop?: string;
}

export default function TitleDetail() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state || {}) as { preview?: TitleCard; autoplay?: boolean };

  const [details, setDetails] = useState<TitleDetails | null>(null);
  const [extra, setExtra] = useState<TitleExtra | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [episodesLoading, setEpisodesLoading] = useState(false);
  const [seasonAnnounced, setSeasonAnnounced] = useState(false);
  const [playableEpisodes, setPlayableEpisodes] = useState<number[]>([]);
  const [episodesProbed, setEpisodesProbed] = useState(false);
  const [seasonExtractOk, setSeasonExtractOk] = useState(false);
  const [seasonExtractProbed, setSeasonExtractProbed] = useState(false);
  const [playingEpisode, setPlayingEpisode] = useState<number | null>(null);
  const [sources, setSources] = useState<SourceLink[]>([]);
  const [sourcesState, setSourcesState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [extracted, setExtracted] = useState<ExtractedSource[]>([]);
  const [extractState, setExtractState] = useState<'idle' | 'loading' | 'done'>('idle');
  const [player, setPlayer] = useState<PlayerState | null>(null);
  const [playError, setPlayError] = useState<string | null>(null);
  const [moviePending, setMoviePending] = useState(false);
  const [showTrailer, setShowTrailer] = useState(false);
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [isFav, setIsFav] = useState(() => isFavorite(`/t/${token}`));
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  const view: TitleDetails | null = details || (state.preview as TitleDetails) || null;

  useEffect(() => {
    let cancelled = false;
    setDetails(null);
    setExtra(null);
    setError(null);
    setSeason(null);
    setEpisodes([]);
    setPlayableEpisodes([]);
    setEpisodesProbed(false);
    setSeasonExtractOk(false);
    setSeasonExtractProbed(false);
    setSources([]);
    setSourcesState('idle');
    setExtracted([]);
    setExtractState('idle');
    setSynopsisOpen(false);
    setPlayError(null);
    setIsFav(isFavorite(`/t/${token}`));
    window.scrollTo({ top: 0 });
    getTitle(token)
      .then((data) => {
        if (cancelled) return;
        setDetails(data);
        recordTaste(data, false);
        if (data.kind === 'series' && data.seasons?.length) setSeason(data.seasons[0]);
        // Phase 8.2 : les extras (awards, critiques, chiffres…) chargent APRÈS le
        // premier rendu du hero — ils sont sous le pli et ne doivent pas voler
        // de bande passante à getTitle (Black Clover first block < 1.5 s).
        const idle = (cb: () => void) =>
          typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 2000 }) : setTimeout(cb, 300);
        idle(() => {
          if (cancelled) return;
          getTitleExtra(token)
            .then((data) => !cancelled && setExtra(data))
            .catch(() => undefined);
        });
      })
      .catch(() => !cancelled && setError('Cette fiche est introuvable ou momentanément indisponible.'));
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Sources French-Stream (API Python) — Phase 8.2 : différées au premier idle
  // après le rendu du hero (elles alimentent le menu Sources, pas le premier bloc).
  useEffect(() => {
    if (!details) return;
    let cancelled = false;
    const idle = (cb: () => void) =>
      typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 1500 }) : setTimeout(cb, 200);
    const t = idle(() => {
      if (cancelled) return;
      setSourcesState('loading');
      getSources(token)
        .then((data) => {
          if (cancelled) return;
          setSources(data.sources || []);
          setSourcesState('done');
        })
        .catch(() => !cancelled && setSourcesState('error'));
    });
    return () => {
      cancelled = true;
      if (typeof cancelIdleCallback === 'function' && typeof t === 'number') cancelIdleCallback(t);
    };
  }, [details, token]);

  // Flux extraits par le Player (Frembed, AnimeSama, Uqload, Ansembed…) — films.
  // Phase 8.2 : différées au premier idle après le rendu du hero.
  useEffect(() => {
    if (!details || details.kind !== 'movie') return;
    let cancelled = false;
    const idle = (cb: () => void) =>
      typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, { timeout: 1500 }) : setTimeout(cb, 200);
    const t = idle(() => {
      if (cancelled) return;
      setExtractState('loading');
      extractedSources({
        title: details.title,
        originalTitle: details.original_title,
        year: details.year,
        kind: 'movie',
      })
        .then((list) => !cancelled && setExtracted(list))
        .finally(() => !cancelled && setExtractState('done'));
    });
    return () => {
      cancelled = true;
      if (typeof cancelIdleCallback === 'function' && typeof t === 'number') cancelIdleCallback(t);
    };
  }, [details]);

  useEffect(() => {
    if (season === null) return;
    let cancelled = false;
    setEpisodesLoading(true);
    setSeasonAnnounced(false);
    setPlayableEpisodes([]);
    setEpisodesProbed(false);
    setSeasonExtractOk(false);
    setSeasonExtractProbed(false);
    getSeason(token, season)
      .then((data: any) => {
        if (cancelled) return;
        setEpisodes(data.episodes || []);
        setSeasonAnnounced(!!data.announced || (data.episodes || []).length === 0);
      })
      .catch(() => {
        if (cancelled) return;
        setEpisodes([]);
        setSeasonAnnounced(true);
      })
      .finally(() => !cancelled && setEpisodesLoading(false));

    if (details) {
      getSeasonAvailable(token, season, {
        title: details.title,
        original_title: details.original_title,
        year: details.year,
      })
        .then((list) => !cancelled && setPlayableEpisodes((cur) => Array.from(new Set([...cur, ...list]))))
        .catch(() => undefined)
        .finally(() => !cancelled && setEpisodesProbed(true));

      // Sonde des extracteurs sur l'épisode 1 de la saison : si le Player
      // trouve la série (ex. AnimeSama pour un anime), tous les épisodes déjà
      // diffusés deviennent lançables ; un échec au clic les remet en « Bientôt ».
      extractedSources({
        title: details.title,
        originalTitle: details.original_title,
        year: details.year,
        kind: 'series',
        season,
        episode: 1,
      })
        .then((list) => !cancelled && setSeasonExtractOk(list.length > 0))
        .finally(() => !cancelled && setSeasonExtractProbed(true));
    }
    return () => {
      cancelled = true;
    };
  }, [season, token, details]);

  // Épisodes diffusés rendus lançables quand l'extracteur connaît la saison.
  useEffect(() => {
    if (!seasonExtractOk || !episodes.length) return;
    const aired = (episodes as EpisodeView[])
      .filter((e) => e.status !== 'upcoming' && e.status !== 'announced')
      .map((e) => e.episode);
    setPlayableEpisodes((cur) => Array.from(new Set([...cur, ...aired])));
  }, [seasonExtractOk, episodes]);

  const playableSources = useMemo(() => sources.filter((s) => !!s.id), [sources]);
  const directExtractedCount = useMemo(() => extracted.filter((s) => s.type !== 'embed').length, [extracted]);
  const seasonsWithLinks = useMemo(
    () => new Set(sources.filter((s) => typeof s.season === 'number').map((s) => s.season as number)),
    [sources]
  );
  const movieSourceCount = playableSources.length + extracted.length;
  const movieSearching = sourcesState === 'loading' || extractState === 'loading';

  async function playMovie() {
    if (!view || movieSourceCount === 0 || moviePending) return;
    setPlayError(null);
    setMoviePending(true);
    try {
      const hosted = await resolveOptions(playableSources);
      const options = dedupePanels(await withExtractedDirect(mergeOptions(extractedToOptions(extracted), hosted)));
      if (options.length === 0) {
        setPlayError('Les sources de ce titre ne répondent pas pour l’instant. Réessaie dans un moment.');
        return;
      }
      recordTaste({ id: token, genres: view.genres }, true);
      setPlayer({
        title: view.title,
        options,
        sub: [view.year, formatRuntime(view.runtime_minutes)].filter(Boolean).join(' · '),
        description: view.synopsis,
        backdrop: view.backdrops?.[0],
      });
    } catch {
      setPlayError('Lecture momentanément indisponible. Réessaie dans un moment.');
    } finally {
      setMoviePending(false);
    }
  }

  async function playEpisode(episode: number) {
    if (!details || season === null || playingEpisode !== null) return;
    setPlayError(null);
    setPlayingEpisode(episode);
    try {
      const [fsList, direct] = await Promise.all([
        getEpisodeSources(token, season, episode, {
          title: details.title,
          original_title: details.original_title,
          year: details.year,
        }).catch(() => []),
        extractedSources({
          title: details.title,
          originalTitle: details.original_title,
          year: details.year,
          kind: 'series',
          season,
          episode,
        }),
      ]);
      const hosted = await resolveOptions(fsList);
      const options = dedupePanels(await withExtractedDirect(mergeOptions(extractedToOptions(direct), hosted)));
      if (options.length === 0) {
        setPlayableEpisodes((current) => current.filter((n) => n !== episode));
        setPlayError(`L’épisode ${episode} n’a pas encore de source qui répond. Il repasse en « Bientôt sur Netfly ».`);
        return;
      }
      const label = String(episode).padStart(2, '0');
      const ep = episodes.find((e) => e.episode === episode) as EpisodeView | undefined;
      recordTaste({ id: token, genres: details.genres }, true);
      setPlayer({
        title: details.title,
        options,
        sub: `Saison ${season} · Épisode ${label}${ep?.title ? ` · ${ep.title}` : ''}`,
        description: ep?.synopsis || details.synopsis,
        backdrop: ep?.still || details.backdrops?.[0],
      });
    } catch {
      setPlayError('Lecture de cet épisode momentanément indisponible.');
    } finally {
      setPlayingEpisode(null);
    }
  }

  const autoplayDone = useRef(false);
  useEffect(() => {
    if (!state.autoplay || autoplayDone.current) return;
    if (view?.kind === 'movie' && !movieSearching && extractState === 'done' && movieSourceCount > 0) {
      autoplayDone.current = true;
      void playMovie();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movieSearching, extractState, movieSourceCount, view?.kind]);

  function onToggleFavorite() {
    if (!view) return;
    const added = toggleFavorite({
      type: view.kind,
      url: `/t/${token}`,
      title: view.title,
      cover: posterFor(view.poster, 'card'),
    });
    setIsFav(added);
  }

  function openLightbox(items: LightboxSource[], index: number, event: React.MouseEvent<HTMLElement>) {
    setLightbox({ items, index, origin: event.currentTarget.getBoundingClientRect() });
  }

  function goBack() {
    if (window.history.length > 1) navigate(-1);
    else navigate('/');
  }

  const backButton = (
    <button onClick={goBack} className="back-fab glass-icon" aria-label="Retour">
      <ArrowLeft className="h-5 w-5" strokeWidth={1.9} />
    </button>
  );

  if (error && !view) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        {backButton}
        <div className="page-x pt-40 text-center">
          <p className="text-muted-foreground">{error}</p>
        </div>
      </div>
    );
  }

  if (!view) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        {backButton}
        <div className="flex min-h-screen items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </div>
    );
  }

  const backdrop = view.backdrops?.[0] || posterFor(view.poster, 'full');
  const runtime = formatRuntime(view.runtime_minutes);
  const hasTrailer = !!(view.trailer?.hls || view.trailer?.mp4);
  const isMovie = view.kind === 'movie';
  const kind: 'movie' | 'series' = isMovie ? 'movie' : 'series';
  const gallery: LightboxSource[] = (view.backdrops || []).map((src) => ({ src, caption: view.title }));
  const castGallery: LightboxSource[] = (view.cast || [])
    .filter((p) => !!p.photo)
    .map((p) => ({ src: p.photo as string, caption: p.role ? `${p.name} · ${p.role}` : p.name }));
  const posterGallery: LightboxSource[] = [{ src: posterFor(view.poster, 'full'), caption: view.title }];
  const seasonHasLinks =
    season !== null && (seasonsWithLinks.has(season) || playableEpisodes.length > 0 || seasonExtractOk);
  const upcomingCount = (episodes as EpisodeView[]).filter((e) => e.status === 'upcoming' || e.status === 'announced').length;
  const firstPlayable = !isMovie && playableEpisodes.length > 0 ? Math.min(...playableEpisodes) : null;

  // Recherche terminée (French-Stream ET extracteurs) et vraiment aucune source.
  const fsDone = sourcesState === 'done' || sourcesState === 'error';
  const searchDone = isMovie
    ? fsDone && extractState === 'done'
    : fsDone && episodesProbed && seasonExtractProbed && !episodesLoading;
  const allUpcoming = !isMovie && episodes.length > 0 && upcomingCount === episodes.length;
  const unavailable =
    searchDone &&
    (isMovie
      ? movieSourceCount === 0
      : playableSources.length === 0 &&
        seasonsWithLinks.size === 0 &&
        playableEpisodes.length === 0 &&
        !seasonExtractOk &&
        !seasonAnnounced &&
        !allUpcoming);
  const fsErrorOnly = sourcesState === 'error' && (isMovie ? extracted.length === 0 : !seasonExtractOk);

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      {backButton}

      <section className="hero" style={{ height: 'auto', minHeight: 'min(78vh, 760px)' }}>
        <div className="hero-media">
          <img src={backdrop} alt="" decoding="async" fetchPriority="high" style={{ objectPosition: 'center 28%' }} />
        </div>
        <div className="hero-scrim" />

        <div
          className="relative z-10 flex min-h-[min(78vh,760px)] flex-col justify-end page-x"
          style={{ paddingTop: 'calc(var(--safe-top) + var(--nav-h) + 72px)', paddingBottom: 'clamp(28px, 4vh, 56px)' }}
        >
          <div className="flex flex-col gap-5 md:flex-row md:items-end">
            <button
              type="button"
              onClick={(e) => openLightbox(posterGallery, 0, e)}
              className="hidden w-[clamp(130px,12vw,200px)] shrink-0 overflow-hidden rounded-[var(--radius-poster)] shadow-2xl transition-transform duration-300 hover:scale-[1.03] md:block"
              aria-label="Agrandir l'affiche"
            >
              <img src={posterFor(view.poster, 'card')} alt={view.title} className="w-full" />
            </button>

            <div className="min-w-0 max-w-3xl">
              <h1 className="hero-title animate-fade-in-up">{view.title}</h1>
              {view.original_title && view.original_title !== view.title && (
                <p className="mt-1 text-[var(--fs-meta)] text-muted-foreground">{view.original_title}</p>
              )}
              <TitleTagline extra={extra} />

              <div className="mt-3 flex flex-wrap items-center gap-1.5 animate-fade-in-up stagger-1">
                {typeof view.rating === 'number' && view.rating > 0 && (
                  <span className="glass-badge !text-[var(--gold-bright)]">
                    <ImdbIcon className="h-3 w-3" />
                    {view.rating.toFixed(1)}
                    {view.vote_count ? (
                      <span className="font-normal text-white/50">· {view.vote_count.toLocaleString('fr-FR')}</span>
                    ) : null}
                  </span>
                )}
                {view.year && (
                  <span className="glass-badge">
                    {view.year}
                    {view.end_year && view.end_year !== view.year ? `–${view.end_year}` : ''}
                  </span>
                )}
                {runtime && <span className="glass-badge">{runtime}</span>}
                {view.kind === 'series' && details?.seasons?.length ? (
                  <span className="glass-badge">
                    {details.seasons.length} saison{details.seasons.length > 1 ? 's' : ''}
                  </span>
                ) : null}
                {view.genres?.slice(0, 4).map((genre) => (
                  <span key={genre} className="glass-badge !text-white/70">{genre}</span>
                ))}
              </div>

              <TitleHonors extra={extra} />
              <TitleCertificates extra={extra} />

              {view.synopsis && (
                <button
                  type="button"
                  onClick={() => setSynopsisOpen((v) => !v)}
                  className="mt-3 block max-w-[62ch] text-left animate-fade-in-up stagger-2"
                  aria-expanded={synopsisOpen}
                >
                  <span
                    className="synopsis-collapse block text-[var(--fs-body)] leading-relaxed text-white/70"
                    data-open={synopsisOpen}
                  >
                    {view.synopsis}
                  </span>
                  {view.synopsis.length > 220 && (
                    <span className="mt-1 inline-block text-[12px] font-semibold text-[var(--gold-solid)]">
                      {synopsisOpen ? 'Réduire' : 'Lire la suite'}
                    </span>
                  )}
                </button>
              )}

              <div className="mt-5 flex flex-wrap gap-2.5 animate-fade-in-up stagger-3">
                {isMovie && (
                  <button
                    onClick={playMovie}
                    disabled={movieSourceCount === 0 || moviePending}
                    className="glass-button-primary disabled:opacity-50"
                    style={{ padding: '11px 24px' }}
                  >
                    {(movieSearching && movieSourceCount === 0) || moviePending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : movieSourceCount > 0 ? (
                      <Play className="h-4 w-4 fill-current" />
                    ) : (
                      <SearchX className="h-4 w-4" strokeWidth={1.75} />
                    )}
                    {moviePending
                      ? 'Préparation…'
                      : movieSourceCount > 0
                        ? 'Regarder'
                        : movieSearching
                          ? 'Recherche des sources…'
                          : 'Indisponible'}
                  </button>
                )}
                {firstPlayable !== null && season !== null && (
                  <button
                    onClick={() => playEpisode(firstPlayable)}
                    disabled={playingEpisode !== null}
                    className="glass-button-primary disabled:opacity-50"
                    style={{ padding: '11px 24px' }}
                  >
                    {playingEpisode === firstPlayable ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="h-4 w-4 fill-current" />
                    )}
                    Regarder S{season} É{firstPlayable}
                  </button>
                )}
                {hasTrailer && (
                  <button onClick={() => setShowTrailer(true)} className="glass-button" style={{ padding: '11px 20px' }}>
                    <Film className="h-4 w-4" strokeWidth={1.75} /> Bande-annonce
                  </button>
                )}
                <button
                  onClick={onToggleFavorite}
                  className={`glass-button ${isFav ? 'glass-gold' : ''}`}
                  style={{ padding: '11px 20px' }}
                >
                  {isFav ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" strokeWidth={1.75} />}
                  {isFav ? 'Dans ma liste' : 'Ma liste'}
                </button>
              </div>

              {playError && (
                <div className="play-notice glass" role="status">
                  <CalendarClock className="h-4 w-4" strokeWidth={1.75} />
                  <span>{playError}</span>
                  <button type="button" onClick={() => setPlayError(null)} aria-label="Masquer">
                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                </div>
              )}

              {unavailable && !playError && (
                <div className="unavailable-notice glass animate-fade-in" role="status">
                  <SearchX className="h-5 w-5 shrink-0 text-[var(--gold-bright)]" strokeWidth={1.6} />
                  <div className="min-w-0">
                    <p className="text-[var(--fs-body)] font-semibold">Aucune source pour ce titre</p>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-white/60">
                      {isMovie
                        ? 'Nos sources ne proposent pas encore ce film. Ajoute-le à ta liste : il apparaîtra ici dès qu’une source sera disponible.'
                        : 'Nos sources ne proposent pas encore cette saison. Essaie une autre saison, ou ajoute la série à ta liste.'}
                    </p>
                  </div>
                </div>
              )}

              {!unavailable && fsErrorOnly && searchDone && (
                <div className="unavailable-notice glass animate-fade-in" role="status">
                  <SearchX className="h-5 w-5 shrink-0 text-[var(--gold-bright)]" strokeWidth={1.6} />
                  <div className="min-w-0">
                    <p className="text-[var(--fs-body)] font-semibold">Recherche de sources impossible</p>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-white/60">
                      Le service de sources ne répond pas pour l’instant. Réessaie dans quelques minutes.
                    </p>
                  </div>
                </div>
              )}

              {isMovie && movieSourceCount > 0 && (
                <p className="mt-2.5 text-[11px] text-muted-foreground">
                  {movieSourceCount} source{movieSourceCount > 1 ? 's' : ''} disponible{movieSourceCount > 1 ? 's' : ''}
                  {directExtractedCount > 0 ? ` · ${directExtractedCount} en flux direct` : ''}
                  {movieSearching ? ' · recherche en cours…' : ''}
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="relative z-10 pb-16 pt-6">
        {view.kind === 'series' && details?.seasons && details.seasons.length > 0 && (
          <section className="section">
            <div className="row-head !items-center">
              <h2 className="row-title">
                Épisodes
                {!episodesLoading && episodes.length > 0 && (
                  <span className="ml-2 text-[var(--fs-meta)] font-normal text-muted-foreground">
                    {episodes.length} épisode{episodes.length > 1 ? 's' : ''}
                    {playableEpisodes.length > 0 ? ` · ${playableEpisodes.length} disponible${playableEpisodes.length > 1 ? 's' : ''}` : ''}
                    {upcomingCount > 0 ? ` · ${upcomingCount} à venir` : ''}
                  </span>
                )}
              </h2>
            </div>

            <div className="row !pb-3" style={{ ['--n' as string]: 'auto' }}>
              {details.seasons.map((n) => (
                <button
                  key={n}
                  onClick={() => setSeason(n)}
                  className={`filter-button !flex-none ${season === n ? 'active' : ''}`}
                >
                  Saison {n}
                  {seasonsWithLinks.has(n) && <span className="channel-live-dot" />}
                </button>
              ))}
            </div>

            {episodesLoading ? (
              <div className="row row-wide py-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i}>
                    <div className="skeleton aspect-video" />
                    <div className="mt-2 h-3 w-2/3 rounded-full bg-white/5" />
                  </div>
                ))}
              </div>
            ) : episodes.length > 0 ? (
              <EpisodeRow
                episodes={episodes as EpisodeView[]}
                seasonHasLinks={seasonHasLinks}
                playableEpisodes={playableEpisodes}
                playingEpisode={playingEpisode}
                onPlayEpisode={playEpisode}
              />
            ) : seasonAnnounced ? (
              <div className="page-x py-4">
                <div className="glass inline-flex items-center gap-3 rounded-[16px] px-4 py-3 animate-fade-in">
                  <CalendarClock className="h-5 w-5 text-[var(--gold-bright)]" strokeWidth={1.6} />
                  <span className="text-[var(--fs-body)] text-white/75">
                    Saison {season} annoncée. Les épisodes apparaîtront ici dès que leurs titres seront publiés.
                  </span>
                </div>
              </div>
            ) : null}
          </section>
        )}

        {isMovie ? <MovieGlancePanel extra={extra} /> : <SeriesPanel series={extra?.series} />}

        <TitleNumbers extra={extra} kind={kind} />

        <TitleCritics extra={extra} kind={kind} />

        {gallery.length > 1 && (
          <section className="section">
            <div className="row-head">
              <h2 className="row-title">Images</h2>
            </div>
            <div className="row row-wide py-2">
              {gallery.map((item, index) => (
                <button
                  key={item.src}
                  type="button"
                  onClick={(e) => openLightbox(gallery, index, e)}
                  className="media-card"
                  aria-label={`Agrandir l'image ${index + 1}`}
                >
                  <div className="media-card-image-wrapper wide">
                    <img src={item.src} alt="" loading="lazy" decoding="async" className="media-card-image" />
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {view.cast && view.cast.length > 0 && (
          <section className="section">
            <div className="row-head">
              <h2 className="row-title">Distribution</h2>
            </div>
            <div className="row py-2" style={{ ['--n' as string]: 'auto' }}>
              {view.cast.map((person, index) => {
                const photoIndex = castGallery.findIndex((p) => p.src === person.photo);
                return (
                  <div key={`${person.name}-${index}`} className="!flex-[0_0_clamp(76px,7vw,108px)] text-center">
                    <button
                      type="button"
                      disabled={!person.photo}
                      onClick={(e) => person.photo && openLightbox(castGallery, photoIndex, e)}
                      className="mx-auto mb-2 block aspect-square w-full overflow-hidden rounded-full border border-white/10 bg-white/5 transition-transform duration-300 hover:scale-105 hover:border-[rgba(210,174,109,.5)]"
                      aria-label={person.name}
                    >
                      {person.photo && <img src={person.photo} alt="" loading="lazy" className="h-full w-full object-cover" />}
                    </button>
                    <p className="line-clamp-1 text-[11px] font-semibold">{person.name}</p>
                    {person.role && <p className="line-clamp-1 text-[10px] text-muted-foreground">{person.role}</p>}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <TitleExtrasSections extra={extra} onOpenImage={openLightbox} />

        <TitleMoreFacts extra={extra} />
      </div>

      {lightbox && (
        <Lightbox
          items={lightbox.items}
          index={lightbox.index}
          origin={lightbox.origin}
          onClose={() => setLightbox(null)}
          onIndexChange={(index) => setLightbox((current) => (current ? { ...current, index, origin: null } : current))}
        />
      )}

      {showTrailer && hasTrailer && (
        <TrailerPlayer hls={view.trailer?.hls} mp4={view.trailer?.mp4} onClose={() => setShowTrailer(false)} />
      )}

      {player && (
        <PlayerModal
          isOpen
          onClose={() => setPlayer(null)}
          title={player.title}
          sub={player.sub}
          description={player.description}
          poster={posterFor(view.poster, 'card')}
          backdrop={player.backdrop}
          streamingOptions={player.options}
          onWatchParty={() => {
            setPlayer(null);
            navigate('/watch-party');
          }}
        />
      )}
    </div>
  );
}
