import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import Navbar from '@/components/layout/Navbar';
import HeroSection from '@/components/ui/hero-section';
import Carousel from '@/components/ui/content-carousel';
import TitleCard from '@/components/ui/title-card';
import ChannelCard from '@/components/ui/channel-card';
import ContinueWatchingCard from '@/components/ui/continue-watching-card';
import { MediaCardSkeleton, WideCardSkeleton, ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import PlayerModal, { filterPremiumPlayers } from '@/components/ui/player-modal';
import { forYou } from '@/lib/taste';
import { removeFromHistory, clearHistory, mergeHistory } from '@/lib/history';
import { fetchContinueWatching } from '@/lib/profile-history';
import { extractedSources } from '@/lib/extractors';
import { buildPlayOptions, type PlayOption } from '@/lib/play-options';
import { getEpisodeSources } from '@/lib/catalog-episodes';
import {
  getTrending,
  getChart,
  getKidsRow,
  getTitle,
  getSources,
  resolvePlayUrl,
  KIDS_ROWS,
  type TitleCard as Card,
  type TitleDetails,
} from '@/lib/catalog';
import { readActive } from '@/lib/profiles';
// P5.10 B-5 — cache catalogue stale-while-revalidate : le dernier catalogue
// reçu est affiché IMMÉDIATEMENT à l'ouverture pendant que le serveur
// Railway se réveille (cold start 30-90 s = skeletons vides des captures).
import { readCatalogCache, writeCatalogCache } from '@/lib/catalog-cache';
import { cardsAllowedForKid, isAgeRestricted, kidMaxAge } from '@/lib/kids-filter';
import {
  getLiveChannels,
  getContinueWatching,
  CONTINUE_WATCHING_EVENT,
  getMovieDetails,
  type Channel,
  type WatchingItem,
} from '@/lib/api';

// PlayOption est importé de lib/play-options (BUG 5 : pipeline partagé).

type ResumeState = {
  title: string;
  streamingOptions: PlayOption[];
  trackingKey: string;
  startAt?: number;
  poster?: string;
  sub?: string;
};

/** « S1 · É3 », « Saison 1 · Épisode 03 » -> { season, episode }. */
function parseEpisode(info?: string): { season: number; episode: number } | null {
  if (!info) return null;
  const m = info.match(/S(?:aison)?\s*(\d+)\D+?[ÉE](?:pisode)?\s*(\d+)/i);
  return m ? { season: Number(m[1]), episode: Number(m[2]) } : null;
}

async function resolveTokens(list: Array<{ id?: string; hoster?: string; lang?: string }>): Promise<PlayOption[]> {
  const usable = list.filter((s) => !!s.id);
  const resolved = await Promise.allSettled(usable.map((s) => resolvePlayUrl(s.id as string)));
  return resolved
    .map((r, i) =>
      r.status === 'fulfilled'
        ? { url: r.value.url, player: usable[i].hoster || 'Lecteur', version: usable[i].lang || 'VF' }
        : null
    )
    .filter((o): o is PlayOption => !!o);
}

export default function Index() {
  // tuple useState (forme structurante — voir phase 5.11, séquences d'affichage)
  const moviesState = useState<Card[]>([]);
  const movies = moviesState[0];
  const setMovies = moviesState[1];
  const [series, setSeries] = useState<Card[]>([]);
  const [topCharts, setTopCharts] = useState<Card[]>([]);
  const [personal, setPersonal] = useState<{ genres: string[]; items: Card[] }>({ genres: [], items: [] });
  const [kidsRows, setKidsRows] = useState<{ label: string; items: Card[] }[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const heroState = useState<TitleDetails | null>(null);
  const hero = heroState[0];
  const setHero = heroState[1];
  const [continueWatching, setContinueWatching] = useState<WatchingItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  // P5.10 B-5 — vrai quand le fetch frais a échoué mais qu'un cache local
  // est affiché : bannière « Démarrage du serveur… » au-dessus des rangées
  // servies par le cache (jamais de skeletons vides en cas de cold start).
  const [coldStart, setColdStart] = useState(false);
  // P0-6 (5.11) : re-tentatives auto bornées pendant un cold start réel.
  const coldRetriesRef = useRef(0);
  // Phase 3.1 : les cartes « Chaînes TV » ouvrent la FICHE de détail live
  // (parité Films/Séries) — plus de pop-up direct depuis l'accueil.
  const navigate = useNavigate();
  const openLiveChannel = useCallback((channel: Channel) => {
    navigate(`/live/${encodeURIComponent(String(channel.newsid || channel.name))}`);
  }, [navigate]);
  const [resumePlayer, setResumePlayer] = useState<ResumeState | null>(null);
  const [resuming, setResuming] = useState<string | null>(null);
  const [clearArmed, setClearArmed] = useState(false);
  const clearTimer = useRef<number | null>(null);

  const isKid = !!readActive()?.is_kid;
  // QA 2026-12 : les chaînes TV live ne sont pas filtrables par âge — elles
  // sont masquées pour TOUT profil restreint (« 16 ans » compris), pas
  // seulement le mode Enfant.
  const restricted = isAgeRestricted();
  // Identifiant du profil actif : refetch des rangées à CHAQUE changement de
  // profil (avant, un passage adulte -> adulte ne rechargeait rien).
  const [activeId, setActiveId] = useState<string | null>(() => readActive()?.id ?? null);
  // P0-9 (Phase 5.4) : bouton « Réessayer » du bandeau catalogue indisponible.
  const [reloadTick, setReloadTick] = useState(0);
  useEffect(() => {
    const onProfileChanged = () => setActiveId(readActive()?.id ?? null);
    window.addEventListener('netfly:profile-changed', onProfileChanged);
    return () => window.removeEventListener('netfly:profile-changed', onProfileChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      // P5.10 B-5 — HYDRATATION IMMÉDIATE depuis le cache local : si le
      // dernier catalogue de la session précédente existe, il est affiché
      // tout de suite (isLoading=false) pendant que le serveur se réveille.
      // Le fetch frais ci-dessous remplace les rangées dès sa réponse.
      // P0-6 (5.11) : PLUS AUCUN setColdStart(true) ici — la bannière « serveur
      // en démarrage » ne s'affiche JAMAIS avant le premier fetch. Le simple
      // fait d'hydrater depuis le cache n'est pas une preuve que le serveur
      // est down : c'était le message prématuré vu à chaque ouverture
      // (capture 8). La bannière ne peut venir que d'un échec RÉEL du fetch
      // frais (branche en aval), et le wording est pro.
      const cached = readCatalogCache();
      if (cached && cached.movies.length) {
        setMovies(cached.movies as Card[]);
        setSeries(cached.series as Card[]);
        setContinueWatching(getContinueWatching());
        setIsLoading(false);
        console.log(`[catalog-cache] hydratation locale (${cached.movies.length} films / ${cached.series.length} séries, ${Math.round((Date.now() - cached.savedAt) / 60000)} min)`);
      }
      const trendingAll = await Promise.allSettled([
        getTrending('movie', 50),
        getTrending('series', 50),
        getLiveChannels(),
      ]);
      const moviesRes = trendingAll[0];
      const seriesRes = trendingAll[1];
      const liveRes = trendingAll[2];
      if (cancelled) return;

      const topMovies = moviesRes.status === 'fulfilled' ? moviesRes.value.items : [];
      const topSeries = seriesRes.status === 'fulfilled' ? seriesRes.value.items : [];

      setMovies(topMovies);
      setSeries(topSeries);
      // P5.10 B-5 : échec total du fetch frais — si le cache local tourne,
      // on le CONSERVE (pas d'écrasement par []) et la bannière de démarrage
      // reste ; sinon comportement historique (bandeau indisponible).
      // P5.10 B-5 + P0-6 (5.11) : échec total du fetch frais — si le cache
      // local tourne, on le CONSERVE et SEULEMENT LÀ la bannière honnête
      // s'affiche (jamais avant le fetch : message prématuré supprimé), avec
      // wording pro et re-tentatives AUTOMATIQUES BORNÉES (3 × 12 s — la
      // bannière promettait « rafraîchissement automatique » sans jamais
      // le faire).
      if (topMovies.length === 0 && topSeries.length === 0) {
        if (cached && cached.movies.length) {
          setMovies(cached.movies as Card[]);
          setSeries(cached.series as Card[]);
          setColdStart(true);
          if (coldRetriesRef.current < 3) {
            coldRetriesRef.current += 1;
            const delay = coldRetriesRef.current * 4000; // 12 s, 16 s, 20 s
            window.setTimeout(() => { if (!cancelled) setReloadTick((t) => t + 1); }, delay);
          }
        } else {
          setCatalogError(true);
        }
      } else {
        writeCatalogCache(topMovies, topSeries);
        coldRetriesRef.current = 0;
        setColdStart(false);
      }
      // MISSION P8 (QA 2026-12-18) : l'amont trending a des hoquets transitoires
      // documentés (réponse vide ~2 min) — « Séries du moment » restait VIDE en
      // bas de l'accueil Enfant. Repli immédiat sur le pool Enfant certifié
      // (charts kids_* déjà servis par l'API) : la rangée ne reste jamais vide.
      if (topSeries.length === 0 && restricted) {
        getKidsRow('kids_animation', 40)
          .then((fb) => { if (!cancelled && fb.items.length) setSeries(fb.items); })
          .catch(() => undefined);
      }
      if (topMovies.length === 0 && restricted) {
        getKidsRow('kids_pixar', 40)
          .then((fb) => { if (!cancelled && fb.items.length) setMovies(fb.items); })
          .catch(() => undefined);
      }

      if (liveRes.status === 'fulfilled') {
        // Un profil restreint ne voit pas les chaînes TV live (non filtrables par âge).
        setChannels(restricted ? [] : liveRes.value.all_channels.slice(0, 12));
      }

      setContinueWatching(getContinueWatching());
      setIsLoading(false);

      // BUG 1.3 (QA 2026-12) : « Continuer à regarder » suit le profil dans
      // Supabase — le cache local n'est qu'un repli hors-ligne. Au chargement
      // (notamment à l'ouverture de l'EXE), on tire la liste DU NUAGE et on la
      // fusionne dans le cache : ce qui a été vu sur un autre appareil
      // apparaît immédiatement ici. L'échec réseau ne casse rien (le cache
      // local reste affiché).
      fetchContinueWatching(20)
        .then((remote) => {
          if (cancelled || !remote) return;
          setContinueWatching(mergeHistory(remote));
        })
        .catch(() => undefined);

      // Rangées Jeunesse : chargées uniquement sur un profil Enfant.
      // 50 cartes demandées (au lieu de 24) pour compenser le filtrage par
      // âge fail-closed côté API et tenir >= 20 titres par rangée.
      if (isKid) {
        Promise.allSettled(KIDS_ROWS.map((r) => getKidsRow(r.name, 50))).then((rows) => {
          if (cancelled) return;
          setKidsRows(
            rows
              .map((r, i) => ({
                label: KIDS_ROWS[i].label,
                items: r.status === 'fulfilled' ? r.value.items : [],
              }))
              .filter((r) => r.items.length >= 4)
          );
        });
      }

      const first = forYou([...topMovies, ...topSeries]);
      if (!cancelled) setPersonal(first);
      // CHANTIER 2 (CI 2026-12-17) : les classements Top se chargent
      // INCONDITIONNELLEMENT — l'ancien garde `first.genres.length`
      // (personnalisation à goûter non vide) laissait « Les mieux notés »
      // vide sur un profil neuf sans historique de goûts.
      Promise.allSettled([
        getChart('popular_movies', 60),
        getChart('popular_series', 60),
        getChart('top_movies', 60),
        getChart('top_series', 60),
      ]).then((charts) => {
        if (cancelled) return;
        const all = charts.map((c) => (c.status === 'fulfilled' ? c.value.items : []));
        const extra = all.flat();
        // Phase 4.1 : vrais classements Top (top_movies/top_series) pour
        // « Les mieux notés », au lieu de recopier les rangées du moment.
        setTopCharts([...all[2], ...all[3]]);
        setPersonal(forYou([...topMovies, ...topSeries, ...extra]));
      });

      const pool = [...topMovies.slice(0, 5), ...topSeries.slice(0, 3)];
      const pick = pool[Math.floor(Math.random() * pool.length)];
      if (pick) {
        // P1-3 (Phase 5.4) — HERO D'ABORD : le héros s'affiche dès la réponse
        // trending (la CARTE porte déjà titre/affiche/synopsis/note) — plus
        // d'attente de la fiche complète (getTitle pouvait prendre 30-45 s à
        // froid). La fiche complète n'arrive qu'en UPGRADE (backdrops 16:9,
        // bande-annonce), sans jamais retarder le premier rendu. Aucun cache
        // de triche : tout vient du fetch trending de CE rendu.
        if (!cancelled) setHero(pick as unknown as TitleDetails);
        getTitle(pick.id)
          .then((full) => { if (!cancelled) setHero({ ...full, rank: pick.rank }); })
          .catch(() => { /* la carte instantanée reste affichée */ });
      }
    }

    load();
    return () => {
      cancelled = true;
      if (clearTimer.current) window.clearTimeout(clearTimer.current);
    };
  }, [isKid, restricted, activeId, reloadTick]);

  /**
   * Reprise depuis « Continuer à regarder ».
   * Avant : seules les sources French-Stream du FILM étaient demandées. Pour un épisode,
   * ou un titre que seuls les extracteurs connaissent (anime, AnimeSama, Frembed), la liste
   * était vide et la fonction sortait sans rien afficher : clic sans effet.
   * Maintenant : épisode exact (lu dans « S1 · É3 »), French-Stream + extracteurs (flux
   * directs d'abord, lecteurs hébergeurs en repli), et un message si rien ne répond.
   */
  const handleResumePlay = useCallback(async (item: WatchingItem) => {
    if (resuming) return;
    // Phase 3.1 : reprise d'une CHAÎNE TV — ouvre la fiche /live/<slug> qui
    // lance la lecture (?play=1). Aucun pipeline VOD n'est sollicité.
    if (item.type === 'live' || item.url.startsWith('/live/')) {
      navigate(`/live/${encodeURIComponent(item.url.slice('/live/'.length))}?play=1`);
      return;
    }
    const startAt = item.currentTime && item.currentTime > 10 ? Math.max(0, item.currentTime - 5) : 0;
    setResuming(item.url);
    try {
      if (item.url.startsWith('/t/')) {
        const token = item.url.slice(3);
        const details = await getTitle(token);
        const ep = details.kind === 'series' ? parseEpisode(item.episodeInfo) || { season: 1, episode: 1 } : null;
        const meta = { title: details.title, original_title: details.original_title, year: details.year };

        const [fsList, direct] = await Promise.all([
          ep
            ? getEpisodeSources(token, ep.season, ep.episode, meta).catch(() => [])
            : getSources(token).then((d) => d.sources || []).catch(() => []),
          extractedSources({
            title: details.title,
            originalTitle: details.original_title,
            year: details.year,
            kind: ep ? 'series' : 'movie',
            season: ep?.season,
            episode: ep?.episode,
            embeds: true,
          }).catch(() => []),
        ]);
        const hosted = await resolveTokens(fsList as Array<{ id?: string; hoster?: string; lang?: string }>);
        // BUG 5 (QA réelle 2026-12) : le chemin « Continuer à regarder » utilisait
        // un pipeline DIFFÉRENT de la fiche détail — pas d'extraction des
        // hébergeurs en flux directs, pas de dédup des panneaux — d'où « 4
        // sources, 0 direct, que des iframes » contre « 11 sources, 6 directes »
        // depuis la fiche. Même pipeline désormais (lib/play-options) : le
        // compteur affiché est IDENTIQUE à celui de la fiche détail.
        const options = filterPremiumPlayers(await buildPlayOptions(direct, hosted));

        if (!options.length) {
          toast.error(`Aucune source ne répond pour « ${item.title} » pour l'instant.`);
          return;
        }
        setResumePlayer({
          title: item.title,
          streamingOptions: options,
          trackingKey: item.url,
          startAt,
          poster: item.cover,
          sub: item.episodeInfo,
        });
        return;
      }

      // Ancien format conservé le temps que les reprises enregistrées expirent.
      if (item.type === 'movie') {
        const details = await getMovieDetails(item.url);
        const filtered = filterPremiumPlayers(details?.streaming || []);
        if (filtered.length > 0) {
          setResumePlayer({
            title: details.title,
            streamingOptions: filtered,
            trackingKey: item.url,
            startAt,
            poster: item.cover,
          });
          return;
        }
      }
      toast.error('Cette reprise date de l’ancienne version. Ouvre la fiche pour relancer la lecture.');
    } catch (error) {
      console.error('Reprise de lecture impossible', error);
      toast.error('Reprise impossible pour le moment. Réessaie dans un instant.');
    } finally {
      setResuming(null);
    }
  }, [resuming, navigate]);

  const handleRemove = useCallback((item: WatchingItem) => {
    setContinueWatching(removeFromHistory(item.url));
  }, []);

  const handleClearAll = useCallback(() => {
    if (!clearArmed) {
      setClearArmed(true);
      if (clearTimer.current) window.clearTimeout(clearTimer.current);
      clearTimer.current = window.setTimeout(() => setClearArmed(false), 4000);
      return;
    }
    if (clearTimer.current) window.clearTimeout(clearTimer.current);
    clearHistory();
    setContinueWatching([]);
    setClearArmed(false);
  }, [clearArmed]);

  const closeResume = useCallback(() => {
    setResumePlayer(null);
    setContinueWatching(getContinueWatching());
  }, []);

  // CHANTIER 6 (QA 2026-12) : le titre relancé remonte en 1re position
  // IMMÉDIATEMENT (même session, sans recharger) — chaque écriture de
  // progression (saveProgress) déclenche l'événement, la rangée se re-trie.
  useEffect(() => {
    const refresh = () => setContinueWatching(getContinueWatching());
    window.addEventListener(CONTINUE_WATCHING_EVENT, refresh);
    return () => window.removeEventListener(CONTINUE_WATCHING_EVENT, refresh);
  }, []);

  // Phase 4.1 (QA 2026-12) : une œuvre ne peut apparaître qu'UNE fois sur
  // l'accueil. Ordre de consommation des ids (celui du rendu, du haut vers le
  // bas) : rangées Jeunesse -> « Pour toi » -> Films du moment -> Séries du
  // moment -> « Les mieux notés ». Chaque rangée exclut tout ce qui est déjà
  // apparu au-dessus d'elle.
  // Phase 4.1 : une œuvre n'apparaît qu'UNE fois sur l'accueil. L'ordre de
  // CONSOMMATION suit l'ordre de rendu (haut vers le bas) :
  //  - profil RESTREINT (Enfant/ado) : « Les mieux notés » D'ABORD (après
  //    Continuer à regarder) — CHANTIER 2 (QA 2026-12-17) : les rangées
  //    Jeunesse (jusqu'à 50 titres chacune) consommaient tout le pool
  //    certifié et la rangée n'était plus jamais rendue ;
  //  - profil standard : Jeunesse -> Pour toi -> du moment -> mieux notés.
  const topSeen = new Set<string>();
  // CHANTIER 3 (recadrage 17/12) : « Les mieux notés » est une couche
  // fail-closed avant l'écran. Les cartes viennent de getChart (kidSafe),
  // mais la rangée re-vérifie en mémoire sur un profil restreint : une
  // régression amont ne doit plus jamais remettre Death Note devant un
  // enfant de 12 ans.
  const topRated = topCharts
    .filter((i) => typeof i.rating === 'number' && (i.rating || 0) >= 7)
    .filter((i) => {
      if (topSeen.has(i.id)) return false;
      topSeen.add(i.id);
      return true;
    })
    .filter((i) => cardsAllowedForKid([i], kidMaxAge()).length === 1)
    .sort((a, b) => (b.rating || 0) - (a.rating || 0))
    .slice(0, 18);
  const topRatedIds = new Set(topRated.map((i) => i.id));

  const kidsSeen = new Set(topRatedIds);
  const kidsDedup = kidsRows.map((row) => ({
    ...row,
    items: row.items.filter((i) => {
      if (kidsSeen.has(i.id)) return false;
      kidsSeen.add(i.id);
      return true;
    }),
  }));

  const rowSeen = new Set<string>();
  const keepFresh = (list: Card[]): Card[] =>
    list.filter((i) => {
      if (rowSeen.has(i.id) || kidsSeen.has(i.id)) return false;
      rowSeen.add(i.id);
      return true;
    });
  const rowMovies = keepFresh(movies);
  const rowSeries = keepFresh(series);

  const fySeen = new Set<string>();
  const personalItems = personal.items.filter((i) => {
    if (rowSeen.has(i.id) || kidsSeen.has(i.id) || fySeen.has(i.id)) return false;
    fySeen.add(i.id);
    return true;
  });

  const forYouTitle = personal.genres.length
    ? `Pour toi · ${personal.genres.slice(0, 2).join(' & ')}`
    : 'Pour toi';

  const clearAction = (
    <button
      type="button"
      className={`cw-clear${clearArmed ? ' armed' : ''}`}
      onClick={handleClearAll}
      aria-label={clearArmed ? "Confirmer : vider l'historique" : "Vider l'historique"}
    >
      {clearArmed ? 'Confirmer' : 'Tout effacer'}
    </button>
  );

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <HeroSection item={hero} isLoading={isLoading && !hero} />

      <div className="after-hero pb-10">
        {/* P5.10 B-5 — bannière cold start Railway : le contenu affiché vient
            du cache local le temps que le serveur se réveille (30-90 s).
            Message honnête + réessai, JAMAIS des skeletons silencieux. */}
        {coldStart && !isLoading && (
          <div className="page-x mb-6">
            <div className="surface-panel flex flex-wrap items-center justify-between gap-3 p-4 text-[var(--fs-meta)] text-muted-foreground" data-testid="cold-start-banner">
              <span>Connexion en cours… le service Netfly se réveille (30-90 s). Les rangées affichent ta dernière session en attendant.</span>
              <button
                type="button"
                className="glass-button glass-gold shrink-0"
                data-testid="cold-start-retry"
                onClick={() => { setIsLoading(true); setColdStart(false); setReloadTick((t) => t + 1); }}
              >
                Réessayer
              </button>
            </div>
          </div>
        )}
        {catalogError && !isLoading && (
          <div className="page-x mb-6">
            <div className="surface-panel flex flex-wrap items-center justify-between gap-3 p-4 text-[var(--fs-meta)] text-muted-foreground">
              <span>Le catalogue est momentanément indisponible.</span>
              <button
                type="button"
                className="glass-button glass-gold shrink-0"
                data-testid="catalog-retry"
                onClick={() => { setIsLoading(true); setCatalogError(false); setReloadTick((t) => t + 1); }}
              >
                Réessayer
              </button>
            </div>
          </div>
        )}

        {isLoading ? (
          <Carousel title="Continuer à regarder" wide>
            {Array.from({ length: 4 }).map((_, i) => <WideCardSkeleton key={i} />)}
          </Carousel>
        ) : continueWatching.length > 0 ? (
          <Carousel title="Continuer à regarder" wide action={clearAction}>
            {continueWatching.map((item) => (
              <ContinueWatchingCard
                key={item.url}
                item={item}
                onPlay={handleResumePlay}
                onRemove={handleRemove}
                loading={resuming === item.url}
              />
            ))}
          </Carousel>
        ) : null}

        {/* CHANTIER 2 : sur un profil restreint, « Les mieux notés » est rendu
            juste après « Continuer à regarder » — les rangées Jeunesse
            consomment ensuite le reste du pool certifié (ordre de
            consommation plus haut). */}
        {isKid && (isLoading || topRated.length > 0) && (
          <Carousel title="Les mieux notés">
            {isLoading
              ? Array.from({ length: 8 }).map((_, i) => <MediaCardSkeleton key={i} />)
              : topRated.map((item) => <TitleCard key={`top-${item.id}`} item={item} />)}
          </Carousel>
        )}

        {/* Rangées Jeunesse : uniquement sur un profil Enfant, au-dessus du reste. */}
        {isKid &&
          kidsDedup.map((row) => (
            <Carousel key={`kids-${row.label}`} title={row.label}>
              {row.items.map((item) => <TitleCard key={`kids-${item.id}`} item={item} />)}
            </Carousel>
          ))}

        {personal.items.length >= 4 && (
          <Carousel title={forYouTitle}>
            {personalItems.map((item) => <TitleCard key={`fy-${item.id}`} item={item} />)}
          </Carousel>
        )}

        <Carousel title="Films du moment" viewAllLink="/search">
          {isLoading
            ? Array.from({ length: 8 }).map((_, i) => <MediaCardSkeleton key={i} />)
            : rowMovies.map((item) => <TitleCard key={item.id} item={item} />)}
        </Carousel>

        <Carousel title="Séries du moment" viewAllLink="/search">
          {isLoading
            ? Array.from({ length: 8 }).map((_, i) => <MediaCardSkeleton key={i} />)
            : rowSeries.map((item) => <TitleCard key={`s-${item.id}`} item={item} />)}
        </Carousel>

        {!isKid && (
          <section className="section">
            <div className="row-head">
              <div className="flex items-center gap-3">
                <h2 className="row-title">Chaînes TV</h2>
                <span className="live-badge">
                  <span className="live-dot" />
                  En direct
                </span>
              </div>
              <Link
                to="/live"
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-[var(--gold-bright)]"
              >
                Voir tout
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
              </Link>
            </div>

            <div className="row">
              {isLoading
                ? Array.from({ length: 8 }).map((_, i) => <ChannelCardSkeleton key={i} />)
                : channels.map((channel) => (
                    <ChannelCard key={channel.newsid} channel={channel} onClick={openLiveChannel} />
                  ))}
            </div>
          </section>
        )}

        {!isKid && (isLoading || topRated.length > 0) && (
          <Carousel title="Les mieux notés">
            {isLoading
              ? Array.from({ length: 8 }).map((_, i) => <MediaCardSkeleton key={i} />)
              : topRated.map((item) => <TitleCard key={`top2-${item.id}`} item={item} />)}
          </Carousel>
        )}
      </div>

      {resumePlayer && (
        <PlayerModal
          isOpen
          onClose={closeResume}
          title={resumePlayer.title}
          sub={resumePlayer.sub}
          poster={resumePlayer.poster}
          trackingKey={resumePlayer.trackingKey}
          initialTimeSeconds={resumePlayer.startAt}
          streamingOptions={resumePlayer.streamingOptions}
        />
      )}
    </div>
  );
}
