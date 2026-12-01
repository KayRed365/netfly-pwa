import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Radio, Search, ChevronDown, Globe } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import ChannelCard, { CountryFlag } from '@/components/ui/channel-card';
import { ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import PlayerModal from '@/components/ui/player-modal';
import CreateRoomModal from '@/components/watch-party/CreateRoomModal';
import WatchPartyPlayer from '@/components/watch-party/WatchPartyPlayer';
import { type Channel, type LiveChannels } from '@/lib/api';
import { loadChannels, flattenChannels, countryOf } from '@/lib/channels';
import { WatchRoom } from '@/lib/watch-party';

const PAGE = 60;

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

  const apply = useCallback((data: LiveChannels) => {
    setChannels(flattenChannels(data));
  }, []);

  const fetchChannels = useCallback(async () => {
    setIsLoading(true);
    setHasError(false);
    try {
      const { data } = await loadChannels(apply);
      apply(data);
    } catch {
      setHasError(true);
    } finally {
      setIsLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    fetchChannels();
  }, [fetchChannels]);

  // Categories presentes dans le catalogue
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    channels.forEach((c) => {
      const key = (c.category || 'Autres').trim();
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return ['all', ...Array.from(counts.keys()).sort((a, b) => a.localeCompare(b, 'fr'))];
  }, [channels]);

  // Pays presents, tries par nombre de chaines (comme la .fbar du Player)
  const countries = useMemo(() => {
    const counts = new Map<string, number>();
    channels.forEach((c) => {
      if (category !== 'all' && (c.category || 'Autres').trim() !== category) return;
      const code = countryOf(c);
      if (!code) return;
      counts.set(code, (counts.get(code) || 0) + 1);
    });
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [channels, category]);

  // Filtre combine : categorie + pays + recherche
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return channels.filter((c) => {
      if (category !== 'all' && (c.category || 'Autres').trim() !== category) return false;
      if (country !== 'all' && countryOf(c) !== country) return false;
      if (term && !(c.name || '').toLowerCase().includes(term)) return false;
      return true;
    });
  }, [channels, category, country, query]);

  useEffect(() => {
    setVisibleCount(PAGE);
  }, [category, country, query]);

  // Rendu progressif : on ne monte que ce qui est visible + une marge.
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

  const handleWatchPartyCreated = (room: WatchRoom) => {
    setShowWatchPartyModal(false);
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
              {filtered.length} chaine{filtered.length > 1 ? 's' : ''}
              {country !== 'all' ? ' dans ce pays' : ''}
              {category !== 'all' ? ` · ${category}` : ''}
            </p>
          </div>

          <div className="relative w-full max-w-xs">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40"
              strokeWidth={1.75}
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher une chaine..."
              aria-label="Rechercher une chaine"
              className="glass h-11 w-full rounded-full pl-11 pr-4 text-[var(--fs-body)] outline-none placeholder:text-white/35 focus:border-[rgba(210,174,109,.45)]"
            />
          </div>
        </header>

        {/* Barre de drapeaux : systeme .fbar / .fb / .fb.on du Netfly Player */}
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
                  {flagsOpen ? 'Reduire' : `Tout afficher (${countries.length})`}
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
                  title={`${code} · ${count} chaines`}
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

        {/* Categories */}
        <div
          className="mb-6 flex gap-2 overflow-x-auto pb-1"
          style={{ scrollbarWidth: 'none' }}
        >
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

        {isLoading ? (
          <div className="grid-channels">
            {Array.from({ length: 18 }).map((_, i) => (
              <ChannelCardSkeleton key={i} />
            ))}
          </div>
        ) : hasError ? (
          <div className="glass mx-auto max-w-md rounded-[22px] p-8 text-center">
            <p className="text-[var(--fs-body)] text-muted-foreground">
              Impossible de charger les chaines pour le moment.
            </p>
            <button onClick={fetchChannels} className="glass-button mt-4 !justify-center">
              Reessayer
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-16 text-center text-[var(--fs-body)] text-muted-foreground">
            Aucune chaine ne correspond a ce filtre.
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

      {selectedChannel && (
        <PlayerModal
          isOpen={!!selectedChannel}
          onClose={() => setSelectedChannel(null)}
          title={selectedChannel.name}
          streamingOptions={[
            {
              url: selectedChannel.player_url,
              player: 'Direct',
              version: selectedChannel.quality || selectedChannel.category || 'Live',
            },
          ]}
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
