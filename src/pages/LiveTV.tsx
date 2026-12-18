import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Radio, Search, ChevronDown, Globe, Tv } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import ChannelCard, { CountryFlag } from '@/components/ui/channel-card';
import { ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import LivePlayer from '@/components/live/LivePlayer';
import CreateRoomModal from '@/components/watch-party/CreateRoomModal';
import WatchPartyPlayer from '@/components/watch-party/WatchPartyPlayer';
import { type Channel, type LiveChannels } from '@/lib/api';
import { loadChannels, flattenChannels, countryOf } from '@/lib/channels';
import { kidMaxAge } from '@/lib/kids-filter';
import { WatchRoom } from '@/lib/watch-party';
import '@/styles/live.css';

const PAGE = 60;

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
  const [channels, setChannels] = useState<Channel[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [category, setCategory] = useState('all');
  const [country, setCountry] = useState('all');
  const [query, setQuery] = useState('');
  const [flagsOpen, setFlagsOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [showWatchPartyModal, setShowWatchPartyModal] = useState(false);
  const [activeWatchRoom, setActiveWatchRoom] = useState<WatchRoom | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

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
      const seen = new Set<string>();
      for (const s of j?.sources || []) {
        if (!s.url || seen.has(s.url)) continue;
        if (!/^https?:\/\//i.test(s.url)) continue;
        // Les plugins renvoient des flux M3U8/MP4 directs : on n'affiche que
        // du direct (le menu Sources de la fiche reste la voie pour les embeds).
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

  const apply = useCallback((data: LiveChannels) => {
    setChannels(flattenChannels(data));
  }, []);

  const fetchChannels = useCallback(async () => {
    setIsLoading(true);
    setHasError(false);
    // CI 50399087754 : un hoquet réseau (catalogue 2,7 Mo via le BFF) laissait
    // l'écran d'erreur en place sans fin — surtout pour un profil Enfant qui
    // ne comprend pas le « Réessayer ». Une 2e tentative automatique (3 s)
    // absorbe les échecs transitoires avant d'afficher l'erreur.
    const attempt = async () => {
      const { data } = await loadChannels(apply);
      apply(data);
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
  }, [apply]);

  useEffect(() => {
    fetchChannels();
  }, [fetchChannels]);

  // PHASE 1.4 (QA réelle 2026-12) : la TV live DOIT avoir une catégorie enfant.
  // Avant, tout profil restreint (12/14/16 ans) se heurtait à un blocage global
  // « Les chaînes en direct ne sont pas filtrables par âge ». Le catalogue live
  // porte pourtant une vraie catégorie « Enfants » (category_id = kids, 184
  // chaînes) et une catégorie Animation. Désormais :
  //   - profil ≤ 12 ans  → uniquement la catégorie Enfants ;
  //   - profil 13-16 ans → Enfants + Animation (équivalent « famille » du live) ;
  //   - profil adulte     → tout, sans filtre.
  const maxAge = kidMaxAge();
  const liveCategories = useMemo(() => {
    if (maxAge === null) return null; // profil adulte : aucune restriction
    return maxAge <= 12 ? new Set(['kids']) : new Set(['kids', 'anime']);
  }, [maxAge]);

  // MISSION P3 (QA 2026-12-18) : sur un profil restreint, les catégories et
  // les pays sont dérivés des chaînes AUTORISÉES (category_id kids/anime) —
  // avant, le sélecteur listait « Actualités, Cuisine & auto, Radio… » depuis
  // le catalogue complet : l'utilisateur avait l'impression que le filtre
  // enfant ne s'appliquait pas (« 949 chaînes françaises, toutes les
  // catégories »). Les compteurs aussi. Si la catégorie choisie n'existe plus
  // dans l'ensemble autorisé, retour à « Toutes ».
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
    // PHASE 1.4 (CI 50334993951) : sur un profil restreint, les pastilles des
    // catégories AUTORISÉES doivent être visibles DÈS L'AFFICHAGE de la page —
    // pendant le chargement du catalogue (3,4 Mo), le sélecteur ne montrait
    // que « Toutes », ce qui donnait l'impression d'un filtre absent. Les
    // noms d'affichage viennent du catalogue réel : Enfants (kids), Anime.
    const guaranteed = liveCategories
      ? (maxAge <= 12 ? ['Enfants'] : ['Enfants', 'Anime']).filter((n) => !derived.includes(n))
      : [];
    return ['all', ...guaranteed, ...derived];
  }, [kidChannels, liveCategories, maxAge]);

  // Pays présents, triés par nombre de chaînes (comme la .fbar du Player)
  const countries = useMemo(() => {
    const counts = new Map<string, number>();
    kidChannels.forEach((c) => {
      if (category !== 'all' && (c.category || 'Autres').trim() !== category) return;
      const code = countryOf(c);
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
    const term = query.trim().toLowerCase();
    return kidChannels.filter((c) => {
      if (category !== 'all' && (c.category || 'Autres').trim() !== category) return false;
      if (country !== 'all' && countryOf(c) !== country) return false;
      if (term && !(c.name || '').toLowerCase().includes(term)) return false;
      return true;
    });
  }, [kidChannels, category, country, query]);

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

  // PHASE 1.4 : plus de blocage global — le filtre par catégorie (ci-dessus)
  // remplace l'interdiction. Les profils restreints voient les chaînes Enfants
  // (et Animation pour les 13-16 ans), les adultes voient tout.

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
              placeholder="Rechercher une chaîne…"
              aria-label="Rechercher une chaîne"
              className="glass h-11 w-full rounded-full pl-11 pr-4 text-[var(--fs-body)] outline-none placeholder:text-white/35 focus:border-[rgba(210,174,109,.45)]"
            />
          </div>
        </header>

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
                <ChannelCard
                  key={channel.newsid || `${channel.name}-${channel.player_url}`}
                  channel={channel}
                  onClick={setSelectedChannel}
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
