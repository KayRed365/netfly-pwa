import { useState, useEffect } from 'react';
import { X, Loader2, Play, ChevronDown } from 'lucide-react';
import { getSeriesDetails, type SeriesDetails, type SeriesEpisode } from '@/lib/api';

interface EpisodeSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  seriesTitle: string;
  isHost?: boolean;
  onSelectEpisode: (episode: {
    title: string;
    mediaUrl: string;
    coverUrl: string;
    streamingOptions: Array<{ url: string; player: string; version: string }>;
  }) => void;
}

export default function EpisodeSelectorModal({
  isOpen,
  onClose,
  seriesTitle,
  isHost = false,
  onSelectEpisode,
}: EpisodeSelectorModalProps) {
  const [seriesData, setSeriesData] = useState<SeriesDetails | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedSeason, setSelectedSeason] = useState(0);
  const [showSeasonDropdown, setShowSeasonDropdown] = useState(false);

  useEffect(() => {
    if (!isOpen || !seriesTitle) return;

    async function loadSeries() {
      setIsLoading(true);
      try {
        // Clean the title to get the base series name
        const cleanName = seriesTitle
          .replace(/\s*-\s*S\d+E\d+/i, '')
          .replace(/\s*-\s*Saison\s*\d+/i, '')
          .trim();
        
        const data = await getSeriesDetails(cleanName);
        setSeriesData(data);
        setSelectedSeason(0);
      } catch (error) {
        console.error('Error loading series:', error);
      } finally {
        setIsLoading(false);
      }
    }

    loadSeries();
  }, [isOpen, seriesTitle]);

  const handleSelectEpisode = (episode: SeriesEpisode) => {
    if (!seriesData) return;

    const season = seriesData.seasons[selectedSeason];
    const streaming = [
      ...(episode.streaming_vf || []).map((s) => ({ ...s, version: 'VF' })),
      ...(episode.streaming_vostfr || []).map((s) => ({ ...s, version: 'VOSTFR' })),
    ].filter((s) => !s.player.toLowerCase().includes('premium'));

    if (!streaming.length) return;

    onSelectEpisode({
      title: `${seriesData.series_name} - S${season.season_number}E${episode.episode_number}`,
      mediaUrl: streaming[0].url,
      coverUrl: season.cover,
      streamingOptions: streaming,
    });
    onClose();
  };

  if (!isOpen) return null;

  const currentSeason = seriesData?.seasons[selectedSeason];

  return (
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-2xl max-h-[80vh] mx-4 rounded-2xl overflow-hidden"
        style={{
          background: 'linear-gradient(180deg, rgba(28,28,30,0.98) 0%, rgba(18,18,20,0.98) 100%)',
          backdropFilter: 'blur(25px)',
          border: '1px solid rgba(255,255,255,0.1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold">Épisodes</h2>
            {seriesData && seriesData.seasons.length > 1 && (
              <div className="relative">
                <button
                  onClick={() => setShowSeasonDropdown(!showSeasonDropdown)}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-sm font-medium transition-colors"
                >
                  Saison {currentSeason?.season_number || 1}
                  <ChevronDown className={`h-4 w-4 transition-transform ${showSeasonDropdown ? 'rotate-180' : ''}`} />
                </button>

                {showSeasonDropdown && (
                  <div
                    className="absolute left-0 top-full mt-1 w-40 rounded-xl overflow-hidden z-50 max-h-52 overflow-y-auto"
                    style={{
                      background: 'rgba(28,28,30,0.95)',
                      backdropFilter: 'blur(20px)',
                      border: '1px solid rgba(255,255,255,0.1)',
                      boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
                    }}
                  >
                    {seriesData.seasons.map((season, index) => (
                      <button
                        key={season.season_number}
                        onClick={() => {
                          setSelectedSeason(index);
                          setShowSeasonDropdown(false);
                        }}
                        className={`w-full px-3 py-2.5 text-left text-sm transition-all ${
                          selectedSeason === index
                            ? 'bg-primary/20 text-primary'
                            : 'text-white/70 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        Saison {season.season_number}
                        <span className="ml-2 text-xs text-white/40">
                          ({season.episode_count} épisodes)
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <button onClick={onClose} className="glass-button !p-2">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Info message for viewers */}
        {!isHost && (
          <div className="px-4 py-2 bg-blue-500/10 border-b border-blue-500/20 text-xs text-blue-400">
            Consultez les épisodes. Seul le host peut changer l'épisode actuel.
          </div>
        )}

        {/* Content */}
        <div className="p-4 overflow-y-auto max-h-[60vh]">
          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : !seriesData || !currentSeason ? (
            <div className="text-center py-12 text-muted-foreground">
              Impossible de charger les épisodes
            </div>
          ) : (
            <div className="space-y-2">
              {currentSeason.episodes.map((episode) => {
                const hasStreaming =
                  (episode.streaming_vf?.length || 0) > 0 || (episode.streaming_vostfr?.length || 0) > 0;

                return (
                  <button
                    key={episode.episode_number}
                    onClick={() => hasStreaming && handleSelectEpisode(episode)}
                    disabled={!hasStreaming}
                    className={`w-full flex items-center gap-4 p-3 rounded-xl transition-all ${
                      hasStreaming
                        ? 'bg-white/5 hover:bg-white/10 cursor-pointer'
                        : 'bg-white/5 opacity-50 cursor-not-allowed'
                    }`}
                  >
                    {/* Episode thumbnail */}
                    <div className="relative w-24 aspect-video rounded-lg overflow-hidden bg-white/10 shrink-0">
                      {episode.poster ? (
                        <img
                          src={episode.poster}
                          alt={episode.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                          <Play className="h-6 w-6" />
                        </div>
                      )}
                      {hasStreaming && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 hover:opacity-100 transition-opacity">
                          <Play className="h-6 w-6 text-white" />
                        </div>
                      )}
                    </div>

                    {/* Episode info */}
                    <div className="flex-1 text-left min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-primary">
                          E{episode.episode_number}
                        </span>
                        <span className="text-sm font-medium truncate">{episode.title}</span>
                      </div>
                      {episode.synopsis && (
                        <p className="text-xs text-muted-foreground line-clamp-2 mt-1">
                          {episode.synopsis}
                        </p>
                      )}
                      <div className="flex items-center gap-2 mt-1">
                        {(episode.streaming_vf?.length || 0) > 0 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-500/20 text-green-400">
                            VF
                          </span>
                        )}
                        {(episode.streaming_vostfr?.length || 0) > 0 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-400">
                            VOSTFR
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
