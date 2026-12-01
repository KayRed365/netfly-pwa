import { useState, useEffect, useMemo, useCallback } from 'react';
import { Radio, RefreshCw } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import ChannelCard from '@/components/ui/channel-card';
import CountryFlagBar from '@/components/ui/country-flag-bar';
import { ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import PlayerModal from '@/components/ui/player-modal';
import CreateRoomModal from '@/components/watch-party/CreateRoomModal';
import WatchPartyPlayer from '@/components/watch-party/WatchPartyPlayer';
import type { Channel, LiveChannels } from '@/lib/api';
import {
  flattenChannels,
  liveCacheAgeMinutes,
  loadLiveChannels,
  peekLiveChannels,
} from '@/lib/live-cache';
import { WatchRoom } from '@/lib/watch-party';

const PAGE = 90;

export default function LiveTV() {
  const [liveData, setLiveData] = useState<LiveChannels | null>(() => peekLiveChannels());
  const [isLoading, setIsLoading] = useState(() => !peekLiveChannels());
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedCountry, setSelectedCountry] = useState<string>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [showWatchPartyModal, setShowWatchPartyModal] = useState(false);
  const [activeWatchRoom, setActiveWatchRoom] = useState<WatchRoom | null>(null);

  const fetchChannels = useCallback(async (force = false) => {
    if (force) setIsRefreshing(true);
    setHasError(false);
    try {
      const data = await loadLiveChannels(force);
      setLiveData(data);
    } catch {
      setHasError(true);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchChannels(false);
  }, [fetchChannels]);

  const allChannels = useMemo(() => flattenChannels(liveData), [liveData]);

  const categories = useMemo(() => {
    const map = new Map<string, number>();
    for (const ch of allChannels) {
      const label = ch.category || 'Autres';
      map.set(label, (map.get(label) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [allChannels]);

  // Les drapeaux proposes dependent de la categorie courante : pas de pays
  // fantome qui ne contient aucune chaine dans la selection active.
  const channelsForFlags = useMemo(
    () =>
      selectedCategory === 'all'
        ? allChannels
        : allChannels.filter((c) => (c.category || 'Autres') === selectedCategory),
    [allChannels, selectedCategory]
  );

  const filtered = useMemo(
    () =>
      channelsForFlags.filter(
        (c) =>
          selectedCountry === 'all' ||
          (c.country_code || '').toUpperCase() === selectedCountry
      ),
    [channelsForFlags, selectedCountry]
  );

  useEffect(() => {
    setVisibleCount(PAGE);
  }, [selectedCategory, selectedCountry]);

  const displayed = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const cacheAge = liveCacheAgeMinutes();

  if (activeWatchRoom && selectedChannel) {
    return (
      <WatchPartyPlayer
        room={activeWatchRoom}
        streamUrl={activeWatchRoom.media_url}
        onClose={() => {
          setActiveWatchRoom(null);
          setSelectedChannel(null);
        }}
        streamingOptions={[
          { url: selectedChannel.player_url || selectedChannel.url, player: 'Live', version: 'HD' },
        ]}
      />
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <main className="pad-safe-top pb-16">
        <div className="page-x pt-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="flex items-center gap-2.5 font-bold" style={{ fontSize: 'var(--fs-display)' }}>
                <span className="live-dot" />
                TV en direct
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {isLoading
                  ? 'Chargement des chaînes…'
                  : `${filtered.length} chaîne${filtered.length > 1 ? 's' : ''}${
                      cacheAge !== null ? ` · liste à jour (${cacheAge} min)` : ''
                    }`}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void fetchChannels(true)}
              disabled={isRefreshing}
              className="glass-button text-sm disabled:opacity-50"
              title="Recharger la liste des chaînes"
            >
              <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
              Actualiser
            </button>
          </div>

          {/* Tri par pays (drapeaux), comme sur le Netfly Player */}
          {!isLoading && allChannels.length > 0 && (
            <div className="mb-3">
              <CountryFlagBar
                channels={channelsForFlags}
                value={selectedCountry}
                onChange={setSelectedCountry}
              />
            </div>
          )}

          {/* Catégories */}
          {!isLoading && categories.length > 0 && (
            <div className="mb-6 flex gap-2 overflow-x-auto scrollbar-hide pb-1">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`filter-button shrink-0 ${selectedCategory === 'all' ? 'active' : ''}`}
              >
                Toutes
                <span className="ml-1 opacity-60">{allChannels.length}</span>
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.label}
                  type="button"
                  onClick={() => setSelectedCategory(cat.label)}
                  className={`filter-button shrink-0 ${selectedCategory === cat.label ? 'active' : ''}`}
                >
                  {cat.label}
                  <span className="ml-1 opacity-60">{cat.count}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="grid-fluid">
            {Array.from({ length: 18 }).map((_, i) => (
              <ChannelCardSkeleton key={i} />
            ))}
          </div>
        ) : hasError ? (
          <div className="page-x py-20 text-center">
            <Radio className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
            <p className="text-muted-foreground">Impossible de charger les chaînes.</p>
            <button type="button" onClick={() => void fetchChannels(true)} className="glass-button mt-4">
              Réessayer
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="page-x py-20 text-center">
            <Radio className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
            <p className="text-muted-foreground">Aucune chaîne pour ce filtre.</p>
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('all');
                setSelectedCountry('all');
              }}
              className="glass-button mt-4"
            >
              Réinitialiser les filtres
            </button>
          </div>
        ) : (
          <>
            <div className="grid-fluid">
              {displayed.map((channel) => (
                <ChannelCard
                  key={channel.newsid || channel.url}
                  channel={channel}
                  onClick={setSelectedChannel}
                />
              ))}
            </div>

            {visibleCount < filtered.length && (
              <div className="page-x mt-8 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((n) => n + PAGE)}
                  className="glass-button"
                >
                  Afficher plus ({filtered.length - visibleCount} restantes)
                </button>
              </div>
            )}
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
              url: selectedChannel.player_url || selectedChannel.url,
              player: selectedChannel.name,
              version: (selectedChannel.quality || 'HD').toUpperCase(),
            },
          ]}
          onWatchParty={() => setShowWatchPartyModal(true)}
        />
      )}

      {selectedChannel && (
        <CreateRoomModal
          isOpen={showWatchPartyModal}
          onClose={() => setShowWatchPartyModal(false)}
          onRoomCreated={(room) => {
            setShowWatchPartyModal(false);
            setActiveWatchRoom(room);
          }}
          mediaTitle={selectedChannel.name}
          mediaUrl={selectedChannel.player_url || selectedChannel.url}
          mediaType="live"
          coverUrl={selectedChannel.logo}
        />
      )}
    </div>
  );
}
