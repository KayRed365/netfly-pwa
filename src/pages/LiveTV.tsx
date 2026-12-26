import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Radio, Search, ChevronDown, ChevronLeft, ChevronRight, Globe, Tv, CalendarClock, LayoutGrid, Sparkles, Play, History, X } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import ChannelCard, { CountryFlag } from '@/components/ui/channel-card';
import { ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import LivePlayer from '@/components/live/LivePlayer';
import LiveHero from '@/components/live/LiveHero';
import LiveEventsHero from '@/components/live/LiveEventsHero';
import ErrorBoundary from '@/components/ErrorBoundary';
import { LiveChannelCard, LiveRow, LiveRowSkeleton, LivePagination } from '@/components/live/live-cards';
import CreateRoomModal from '@/components/watch-party/CreateRoomModal';
import WatchPartyPlayer from '@/components/watch-party/WatchPartyPlayer';
import { type Channel, type LiveChannels } from '@/lib/api';
import { loadChannels, flattenChannels, countryOf } from '@/lib/channels';
import {
  fetchLiveCatalog, fetchLiveEpgNow, fetchLiveTrending, fetchLiveEvents, fetchLiveForYou, fetchLiveHotEvents, fetchLiveRecaps,
  kidAllowsChannel, liveSearchMatch, formatHours, formatDayHour, logoProxyUrl, hotEventStatus, resolveLiveMediaUrl,
  type LiveChannel, type LiveNowNext, type TrendingItem, type LiveEvent, type HotEvent, type LiveRecap,
} from '@/lib/api-live';
import { toast } from 'sonner';
import { readLiveFavs, toggleLiveFav, pushLiveHistory, readLiveHistory, liveTasteCats, upsertLiveContinue } from '@/lib/live-favs';
import { applyHoverFlipClass } from '@/lib/hover-flip';
import { kidMaxAge } from '@/lib/kids-filter';
import { WatchRoom } from '@/lib/watch-party';
import '@/styles/live.css';

const PAGE = 60;
const EPG_REFRESH_MS = 45_000;

/* CHANTIER 12 (QA 2026-12-18) : dépôt Phisher — ses plugins IPTV (IPTVPlayer,
 * Microtv, OneTouchTV…) exposent des chaînes M3U8 directes, exécutées côté
 * serveur par le résolveur JVM (/plugin-search -> search() du plugin). Preuve
 * du jour : IPTVPlayer renvoie 25 chaînes HLS réelles, MNTV Music répond
 * HTTP 200 avec des segments live. Les profils ≤ 16 ans ne voient PAS cette
 * section (le contenu plugin n'est pas filtrable par âge : fail-closed). */
const PLUGIN_IPTV_REPO = 'https://raw.githubusercontent.com/phisher98/cloudstream-extensions-phisher/refs/heads/builds/repo.json';

interface PluginSearchHttpResponse {
  ok?: boolean;
  plugins?: Array<{ plugin?: string; ok?: boolean; results?: Array<{ name?: string; url?: string }> }>;
  sources?: Array<{ url?: string; hoster?: string; type?: string; direct?: boolean }>;
}

/* ===========================================================================
 * Phase 3.1 (Bloc C) — CHARGEMENT EN CASCADE, zéro écran bloquant :
 *   t+0   → squelettes du hero et de chaque rangée (mêmes dimensions, CLS ~0) ;
 *   t+~0,3 s → « Chauds » arrive → le hero et sa rangée se remplissent seuls ;
 *   ensuite → Pour vous, Événements, puis le catalogue (filtres + grille)
 *   chacun apparaît DÈS QUE ses données arrivent, jamais en bloc.
 * L'EPG est chargé PAR LOT groupé (80 ids/appel) et seulement pour les ids
 * affichés : les cartes se remplissent au fil de l'eau sans bloquer la rangée.
 * =========================================================================== */

export default function LiveTV() {
  const navigate = useNavigate();
  const [channels, setChannels] = useState<LiveChannel[]>([]);
  const [catalogDone, setCatalogDone] = useState(false);
  const [hasError, setHasError] = useState(false);
  // Tentative de chargement du catalogue : incrémentée par « Réessayer ».
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [tab, setTab] = useState<'une' | 'grid' | 'recaps'>('une');
  // Phase 4 (Bloc 7) — récapitulatifs : chargés UNIQUEMENT à l'ouverture de
  // l'onglet (chargement différé, aucune requête au boot de la page).
  const [recaps, setRecaps] = useState<LiveRecap[] | null>(null);
  const [recapsLoading, setRecapsLoading] = useState(false);
  // Phase 5.1 (P1-1b) — le bouton « Revoir » ouvre le MODAL iframe du résumé
  // (YouTube/Dailymotion, lazy) — plus jamais openChannel ni Live TV.
  const [recapVideo, setRecapVideo] = useState<LiveRecap | null>(null);
  useEffect(() => {
    if (tab !== 'recaps' || recaps !== null || recapsLoading) return;
    setRecapsLoading(true);
    fetchLiveRecaps()
      .then((items) => setRecaps(items))
      .catch(() => setRecaps([]))
      .finally(() => setRecapsLoading(false));
  }, [tab, recaps, recapsLoading]);
  const [category, setCategory] = useState('all');
  const [country, setCountry] = useState('all');
  const [query, setQuery] = useState('');
  const [flagsOpen, setFlagsOpen] = useState(false);
  // Phase 3.4 (Bloc D) — pagination avancée : page courante de la grille
  // (PAGE chaînes par page), contrôle numéros + flèches + « page X sur Y ».
  const [page, setPage] = useState(1);
  const [selectedChannel, setSelectedChannel] = useState<LiveChannel | null>(null);
  const [showWatchPartyModal, setShowWatchPartyModal] = useState(false);
  const [activeWatchRoom, setActiveWatchRoom] = useState<WatchRoom | null>(null);
  // Ancre de repositionnement au changement de page (zéro perte de scroll).
  const gridTopRef = useRef<HTMLDivElement | null>(null);

  // Phase 3 — EPG « maintenant » (id EPG -> now/next), rafraîchi toutes les 45 s.
  const [epg, setEpg] = useState<Record<string, LiveNowNext | null>>({});
  // Bloc D (mission Phase 3.3) — horloge partagée tick 30 s : la progression
  // des cartes avance ENTRE les refetchs EPG (plus aucune barre figée à 0 %).
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 30_000);
    return () => window.clearInterval(t);
  }, []);
  // Phase 3 — rangées BFF. Chacune a son état : elles s'affichent indépendamment.
  const [trending, setTrending] = useState<TrendingItem[]>([]);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  // Bloc 6 (mission 24/12) — événements chauds avec vraies images
  // (TheSportsDB/ESPN/EPG) : hero + rangée « Chauds ». Profil Enfant : non chargés.
  const [hotEvents, setHotEvents] = useState<HotEvent[]>([]);
  const [forYou, setForYou] = useState<LiveChannel[]>([]);
  // Phase 3 — favoris (slug -> true), historique poussé au clic.
  const [favs, setFavs] = useState<Record<string, boolean>>({});

  const maxAge = kidMaxAge();
  const kidsMode = maxAge !== null;

  // Bloc 2 : détection du survol réel (classe `flip-enabled` sur <html>) —
  // une seule application par montage de page.
  useEffect(() => { applyHoverFlipClass(); }, []);

  // CHANTIER 12 : chaînes IPTV issues des plugins activés (adultes uniquement).
  const [pluginChannels, setPluginChannels] = useState<Channel[]>([]);
  const [pluginLoading, setPluginLoading] = useState(false);
  const [pluginLoaded, setPluginLoaded] = useState(false);
  const [pluginError, setPluginError] = useState<string | null>(null);

  const loadPluginChannels = useCallback(async (term: string) => {
    setPluginLoading(true);
    setPluginError(null);
    try {
      const qs = new URLSearchParams({ repo: PLUGIN_IPTV_REPO, title: term || 'news', kind: 'iptv', max: '2' });
      const r = await fetch(`/plugin-search?${qs.toString()}`, { signal: AbortSignal.timeout(150_000) });
      const j = (await r.json()) as PluginSearchHttpResponse;
      const out: Channel[] = [];
      const seen = new Set();
      for (const s of j?.sources || []) {
        if (!s.url || seen.has(s.url)) continue;
        if (!/^https?:\/\//i.test(s.url)) continue;
        seen.add(s.url);
        out.push({
          name: s.hoster ? s.hoster.replace(/\b\w/g, (c) => c.toUpperCase()) : 'Chaîne plugin',
          url: s.url,
          newsid: `plugin-${seen.size}`,
          logo: '',
          category: 'Plugin IPTV',
          player_url: s.url,
          category_id: 'plugin-iptv',
          live: true,
        });
        if (out.length >= 48) break;
      }
      setPluginChannels(out);
      setPluginLoaded(true);
      if (!out.length) setPluginError(j?.ok === false ? 'Plugin IPTV injoignable' : 'Aucune chaîne renvoyée par le plugin');
    } catch (e) {
      setPluginError(String(e instanceof Error ? e.message : e).slice(0, 120));
      setPluginLoaded(true);
    } finally {
      setPluginLoading(false);
    }
  }, []);

  /* ---------- CASCADE 1/2 : les 3 rangées BFF en parallèle, dès le mount ---------- */
  useEffect(() => {
    let alive = true;
    fetchLiveTrending()
      .then((t) => alive && setTrending(t.filter((c) => kidAllowsChannel(c, maxAge))))
      .catch(() => undefined);
    fetchLiveEvents().then((ev) => alive && setEvents(ev)).catch(() => undefined);
    // Bloc 6 : événements chauds (hors profil Enfant — aucune image d'art).
    if (maxAge === null) fetchLiveHotEvents().then((ev) => alive && setHotEvents(ev)).catch(() => undefined);
    const favList = readLiveFavs();
    const map: Record<string, boolean> = {};
    favList.forEach((f) => { map[f.slug] = true; });
    setFavs(map);
    const hist = readLiveHistory().map((h) => h.slug);
    fetchLiveForYou({ favs: favList.map((f) => f.slug).slice(0, 20), hist: hist.slice(0, 40), cats: liveTasteCats(), maxAge })
      .then((f) => alive && setForYou(f))
      .catch(() => undefined);
    return () => { alive = false; };
  }, [maxAge]);

  /* ---------- CASCADE 2/2 : catalogue complet en ARRIÈRE-PLAN ----------
   * Il alimente les filtres, la grille (onglet « Toutes les chaînes ») et la
   * rangée « En ce moment ». Son arrivée ne bloque plus AUCUN rendu.
   * Phase 3.5 (Bloc 3) — un catalogue VIDE n'est JAMAIS un succès accepté
   * (panne réelle 24/12 : amont endormi → « 0 chaîne dans ce pays » affiché
   * comme un état normal). Liste vide = échec → reprises espacées (8 s),
   * puis carte d'erreur avec Réessayer — jamais une grille vide silencieuse. */
  useEffect(() => {
    let alive = true;
    const attempt = async (): Promise<LiveChannel[]> => {
      try {
        const merged = await fetchLiveCatalog();
        if (merged && merged.all_channels?.length) return merged.all_channels;
      } catch { /* repli ci-dessous */ }
      // Repli : ancien endpoint (Watch Party et CI en dépendent — non-régression).
      const { data } = await loadChannels();
      const flat = flattenChannels(data) as LiveChannel[];
      if (flat.length) return flat;
      throw new Error('catalogue vide');
    };
    (async () => {
      setCatalogDone(false);
      // Phase 3.5 — reprises espacées pendant la fenêtre de réveil Railway
      // (l'amont dormant répond 502 → 30-60 s de réveil) : 3 essais internes
      // avant la carte d'erreur, puis Réessayer manuel + reprise auto 20 s.
      let lastErr: unknown = null;
      for (let i = 0; i < 3; i++) {
        try {
          const list = await attempt();
          if (alive && list.length) { setChannels(list); setHasError(false); lastErr = null; break; }
          lastErr = new Error('catalogue vide');
        } catch (e) { lastErr = e; }
        await new Promise((r) => setTimeout(r, 8000));
      }
      if (!alive) return;
      if (!lastErr) { setCatalogDone(true); return; }
      setHasError(true);
      setCatalogDone(true);
      // Reprise automatique silencieuse : tant que le catalogue est vide, on
      // retente toutes les 20 s (jusqu'à 5 fois) — l'utilisateur voit la
      // grille se remplir SEULE après le réveil du service, sans cliquer.
      for (let k = 0; k < 5; k++) {
        await new Promise((r) => setTimeout(r, 20_000));
        if (!alive) return;
        try {
          const list = await attempt();
          if (list.length) { setChannels(list); setHasError(false); return; }
        } catch { /* reprise suivante */ }
      }
    })();
    return () => { alive = false; };
  }, [catalogAttempt]);

  const handleToggleFav = useCallback((c: LiveChannel) => {
    const added = toggleLiveFav(c);
    const slug = String(c.slug || c.newsid || c.name);
    setFavs((m) => ({ ...m, [slug]: added }));
  }, []);

  /* ---------- EPG en cascade : lots groupés, ids affichés uniquement ---------- */
  const epgReq = useRef<Set<string>>(new Set());
  const loadEpg = useCallback(async (ids: string[], force = false) => {
    const fresh = force ? ids.filter(Boolean) : ids.filter((id) => id && !epgReq.current.has(id));
    for (const id of fresh) epgReq.current.add(id);
    for (let i = 0; i < fresh.length; i += 80) {
      const batch = fresh.slice(i, i + 80);
      if (!batch.length) continue;
      const d = await fetchLiveEpgNow(batch);
      setEpg((cur) => ({ ...cur, ...d }));
    }
  }, []);

  // PHASE 1.4 : sur un profil restreint, uniquement Enfants (≤12) / Enfants+Anime (13-16).
  const liveCategories = useMemo(() => {
    if (maxAge === null) return null;
    return maxAge <= 12 ? new Set(['kids']) : new Set(['kids', 'anime']);
  }, [maxAge]);

  const kidChannels = useMemo(
    () => (liveCategories ? channels.filter((c) => liveCategories.has(c.category_id || '')) : channels),
    [channels, liveCategories]
  );

  // Graine EPG à l'arrivée du catalogue : un lot groupé pour les 80 premières
  // chaînes appariées (alimente « En ce moment » + les premières cartes).
  const trackedIds = useMemo(() => {
    const ids: string[] = [];
    for (const c of forYou) if (c.epgId) ids.push(c.epgId);
    for (const c of kidChannels.slice(0, 120)) if (c.epgId) ids.push(c.epgId);
    return Array.from(new Set(ids)).slice(0, 200);
  }, [forYou, kidChannels]);

  useEffect(() => {
    void loadEpg(trackedIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedIds.join(',')]);

  // Refresh 45 s : re-fetch des ids SUIVIS + de la GRILLE affichée. Constat
  // Bloc D réel : les cartes de la grille chargeaient leur EPG UNE fois au
  // scroll — leur barre restait à la valeur du chargement (souvent 0 %).
  const trackedRef = useRef<string[]>([]);
  trackedRef.current = trackedIds;
  useEffect(() => {
    const t = window.setInterval(() => {
      void loadEpg(trackedRef.current, true);
      void loadEpg(gridIdsRef.current, true);
    }, EPG_REFRESH_MS);
    return () => window.clearInterval(t);
  }, [loadEpg]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    kidChannels.forEach((c) => {
      const key = (c.category || 'Autres').trim();
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const derived = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b, 'fr'));
    const guaranteed = liveCategories
      // Phase 5.2 (P1-1) — « Jeunesse » est la SEULE catégorie jeunesse du set
      // fermé (lib/live-canon RAW_CAT_TO_LABEL) : la chip garantie d'un profil
      // restreint dit « Jeunesse » (et non « Enfants », qui réintroduisait une
      // 2e catégorie concurrente — retour utilisateur incident 25/12).
      // 13-16 ans : « Anime » reste garantie (les chaînes anime ont un label
      // fermé qui ne s'appelle pas « Anime »).
      ? (maxAge !== null && maxAge <= 12 ? ['Jeunesse'] : ['Jeunesse', 'Anime']).filter((n) => !derived.includes(n))
      : [];
    return ['all', ...guaranteed, ...derived];
  }, [kidChannels, liveCategories, maxAge]);

  const countries = useMemo(() => {
    const counts = new Map<string, number>();
    kidChannels.forEach((c) => {
      if (category !== 'all' && (c.category || 'Autres').trim() !== category) return;
      const code = countryOf(c as Channel);
      if (!code) return;
      counts.set(code, (counts.get(code) || 0) + 1);
    });
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [kidChannels, category]);

  useEffect(() => {
    if (maxAge === null || !catalogDone) return;
    if (category !== 'all' && !categories.includes(category)) setCategory('all');
  }, [maxAge, catalogDone, categories, category]);

  // Phase 3.5 (Bloc 3) — pays STALE : un code de pays mémorisé qui disparaît
  // du filtre (changement de catégorie, catalogue raccourci) produisait un
  // état « 0 chaîne dans ce pays » permanent avec le pill « Tous » pourtant
  // visuellement correct. Un pays absent de la liste est réinitialisé.
  useEffect(() => {
    if (!catalogDone || country === 'all') return;
    if (countries.length && !countries.some(([code]) => code === country)) setCountry('all');
  }, [catalogDone, countries, country]);

  const filtered = useMemo(() => {
    return kidChannels.filter((c) => {
      if (category !== 'all' && (c.category || 'Autres').trim() !== category) return false;
      if (country !== 'all' && countryOf(c as Channel) !== country) return false;
      if (!liveSearchMatch(c, query, c.epgId ? epg[c.epgId] : null)) return false;
      return true;
    });
  }, [kidChannels, category, country, query, epg]);

  /* Phase 3.4 (Bloc D) — PAGINATION AVANCÉE : le chargement incrémental au
   * scroll (IntersectionObserver + « Charger les chaînes ») est remplacé par
   * un contrôle de page complet (numéros + flèches + « page X sur Y ») dans
   * la DA Netfly. Zéro bug de scroll/perte de position : chaque changement de
   * page replace la grille en haut (scrollIntoView), le EPG suit la page
   * affichée (cascade par lots, inchangée). */
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const goToPage = useCallback((p: number) => {
    setPage(Math.min(Math.max(1, p), Math.max(1, Math.ceil(filtered.length / PAGE))));
    // Repositionnement stable : le haut de la grille reste visible.
    gridTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [filtered.length]);

  useEffect(() => {
    setPage(1);
  }, [category, country, query]);

  const displayed = useMemo(
    () => filtered.slice((page - 1) * PAGE, (page - 1) * PAGE + PAGE),
    [filtered, page]
  );

  // EPG de la grille : uniquement la partiel affichée (cascade réelle — les
  // cartes se remplissent au fil du scroll, jamais 3 390 ids d'un coup).
  const gridIds = useMemo(() => displayed.map((c) => c.epgId).filter(Boolean) as string[], [displayed]);
  const gridIdsRef = useRef<string[]>([]);
  gridIdsRef.current = gridIds.slice(0, 80);
  useEffect(() => { void loadEpg(gridIds.slice(0, 80)); }, [gridIds.join(','), loadEpg]);

  // Rangées de l'onglet « À la une ».
  const nowPlaying = useMemo(
    () => kidChannels.filter((c) => c.epgId && epg[c.epgId]?.now).slice(0, 16),
    [kidChannels, epg]
  );

  /* ---------- Navigation : clic carte = FICHE /live/<slug> (Phase 3.1) ---------- */
  const openDetail = useCallback((c: LiveChannel) => {
    navigate(`/live/${encodeURIComponent(String(c.slug || c.newsid || c.name))}`);
  }, [navigate]);

  // Bloc 6 — CTA du hero événement : ouvre la FICHE de la chaîne diffusante
  // avec lecture immédiate (?play=1, deep link validé Phase 3.1).
  const watchHotEvent = useCallback((channelSlug: string) => {
    navigate(`/live/${encodeURIComponent(channelSlug)}?play=1`);
  }, [navigate]);

  // Raccourci secondaire : lecture pop-up immédiate (bouton lecture de carte,
  // bouton « Regarder » du hero, clic sur un événement).
  const openChannel = useCallback((c: LiveChannel) => {
    setSelectedChannel(c);
    pushLiveHistory(c);
    // Graine EPG : les items « chauds » portent leur now/next (aucune attente
    // du refresh de 45 s pour afficher le programme dans le pop-up) +
    // « Continuer à regarder » (A.3) rempli dès l'ouverture de la lecture.
    const t = trending.find((x) => (x.slug || x.newsid) === (c.slug || c.newsid));
    if (c.epgId && t?.epg?.now && !epg[c.epgId]) setEpg((cur) => ({ ...cur, [c.epgId as string]: t.epg }));
    const nowProg = (c.epgId ? epg[c.epgId]?.now : null) || t?.epg?.now || null;
    if (nowProg) upsertLiveContinue(c, { ...nowProg, progress_pct: undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trending, epg]);

  const handleWatchPartyCreated = (room: WatchRoom) => {
    setShowWatchPartyModal(false);
    setSelectedChannel(null);
    setActiveWatchRoom(room);
  };

  // Phase 5.2 (P1-3) — Watch Party Live : `player_url` n'existe plus dans les
  // réponses BFF (retrait Phase 5.1 — clé Northlive jamais exposée). Le flux
  // est RÉSOLU au moment où l'utilisateur ouvre la Watch Party, via le BFF
  // (/v2/live/stream/<slug>) — la room reçoit une m3u8 jouable au lieu de
  // `undefined`. Échec honnête : toast + modal non ouvert.
  const [wpMediaUrl, setWpMediaUrl] = useState<string>('');
  const openWatchParty = useCallback(async (c: LiveChannel) => {
    setWpMediaUrl('');
    setShowWatchPartyModal(true);
    const url = await resolveLiveMediaUrl(c).catch(() => null);
    if (url) setWpMediaUrl(url);
    else {
      setShowWatchPartyModal(false);
      toast.error("Flux de la chaîne indisponible pour la Watch Party — réessaie dans quelques secondes.");
    }
  }, []);

  const countLabel = catalogDone
    ? `${filtered.length} chaîne${filtered.length > 1 ? 's' : ''}${country !== 'all' ? ' dans ce pays' : ''}${category !== 'all' ? ` · ${category}` : ''}`
    : 'Chargement du catalogue…';

  return (
    <div className="min-h-screen">
      <Navbar />

      {/* Bloc 1 : padding-top inclut --safe-top (navbar fixe + encoche) —
          aligné sur .pad-safe-top utilisé par les autres pages. */}
      <main className="page-x pb-24" style={{ paddingTop: 'calc(var(--safe-top) + var(--nav-h) + 24px)' }}>
        <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-[var(--fs-title)] font-bold leading-tight">
              <Radio className="h-[0.8em] w-[0.8em] text-[var(--live-green)]" strokeWidth={1.9} />
              TV en direct
            </h1>
            <p className="mt-1 text-[var(--fs-meta)] text-muted-foreground">{countLabel}</p>
            {maxAge !== null && (
              <p className="mt-1 text-[12px] text-white/45" data-testid="live-kids-note">
                Profil {maxAge} ans : chaînes Jeunesse uniquement.
              </p>
            )}
          </div>

          {tab === 'grid' && (
            <div className="relative w-full max-w-xs">
              <Search
                className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40"
                strokeWidth={1.75}
              />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Rechercher une chaîne ou un programme…"
                aria-label="Rechercher une chaîne ou un programme"
                className="glass h-11 w-full rounded-full pl-11 pr-4 text-[var(--fs-body)] outline-none placeholder:text-white/35 focus:border-[rgba(210,174,109,.45)]"
              />
            </div>
          )}
        </header>

        {/* Onglets : rangées éditoriales par défaut, grille complète en second
            (B.3 — plus de 3 390 logos en vrac à l'ouverture). */}
        <div className="live-tabs" role="tablist" aria-label="Sections TV en direct" data-testid="live-tabs">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'une'}
            className={`live-tab ${tab === 'une' ? 'on' : ''}`}
            onClick={() => setTab('une')}
          >
            <Sparkles className="h-4 w-4" strokeWidth={1.8} /> À la une
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'grid'}
            className={`live-tab ${tab === 'grid' ? 'on' : ''}`}
            onClick={() => setTab('grid')}
            data-testid="live-tab-grid"
          >
            <LayoutGrid className="h-4 w-4" strokeWidth={1.8} /> Toutes les chaînes
          </button>
          {/* Phase 4 (Bloc 7) — récapitulatifs sportifs : les événements
              terminés (score réel quand la source le fournit, vidéo externe
              seulement si elle existe réellement). */}
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'recaps'}
            className={`live-tab ${tab === 'recaps' ? 'on' : ''}`}
            onClick={() => setTab('recaps')}
            data-testid="live-tab-recaps"
          >
            <History className="h-4 w-4" strokeWidth={1.8} /> Récapitulatifs
          </button>
        </div>

        {/* ==================== ONGLET « À la une » ==================== */}
        {tab === 'une' && (
          <>
            {/* Bloc 6 — HERO basé sur les événements chauds (image réelle,
                heure, chaîne diffusante, rotation MANUELLE uniquement).
                Repli : hero « chaîne chaude » (validé) puis squelette. */}
            {!kidsMode && hotEvents.length > 0 ? (
              <LiveEventsHero events={hotEvents} onWatch={watchHotEvent} />
            ) : trending.length > 0 ? (
              <LiveHero items={trending} kidsMode={kidsMode} onWatch={openChannel} onOpen={openDetail} />
            ) : (
              <div className="live-hero live-hero-skeleton" aria-hidden data-testid="live-hero-skeleton">
                <div className="live-hero-media" />
                <div className="live-hero-body">
                  <div className="skeleton h-6 w-40 rounded-full" />
                  <div className="skeleton mt-4 h-8 w-72 rounded-full" />
                  <div className="skeleton mt-3 h-4 w-full max-w-[46ch] rounded-full" />
                  <div className="skeleton mt-2 h-4 w-1/2 rounded-full" />
                  <div className="skeleton mt-5 h-11 w-44 rounded-full" />
                </div>
              </div>
            )}

            {nowPlaying.length > 0 ? (
              <LiveRow title="En ce moment" testId="live-row-now">
                {nowPlaying.map((c) => (
                  <div className="live-row-item" key={`now-${c.slug || c.newsid}`}>
                    <LiveChannelCard

                      nowSec={nowSec}                      channel={c}
                      epg={c.epgId ? epg[c.epgId] : null}
                      fav={Boolean(favs[String(c.slug || c.newsid || c.name)])}
                      onClick={openDetail}
                      onPlay={openChannel}
                      onToggleFav={handleToggleFav}
                    />
                  </div>
                ))}
              </LiveRow>
            ) : (
              <LiveRowSkeleton title="En ce moment" testId="live-row-now-skeleton" />
            )}

            {trending.length > 0 ? (
              <LiveRow title="Chauds maintenant" testId="live-row-trending">
                {trending.map((t) => (
                  <div className="live-row-item" key={`hot-${t.slug || t.newsid}`}>
                    <LiveChannelCard

                      nowSec={nowSec}                      channel={t}
                      epg={t.epg}
                      fav={Boolean(favs[String(t.slug || t.newsid || t.name)])}
                      onClick={openDetail}
                      onPlay={openChannel}
                      onToggleFav={handleToggleFav}
                    />
                  </div>
                ))}
              </LiveRow>
            ) : (
              <LiveRowSkeleton title="Chauds maintenant" testId="live-row-trending-skeleton" />
            )}

            {forYou.length > 0 ? (
              <LiveRow title="Pour vous" testId="live-row-foryou">
                {forYou.map((c) => (
                  <div className="live-row-item" key={`fy-${c.slug || c.newsid}`}>
                    <LiveChannelCard

                      nowSec={nowSec}                      channel={c}
                      epg={c.epgId ? epg[c.epgId] : null}
                      fav={Boolean(favs[String(c.slug || c.newsid || c.name)])}
                      onClick={openDetail}
                      onPlay={openChannel}
                      onToggleFav={handleToggleFav}
                    />
                  </div>
                ))}
              </LiveRow>
            ) : (
              <LiveRowSkeleton title="Pour vous" testId="live-row-foryou-skeleton" />
            )}

            {/* Bloc 6 — rangée « Chauds » : événements avec VRAIES images
                (affiche TheSportsDB, icône XMLTVFr), heure et chaîne. Un
                événement sans chaîne s'affiche sans CTA de lecture.
                Phase 3.4 (Bloc B) — la carte se RETOURNE au survol comme les
                cartes VOD/Live : face arrière = sport/ligue, horaires complets,
                chaîne diffusante + bouton « Voir la fiche ». */}
            {!kidsMode && hotEvents.length > 0 ? (
              <LiveRow title="Événements chauds" testId="live-row-hotevents">
                {hotEvents.slice(0, 14).map((ev, i) => {
                  // Phase 3.5 (Blocs 2/3) — défense anti-crash : une source
                  // externe (TheSportsDB) sans tableau channels provoquait un
                  // TypeError qui démontait TOUTE la page (page blanche réelle
                  // du 24/12). Optional chaining + repli propre.
                  const chan = ev.channels?.[0] || null;
                  const img = ev.image || ev.fighters?.[0] || '';
                  // Comportement clic inchangé (non-régression Bloc 6) : fiche
                  // de la chaîne diffusante avec lecture immédiate (?play=1).
                  const openDetailEv = () => { if (chan) watchHotEvent(String(chan.slug || chan.newsid || chan.name)); };
                  const front = (
                    <>
                      <span className="live-hotevent-media">
                        {img ? (
                          <img
                            src={img}
                            alt=""
                            width={280}
                            height={158}
                            loading="lazy"
                            decoding="async"
                            onError={(e) => { (e.currentTarget as HTMLImageElement).style.opacity = '0'; }}
                          />
                        ) : null}
                        <span className="live-hotevent-when">
                          <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.8} />
                          {formatHours(ev.start, ev.stop)}
                        </span>
                        {ev.start <= Date.now() / 1000 && ev.stop > Date.now() / 1000 && (
                          <span className="live-badge live-badge-sm"><span className="live-badge-dot" />Direct</span>
                        )}
                      </span>
                      <span className="live-hotevent-body">
                        <span className="live-hotevent-title">{ev.title}</span>
                        <span className="live-hotevent-channel">
                          {chan ? chan.name : 'Chaîne non diffusée'}
                          {ev.league ? ` · ${ev.league}` : ''}
                        </span>
                      </span>
                    </>
                  );
                  return (
                    <div className="live-row-item" key={`hot-ev-${i}-${ev.start}`}>
                      <div className="live-hotevent-wrap">
                        <div className="live-hotevent-flip">
                          {chan ? (
                            <button type="button" className="live-hotevent" onClick={openDetailEv} data-testid="live-hotevent-card">
                              {front}
                            </button>
                          ) : (
                            <div className="live-hotevent is-muted" data-testid="live-hotevent-card">
                              {front}
                            </div>
                          )}
                          <div className="live-hotevent-back" aria-hidden>
                            <span className="live-hotevent-back-sport">
                              {ev.sport || 'Sport'}
                              {ev.league ? ` · ${ev.league}` : ''}
                            </span>
                            <span className="live-hotevent-back-title">{ev.title}</span>
                            <span className="live-hotevent-back-when">
                              <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.8} />
                              {formatHours(ev.start, ev.stop)}
                              {hotEventStatus(ev, Date.now() / 1000) === 'live' ? ' · En direct' : ''}
                              {hotEventStatus(ev, Date.now() / 1000) === 'postponed' ? ' · Reporté' : ''}
                            </span>
                            <span className="live-hotevent-back-chan">
                              {chan ? `Diffusé sur ${chan.name}` : 'Aucune chaîne de notre catalogue ne le diffuse'}
                            </span>
                            {chan ? (
                              <span className="live-hotevent-back-cta">
                                <Play className="h-3 w-3 fill-current" strokeWidth={1.8} />
                                Voir la fiche
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </LiveRow>
            ) : events.length > 0 ? (
              <LiveRow title="Événements à venir" testId="live-row-events">
                {events.slice(0, 14).map((ev, i) => (
                  <div className="live-row-item" key={`ev-${i}-${ev.start}`}>
                    <button
                      type="button"
                      className="live-event"
                      onClick={() => openDetail(ev.channel)}
                      data-testid="live-event-card"
                    >
                      <span className="live-event-when">
                        <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.8} />
                        {formatHours(ev.start, ev.stop)}
                      </span>
                      <span className="live-event-title">{ev.title}</span>
                      <span className="live-event-channel">{ev.channel.name}</span>
                    </button>
                  </div>
                ))}
              </LiveRow>
            ) : (
              <LiveRowSkeleton title="Événements à venir" testId="live-row-events-skeleton" />
            )}
          </>
        )}

        {/* ================ ONGLET « Toutes les chaînes » ================ */}
        {tab === 'grid' && (
          <>
            {countries.length > 0 && (
              <section className="glass mb-4 rounded-[18px] p-2.5">
                <div className="mb-1.5 flex items-center justify-between px-1.5">
                  <span className="flex items-center gap-1.5 text-[var(--fs-meta)] text-muted-foreground">
                    <Globe className="h-3.5 w-3.5" strokeWidth={1.8} />
                    Trier par pays
                  </span>
                  {countries.length > 8 && (
                    <button
                      onClick={() => setFlagsOpen((v) => !v)}
                      className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[.04] px-2.5 py-1 text-[11px] text-white/70 transition-colors hover:text-white"
                    >
                      {flagsOpen ? 'Réduire' : `Tout afficher (${countries.length})`}
                      <ChevronDown
                        className={`h-3 w-3 transition-transform duration-300 ${flagsOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                  )}
                </div>

                <div className={`flag-bar ${flagsOpen ? 'open' : ''}`}>
                  <button
                    onClick={() => setCountry('all')}
                    className={`flag-pill ${country === 'all' ? 'on' : ''}`}
                    aria-pressed={country === 'all'}
                  >
                    <span className="flag-pill-globe">
                      <Globe className="h-4 w-4" strokeWidth={1.8} />
                    </span>
                    <span className="flag-pill-label">Tous</span>
                  </button>

                  {countries.map(([code, count]) => (
                    <button
                      key={code}
                      onClick={() => setCountry((c) => (c === code ? 'all' : code))}
                      className={`flag-pill ${country === code ? 'on' : ''}`}
                      aria-pressed={country === code}
                      title={`${code} · ${count} chaînes`}
                    >
                      <CountryFlag code={code} size="md" />
                      <span className="flag-pill-label">
                        {code} · {count}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <div className="mb-6 flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
              {categories.map((c) => (
                <button
                  key={c}
                  onClick={() => setCategory(c)}
                  className={`filter-button !flex-none ${category === c ? 'active' : ''}`}
                >
                  {c === 'all' ? 'Toutes' : c}
                </button>
              ))}
            </div>

            {/* CHANTIER 12 : chaînes IPTV des plugins activés — adultes uniquement
                (contenu plugin non filtrable par âge, fail-closed). Le bouton charge
                les chaînes M3U8 via /plugin-search (exécution serveur du plugin). */}
            {maxAge === null && (
              <section className="glass mb-6 rounded-[18px] p-4" data-testid="plugin-iptv-section">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[var(--fs-body)] font-semibold">
                    <Tv className="h-4 w-4 text-[var(--live-green)]" strokeWidth={1.9} />
                    Chaînes de tes plugins IPTV
                  </span>
                  <button
                    onClick={() => loadPluginChannels(query.trim())}
                    disabled={pluginLoading}
                    className="rounded-full border border-white/10 bg-white/[.05] px-4 py-1.5 text-[13px] text-white/80 transition-colors hover:text-white disabled:opacity-50"
                    data-testid="plugin-iptv-load"
                  >
                    {pluginLoading ? 'Chargement des plugins…' : pluginLoaded ? 'Recharger' : 'Charger mes plugins IPTV'}
                  </button>
                </div>
                {pluginError && pluginChannels.length === 0 && (
                  <p className="text-[13px] text-white/50">{pluginError} — le dépôt du plugin répond peut-être lentement.</p>
                )}
                {pluginLoading && pluginChannels.length === 0 && (
                  <div className="grid-channels">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <ChannelCardSkeleton key={i} />
                    ))}
                  </div>
                )}
                {pluginChannels.length > 0 && (
                  <div className="grid-channels" data-testid="plugin-iptv-channels">
                    {/* CHANTIER 12 : les chaînes plugin gardent le POP-UP direct —
                        elles n'existent pas dans le catalogue BFF (aucun slug) :
                        la fiche /live/<slug> leur renverrait « introuvable ». */}
                    {pluginChannels.map((c) => (
                      <ChannelCard key={c.newsid} channel={c} onClick={openChannel} />
                    ))}
                  </div>
                )}
                {pluginLoaded && !pluginLoading && !pluginError && pluginChannels.length === 0 && (
                  <p className="text-[13px] text-white/50">Aucune chaîne plugin directe renvoyée.</p>
                )}
              </section>
            )}

            {!catalogDone && !hasError ? (
              <div className="grid-channels" aria-hidden>
                {Array.from({ length: 24 }).map((_, i) => (
                  <ChannelCardSkeleton key={i} />
                ))}
              </div>
            ) : hasError ? (
              <div className="glass mx-auto max-w-md rounded-[22px] p-8 text-center">
                <p className="text-[var(--fs-body)] text-muted-foreground">
                  Impossible de charger les chaînes pour le moment.
                </p>
                <button
                  onClick={() => { setHasError(false); setCatalogAttempt((a) => a + 1); }}
                  className="glass-button mt-4 !justify-center"
                >
                  Réessayer
                </button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-16 text-center" data-testid="live-grid-empty">
                <p className="text-[var(--fs-body)] text-muted-foreground">
                  Aucune chaîne ne correspond à ce filtre.
                </p>
                {/* Phase 3.5 (Bloc 3) — réinitialisation à un clic : l'état vide
                    doit toujours avoir une sortie visible (jamais un cul-de-sac). */}
                {(country !== 'all' || category !== 'all' || query.trim()) && (
                  <button
                    type="button"
                    className="glass-button mt-4 !justify-center"
                    onClick={() => { setCountry('all'); setCategory('all'); setQuery(''); }}
                    data-testid="live-grid-reset-filters"
                  >
                    Réinitialiser les filtres
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="grid-channels" ref={gridTopRef}>
                  {displayed.map((channel) => (
                    <LiveChannelCard
                      nowSec={nowSec}
                      key={channel.slug || channel.newsid || `${channel.name}-${channel.player_url}`}
                      channel={channel}
                      epg={channel.epgId ? epg[channel.epgId] : null}
                      fav={Boolean(favs[String(channel.slug || channel.newsid || channel.name)])}
                      onClick={openDetail}
                      onPlay={openChannel}
                      onToggleFav={handleToggleFav}
                    />
                  ))}
                </div>
                <LivePagination
                  page={page}
                  totalPages={totalPages}
                  total={filtered.length}
                  onPage={goToPage}
                />
              </>
            )}
          </>
        )}

        {/* ============ ONGLET « Récapitulatifs » (Phase 4, Bloc 7) ============
            Événements TERMINÉS : score UNIQUEMENT si la source le fournit,
            vidéo externe UNIQUEMENT si elle existe réellement (lien différé,
            la vidéo reste sur sa plateforme) — jamais de contenu inventé. */}
        {tab === 'recaps' && (
          <section aria-label="Récapitulatifs sportifs" data-testid="live-recaps">
            {recapsLoading ? (
              <div className="py-16 text-center" data-testid="live-recaps-loading">
                <p className="text-[var(--fs-body)] text-muted-foreground">Chargement des récapitulatifs…</p>
              </div>
            ) : !recaps || recaps.length === 0 ? (
              <div className="py-16 text-center" data-testid="live-recaps-empty">
                <p className="text-[var(--fs-body)] text-muted-foreground">
                  Aucun récapitulatif fiable disponible pour l'instant — les événements terminés apparaîtront ici dès que la source en fournit.
                </p>
              </div>
            ) : (
              <div className="grid-channels" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
                {recaps.slice(0, 24).map((r, i) => (
                  <article key={`${r.title}-${r.finished_at}-${i}`} className="glass overflow-hidden rounded-[18px] flex flex-col" data-testid="live-recap-card">
                    {/* Phase 5.1 (P1-1c) — emplacement image à hauteur FIXE : les
                        cartes ne se déforment plus. Le dégradé Netfly est TOUJOURS
                        derrière l'image : image absente ou en erreur → placeholder
                        (plus jamais onError→display:none qui cassait la carte). */}
                    <div className="live-recap-thumb" data-testid="live-recap-thumb">
                      {(r.video_thumb || r.image) ? (
                        <img src={r.video_thumb || r.image} alt="" loading="lazy" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                      ) : null}
                    </div>
                    <div className="p-3 flex-1 flex flex-col">
                      <p className="text-[12px] font-semibold text-[var(--gold-bright,#e8b64c)]">
                        {r.sport}{r.league ? ` · ${r.league}` : ''}
                      </p>
                      <p className="mt-0.5 text-[14px] font-semibold leading-snug text-white">{r.title}</p>
                      {r.score ? (
                        <p className="mt-1 text-[18px] font-bold tabular-nums text-white" data-testid="live-recap-score">
                          {r.score.home} – {r.score.away}
                        </p>
                      ) : (
                        <p className="mt-1 text-[12px] text-white/50">Score non communiqué par la source</p>
                      )}
                      <p className="mt-1 text-[12px] text-white/50">{formatDayHour(r.finished_at, nowSec)}{r.venue ? ` · ${r.venue}` : ''}</p>
                      <div className="mt-auto flex flex-col gap-2 pt-2">
                        {/* P1-1b — « Revoir » = RÉSUMÉ vidéo uniquement. Avec embed →
                            modal iframe (lazy, autoplay) ; sans vidéo réelle → bouton
                            désactivé honnête. JAMAIS openChannel ici. */}
                        {r.embed_url ? (
                          <button type="button" className="glass-button glass-gold !justify-center" data-testid="live-recap-video" onClick={() => setRecapVideo(r)}>
                            <Play className="h-4 w-4 fill-current" strokeWidth={1.8} /> Revoir le résumé
                          </button>
                        ) : (
                          <button type="button" className="glass-button !justify-center opacity-50" data-testid="live-recap-video-missing" aria-disabled="true" disabled title="Résumé vidéo non disponible">
                            Résumé vidéo non disponible
                          </button>
                        )}
                        {r.channel ? (
                          <button type="button" className="glass-button !justify-center" onClick={() => openChannel(r.channel as never)} data-testid="live-recap-channel">
                            <Tv className="h-4 w-4" strokeWidth={1.8} /> Voir la chaîne · {r.channel.name}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Phase 5.1 (P1-1b) — MODAL résumé vidéo : iframe externes YouTube-nocookie /
          Dailymotion (lazy + autoplay) — la vidéo reste sur sa plateforme, aucune
          donnée vidéo ne passe par Netfly ; fermeture par ×, Échap ou clic voile. */}
      {recapVideo && (
        <div
          className="recap-video-veil"
          role="dialog"
          aria-modal="true"
          aria-label={`Résumé : ${recapVideo.title}`}
          data-testid="recap-video-modal"
          onClick={(e) => { if (e.target === e.currentTarget) setRecapVideo(null); }}
        >
          <div className="recap-video-card glass">
            <div className="recap-video-head">
              <p className="text-[14px] font-semibold leading-snug text-white">{recapVideo.title}</p>
              <button type="button" className="glass-icon !h-9 !w-9" onClick={() => setRecapVideo(null)} aria-label="Fermer" data-testid="recap-video-close">
                <X className="h-4 w-4" strokeWidth={1.8} />
              </button>
            </div>
            <iframe
              src={recapVideo.embed_url || undefined}
              loading="lazy"
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
              allowFullScreen
              title={`Résumé : ${recapVideo.title}`}
              className="recap-video-frame"
              data-testid="recap-video-iframe"
            />
            <p className="recap-video-src">
              Résumé hébergé par {recapVideo.video_source === 'dailymotion' ? 'Dailymotion' : 'YouTube'} · vidéo externe — Netfly ne stocke aucune vidéo.
            </p>
          </div>
        </div>
      )}

      {selectedChannel && !showWatchPartyModal && (
        <ErrorBoundary
          label="lecteur-live"
          compact
          onClose={() => setSelectedChannel(null)}
        >
          <LivePlayer
            channel={selectedChannel}
            epg={selectedChannel.epgId ? epg[selectedChannel.epgId] : null}
            onClose={() => setSelectedChannel(null)}
            onWatchParty={() => void openWatchParty(selectedChannel)}
          />
        </ErrorBoundary>
      )}

      {showWatchPartyModal && selectedChannel && (
        <CreateRoomModal
          isOpen={showWatchPartyModal}
          onClose={() => setShowWatchPartyModal(false)}
          onRoomCreated={handleWatchPartyCreated}
          mediaTitle={selectedChannel.name}
          mediaUrl={wpMediaUrl || ''}
          mediaType="live"
          coverUrl={selectedChannel.logo}
        />
      )}

      {activeWatchRoom && (
        <WatchPartyPlayer
          room={activeWatchRoom}
          streamUrl={activeWatchRoom.media_url}
          onClose={() => setActiveWatchRoom(null)}
        />
      )}
    </div>
  );
}
