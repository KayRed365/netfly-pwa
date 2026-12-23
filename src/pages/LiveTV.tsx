import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Radio, Search, ChevronDown, Globe, Tv, CalendarClock } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import ChannelCard, { CountryFlag } from '@/components/ui/channel-card';
import { ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import LivePlayer from '@/components/live/LivePlayer';
import LiveHero from '@/components/live/LiveHero';
import { LiveChannelCard, LiveRow } from '@/components/live/live-cards';
import CreateRoomModal from '@/components/watch-party/CreateRoomModal';
import WatchPartyPlayer from '@/components/watch-party/WatchPartyPlayer';
import { type Channel, type LiveChannels } from '@/lib/api';
import { loadChannels, flattenChannels, countryOf } from '@/lib/channels';
import {
  fetchLiveCatalog, fetchLiveEpgNow, fetchLiveTrending, fetchLiveEvents, fetchLiveForYou,
  kidAllowsChannel, liveSearchMatch, formatHours,
  type LiveChannel, type LiveNowNext, type TrendingItem, type LiveEvent,
} from '@/lib/api-live';
import { readLiveFavs, toggleLiveFav, pushLiveHistory, readLiveHistory, liveTasteCats } from '@/lib/live-favs';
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

export default function LiveTV() {
  const [channels, setChannels] = useState<LiveChannel[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [category, setCategory] = useState('all');
  const [country, setCountry] = useState('all');
  const [query, setQuery] = useState('');
  const [flagsOpen, setFlagsOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE);
  const [selectedChannel, setSelectedChannel] = useState<LiveChannel | null>(null);
  const [showWatchPartyModal, setShowWatchPartyModal] = useState(false);
  const [activeWatchRoom, setActiveWatchRoom] = useState<WatchRoom | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Phase 3 — EPG « maintenant » (id EPG -> now/next), rafraîchi toutes les 45 s.
  const [epg, setEpg] = useState<Record<string, LiveNowNext | null>>({});
  // Phase 3 — rangées BFF.
  const [trending, setTrending] = useState<TrendingItem[]>([]);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [forYou, setForYou] = useState<LiveChannel[]>([]);
  // Phase 3 — favoris (slug -> true), historique poussé au clic.
  const [favs, setFavs] = useState<Record<string, boolean>>({});
  const favsVersion = useRef(0);

  const maxAge = kidMaxAge();
  const kidsMode = maxAge !== null;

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

  // ---- Catalogue : BFF fusionné d'abord, repli catalogue amont historique ----
  const fetchChannels = useCallback(async () => {
    setIsLoading(true);
    setHasError(false);
    const attempt = async () => {
      const merged = await fetchLiveCatalog();
      if (merged && merged.all_channels?.length) {
        setChannels(merged.all_channels);
        return;
      }
      // Repli : ancien endpoint (Watch Party et CI en dépendent — non-régression).
      const { data } = await loadChannels();
      setChannels(flattenChannels(data) as LiveChannel[]);
    };
    try {
      await attempt();
    } catch {
      await new Promise((r) => setTimeout(r, 3000));
      try {
        await attempt();
      } catch {
        setHasError(true);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchChannels();
  }, [fetchChannels]);

  // ---- Rangées BFF (trending / events / pour-vous) + favoris ----
  useEffect(() => {
    const load = async () => {
      setTrending((await fetchLiveTrending()).filter((c) => kidAllowsChannel(c, maxAge)));
      setEvents(await fetchLiveEvents());
      const favList = readLiveFavs();
      const map: Record<string, boolean> = {};
      favList.forEach((f) => { map[f.slug] = true; });
      setFavs(map);
      const hist = readLiveHistory().map((h) => h.slug);
      setForYou(await fetchLiveForYou({
        favs: favList.map((f) => f.slug).slice(0, 20),
        hist: hist.slice(0, 40),
        cats: liveTasteCats(),
        maxAge,
      }));
    };
    void load();
  }, [maxAge]);

  const handleToggleFav = useCallback((c: LiveChannel) => {
    const added = toggleLiveFav(c);
    const slug = String(c.slug || c.newsid || c.name);
    setFavs((m) => ({ ...m, [slug]: added }));
    favsVersion.current += 1;
  }, []);

  // ---- EPG « maintenant » : ids suivis = héros + rangées + grille visible ----
  const trackedIds = useMemo(() => {
    const ids: string[] = [];
    for (const t of trending) if (t.epgId) ids.push(t.epgId);
    for (const c of forYou) if (c.epgId) ids.push(c.epgId);
    for (const c of channels) if (c.epgId) ids.push(c.epgId);
    return Array.from(new Set(ids)).slice(0, 80);
  }, [trending, forYou, channels]);

  const refreshEpg = useCallback(async (ids: string[]) => {
    if (!ids.length) return;
    const d = await fetchLiveEpgNow(ids);
    setEpg((cur) => ({ ...cur, ...d }));
  }, []);

  useEffect(() => {
    void refreshEpg(trackedIds);
    const t = window.setInterval(() => void refreshEpg(trackedIds), EPG_REFRESH_MS);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedIds.join(',')]);

  // PHASE 1.4 : sur un profil restreint, uniquement Enfants (≤12) / Enfants+Anime (13-16).
  const liveCategories = useMemo(() => {
    if (maxAge === null) return null;
    return maxAge <= 12 ? new Set(['kids']) : new Set(['kids', 'anime']);
  }, [maxAge]);

  const kidChannels = useMemo(
    () => (liveCategories ? channels.filter((c) => liveCategories.has(c.category_id || '')) : channels),
    [channels, liveCategories]
  );

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    kidChannels.forEach((c) => {
      const key = (c.category || 'Autres').trim();
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const derived = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b, 'fr'));
    const guaranteed = liveCategories
      ? (maxAge <= 12 ? ['Enfants'] : ['Enfants', 'Anime']).filter((n) => !derived.includes(n))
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
    if (maxAge === null || isLoading) return;
    if (category !== 'all' && !categories.includes(category)) setCategory('all');
  }, [maxAge, isLoading, categories, category]);

  const filtered = useMemo(() => {
    return kidChannels.filter((c) => {
      if (category !== 'all' && (c.category || 'Autres').trim() !== category) return false;
      if (country !== 'all' && countryOf(c as Channel) !== country) return false;
      if (!liveSearchMatch(c, query, c.epgId ? epg[c.epgId] : null)) return false;
      return true;
    });
  }, [kidChannels, category, country, query, epg]);

  useEffect(() => {
    setVisibleCount(PAGE);
  }, [category, country, query]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((n) => Math.min(n + PAGE, filtered.length));
        }
      },
      { rootMargin: '600px 0px' }
    );
    io.observe(node);
    return () => io.disconnect();
  }, [filtered.length]);

  const displayed = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

  // Rangées dérivées du catalogue + EPG.
  const nowPlaying = useMemo(
    () => kidChannels.filter((c) => c.epgId && epg[c.epgId]?.now).slice(0, 16),
    [kidChannels, epg]
  );

  const openChannel = useCallback((c: LiveChannel) => {
    setSelectedChannel(c);
    pushLiveHistory(c);
    // Graine EPG : les items « chauds » portent leur now/next (aucune attente
    // du refresh de 45 s pour afficher le programme dans le pop-up).
    const t = trending.find((x) => (x.slug || x.newsid) === (c.slug || c.newsid));
    if (c.epgId && t?.epg?.now && !epg[c.epgId]) setEpg((cur) => ({ ...cur, [c.epgId as string]: t.epg }));
  }, [trending, epg]);

  const handleWatchPartyCreated = (room: WatchRoom) => {
    setShowWatchPartyModal(false);
    setSelectedChannel(null);
    setActiveWatchRoom(room);
  };

  return (
    <div className="min-h-screen">
      <Navbar />

      <main className="page-x pb-24 pt-[calc(var(--nav-h)+24px)]">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-[var(--fs-title)] font-bold leading-tight">
              <Radio className="h-[0.8em] w-[0.8em] text-[var(--live-green)]" strokeWidth={1.9} />
              TV en direct
            </h1>
            <p className="mt-1 text-[var(--fs-meta)] text-muted-foreground">
              {filtered.length} chaîne{filtered.length > 1 ? 's' : ''}
              {country !== 'all' ? ' dans ce pays' : ''}
              {category !== 'all' ? ` · ${category}` : ''}
            </p>
            {maxAge !== null && (
              <p className="mt-1 text-[12px] text-white/45" data-testid="live-kids-note">
                Profil {maxAge} ans : chaînes {maxAge <= 12 ? 'Enfants' : 'Enfants et Animation'} uniquement.
              </p>
            )}
          </div>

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
        </header>

        {/* 1.1 — Hero Live dédié (chaînes chaudes en cours, rotation 9 s). */}
        {!isLoading && !hasError && (
          <LiveHero items={trending} kidsMode={kidsMode} onWatch={openChannel} />
        )}

        {/* 1.5 — Rangées Live (chargées après le hero, sans bloquer la grille). */}
        {!isLoading && nowPlaying.length > 0 && (
          <LiveRow title="En ce moment" testId="live-row-now">
            {nowPlaying.map((c) => (
              <div className="live-row-item" key={`now-${c.slug || c.newsid}`}>
                <LiveChannelCard
                  channel={c}
                  epg={c.epgId ? epg[c.epgId] : null}
                  fav={Boolean(favs[String(c.slug || c.newsid || c.name)])}
                  onClick={openChannel}
                  onToggleFav={handleToggleFav}
                />
              </div>
            ))}
          </LiveRow>
        )}

        {!isLoading && trending.length > 0 && (
          <LiveRow title="Chauds maintenant" testId="live-row-trending">
            {trending.map((t) => (
              <div className="live-row-item" key={`hot-${t.slug || t.newsid}`}>
                <LiveChannelCard
                  channel={t}
                  epg={t.epg}
                  fav={Boolean(favs[String(t.slug || t.newsid || t.name)])}
                  onClick={openChannel}
                  onToggleFav={handleToggleFav}
                />
              </div>
            ))}
          </LiveRow>
        )}

        {!isLoading && forYou.length > 0 && (
          <LiveRow title="Pour vous" testId="live-row-foryou">
            {forYou.map((c) => (
              <div className="live-row-item" key={`fy-${c.slug || c.newsid}`}>
                <LiveChannelCard
                  channel={c}
                  epg={c.epgId ? epg[c.epgId] : null}
                  fav={Boolean(favs[String(c.slug || c.newsid || c.name)])}
                  onClick={openChannel}
                  onToggleFav={handleToggleFav}
                />
              </div>
            ))}
          </LiveRow>
        )}

        {!isLoading && events.length > 0 && (
          <LiveRow title="Événements à venir" testId="live-row-events">
            {events.slice(0, 14).map((ev, i) => (
              <div className="live-row-item" key={`ev-${i}-${ev.start}`}>
                <button
                  type="button"
                  className="live-event"
                  onClick={() => openChannel(ev.channel)}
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
        )}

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
              >
                {pluginLoading ? 'Chargement des plugins…' : pluginLoaded ? 'Recharger' : 'Charger les chaînes'}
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
                {pluginChannels.map((c) => (
                  <ChannelCard key={c.newsid} channel={c} onClick={setSelectedChannel} />
                ))}
              </div>
            )}
            {pluginLoaded && !pluginLoading && !pluginError && pluginChannels.length === 0 && (
              <p className="text-[13px] text-white/50">Aucune chaîne plugin directe renvoyée.</p>
            )}
          </section>
        )}

        {isLoading ? (
          <div className="grid-channels">
            {Array.from({ length: 24 }).map((_, i) => (
              <ChannelCardSkeleton key={i} />
            ))}
          </div>
        ) : hasError ? (
          <div className="glass mx-auto max-w-md rounded-[22px] p-8 text-center">
            <p className="text-[var(--fs-body)] text-muted-foreground">
              Impossible de charger les chaînes pour le moment.
            </p>
            <button onClick={fetchChannels} className="glass-button mt-4 !justify-center">
              Réessayer
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-16 text-center text-[var(--fs-body)] text-muted-foreground">
            Aucune chaîne ne correspond à ce filtre.
          </p>
        ) : (
          <>
            <div className="grid-channels">
              {displayed.map((channel) => (
                <LiveChannelCard
                  key={channel.slug || channel.newsid || `${channel.name}-${channel.player_url}`}
                  channel={channel}
                  epg={channel.epgId ? epg[channel.epgId] : null}
                  fav={Boolean(favs[String(channel.slug || channel.newsid || channel.name)])}
                  onClick={openChannel}
                  onToggleFav={handleToggleFav}
                />
              ))}
            </div>
            <div ref={sentinelRef} className="h-12" />
          </>
        )}
      </main>

      {selectedChannel && !showWatchPartyModal && (
        <LivePlayer
          channel={selectedChannel}
          epg={selectedChannel.epgId ? epg[selectedChannel.epgId] : null}
          onClose={() => setSelectedChannel(null)}
          onWatchParty={() => setShowWatchPartyModal(true)}
        />
      )}

      {showWatchPartyModal && selectedChannel && (
        <CreateRoomModal
          isOpen={showWatchPartyModal}
          onClose={() => setShowWatchPartyModal(false)}
          onRoomCreated={handleWatchPartyCreated}
          mediaTitle={selectedChannel.name}
          mediaUrl={selectedChannel.player_url}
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
