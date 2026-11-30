import { useState, useEffect, useMemo, useCallback } from 'react';
import { Radio } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import ChannelCard, { CountryFlag } from '@/components/ui/channel-card';
import { ChannelCardSkeleton } from '@/components/ui/custom-skeleton';
import PlayerModal from '@/components/ui/player-modal';
import CreateRoomModal from '@/components/watch-party/CreateRoomModal';
import WatchPartyPlayer from '@/components/watch-party/WatchPartyPlayer';
import { getLiveChannels, type Channel, type LiveChannels } from '@/lib/api';
import { WatchRoom } from '@/lib/watch-party';

export default function LiveTV() {
  const [liveData, setLiveData] = useState<LiveChannels | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedCountry, setSelectedCountry] = useState<string>('all');
  const [visibleCount, setVisibleCount] = useState(60);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [showWatchPartyModal, setShowWatchPartyModal] = useState(false);
  const [activeWatchRoom, setActiveWatchRoom] = useState<WatchRoom | null>(null);

  const fetchChannels = useCallback(async () => {
    setIsLoading(true);
    setHasError(false);
    try {
      const data = await getLiveChannels();
      setLiveData(data);
    } catch (error) {
      console.error('Error fetching channels:', error);
      setHasError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchChannels();
  }, [fetchChannels]);

  const categories = useMemo(() => {
    if (!liveData) return [];
    return [
      { id: 'all', label: 'Toutes', count: liveData.total },
      ...Object.entries(liveData.categories).map(([name, channels]) => ({
        id: name,
        label: name,
        count: channels.length,
      })),
    ];
  }, [liveData]);

  const filteredChannels = useMemo(() => {
    if (!liveData) return [];
    if (selectedCategory === 'all') return liveData.all_channels;
    return liveData.categories[selectedCategory] || [];
  }, [liveData, selectedCategory]);

  // Avec ~3000 chaines, tout monter d'un coup (3000 <img> + noeuds DOM) fait
  // exploser la RAM de l'onglet : on n'affiche qu'un lot a la fois.
  const displayedChannels = useMemo(
    () => filteredChannels.slice(0, visibleCount),
    [filteredChannels, visibleCount]
  );

  useEffect(() => {
    setVisibleCount(60);
  }, [selectedCategory]);

  const handleChannelClick = (channel: Channel) => {
    setSelectedChannel(channel);
  };

  // If watch party is active, show the player directly
  if (activeWatchRoom && selectedChannel) {
    return (
      <WatchPartyPlayer
        room={activeWatchRoom}
        streamUrl={activeWatchRoom.media_url}
        onClose={() => {
          setActiveWatchRoom(null);
          setSelectedChannel(null);
          setShowWatchPartyModal(false);
        }}
        streamingOptions={[
          {
            url: selectedChannel.player_url,
            player: 'Live',
            version: selectedChannel.category,
          },
        ]}
      />
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="container mx-auto px-4 pt-24 pb-16 md:px-8">
        {/* Header */}
        <div className="mb-8 flex items-center gap-4">
          <div className="live-badge">
            <span className="live-dot" />
            <span>EN DIRECT</span>
          </div>
          <h1 className="text-3xl font-bold md:text-4xl">Cha&icirc;nes TV</h1>
        </div>

        {isLoading && (
          <p className="mb-6 text-sm text-muted-foreground">
            Chargement des cha&icirc;nes&hellip; (le serveur peut mettre jusqu'&agrave; une minute &agrave; se r&eacute;veiller)
          </p>
        )}

        {/* Category Filters */}
        <div className="mb-8 flex flex-wrap gap-2">
          {isLoading
            ? Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton h-10 w-24 rounded-xl" />
            ))
            : categories.map((category) => (
              <button
                key={category.id}
                onClick={() => setSelectedCategory(category.id)}
                className={`filter-button ${selectedCategory === category.id ? 'active' : ''}`}
              >
                {category.label}
                <span className="ml-2 rounded-full bg-glass-hover px-2 py-0.5 text-xs">
                  {category.count}
                </span>
              </button>
            ))}
        </div>

        {/* Channels Grid */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {isLoading
            ? Array.from({ length: 18 }).map((_, i) => <ChannelCardSkeleton key={i} />)
            : displayedChannels.map((channel, index) => (
              <div
                key={channel.newsid}
                className="animate-fade-in-up"
                style={{ animationDelay: `${(index % 12) * 0.05}s` }}
              >
                <ChannelCard channel={channel} onClick={handleChannelClick} />
              </div>
            ))}
        </div>

        {/* Charger plus (pagination cote client, evite de tout monter d'un coup) */}
        {!isLoading && !hasError && visibleCount < filteredChannels.length && (
          <div className="mt-6 flex justify-center">
            <button
              onClick={() => setVisibleCount((c) => c + 60)}
              className="glass-button"
            >
              Afficher plus ({filteredChannels.length - visibleCount} restantes)
            </button>
          </div>
        )}

        {/* Error */}
        {!isLoading && hasError && (
          <div className="py-20 text-center">
            <Radio className="mx-auto mb-4 h-16 w-16 text-muted-foreground" />
            <p className="text-lg text-muted-foreground">
              Impossible de charger les cha&icirc;nes pour le moment
            </p>
            <button onClick={fetchChannels} className="glass-button mt-4 inline-flex">
              R&eacute;essayer
            </button>
          </div>
        )}

        {/* No Results */}
        {!isLoading && !hasError && displayedChannels.length === 0 && (
          <div className="py-20 text-center">
            <Radio className="mx-auto mb-4 h-16 w-16 text-muted-foreground" />
            <p className="text-lg text-muted-foreground">Aucune cha&icirc;ne dans cette cat&eacute;gorie</p>
          </div>
        )}
      </div>

      {/* Player Modal */}
      {selectedChannel && (
        <PlayerModal
          isOpen={!!selectedChannel}
          onClose={() => setSelectedChannel(null)}
          title={selectedChannel.name}
          streamingOptions={[
            {
              url: selectedChannel.player_url,
              player: 'Live',
              version: selectedChannel.category,
            },
          ]}
          onWatchParty={() => setShowWatchPartyModal(true)}
        />
      )}

      {/* Watch Party Modal for Live */}
      {selectedChannel && (
        <CreateRoomModal
          isOpen={showWatchPartyModal}
          onClose={() => setShowWatchPartyModal(false)}
          onRoomCreated={(room) => {
            setShowWatchPartyModal(false);
            setActiveWatchRoom(room);
          }}
          mediaTitle={selectedChannel.name}
          mediaUrl={selectedChannel.player_url}
          mediaType="live"
          coverUrl={selectedChannel.logo}
        />
      )}
    </div>
  );
}
