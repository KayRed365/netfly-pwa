import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  X,
  Maximize,
  Minimize,
  ChevronDown,
  Youtube,
  Play,
  Shield,
  ShieldOff,
  Users,
} from 'lucide-react';
import Hls from 'hls.js';
import { updateWatchProgress } from '@/lib/api';

// Flux live (ParaTV/Samsung TV Plus) = liens .m3u8 directs, pas des pages a
// iframer : on les joue avec un vrai <video> + hls.js (comme le watch party),
// sinon le navigateur essaie de charger le flux comme une page et affiche
// une icone de fichier casse.
function isHlsUrl(url?: string): boolean {
  return !!url && /\.m3u8(\?|$)/i.test(url);
}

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

  // Optional progress tracking (best-effort for iframe-based players)
  trackingKey?: string; // stable id (movie url / series id)
  initialTimeSeconds?: number; // last known playback seconds
  durationSeconds?: number; // used to compute %

  // Optional Watch Party entry point (used for Live TV)
  onWatchParty?: () => void;
}

function getYouTubeEmbedUrl(url: string): string | null {
  if (!url) return null;

  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) {
      return `https://www.youtube.com/embed/${match[1]}?autoplay=1&rel=0&modestbranding=1`;
    }
  }

  return null;
}

function normalizeStreamUrl(url?: string): string {
  const trimmed = (url ?? '').trim();
  if (!trimmed) return '';

  // Add https:// if missing
  let normalized = trimmed;
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  try {
    const u = new URL(normalized);
    // only allow http(s)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return normalized;
  } catch {
    return '';
  }
}

// Filtre les lecteurs Premium pour films/séries + enlève les URLs invalides
export function filterPremiumPlayers(options: StreamOption[]): StreamOption[] {
  return options.filter((opt) => {
    const isPremium = opt.player.toLowerCase().includes('premium');
    const isValidUrl = !!normalizeStreamUrl(opt.url);
    return !isPremium && isValidUrl;
  });
}

export default function PlayerModal({
  isOpen,
  onClose,
  title,
  streamingOptions,
  initialPlayer = 0,
  trailerUrl,
  trackingKey,
  initialTimeSeconds,
  durationSeconds,
  onWatchParty,
}: PlayerModalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hideControlsTimeoutRef = useRef<number | null>(null);

  const [selectedPlayer, setSelectedPlayer] = useState(initialPlayer);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [showTrailer, setShowTrailer] = useState(false);
  const [isProtectionActive, setIsProtectionActive] = useState(true);
  const [controlsVisible, setControlsVisible] = useState(true);

  const [trackedTime, setTrackedTime] = useState<number>(() => Number(initialTimeSeconds) || 0);

  const currentStream = streamingOptions[selectedPlayer];
  const youtubeEmbedUrl = trailerUrl ? getYouTubeEmbedUrl(trailerUrl) : null;
  const hasStreamingOptions = streamingOptions.length > 0;
  const hasTrailer = !!youtubeEmbedUrl;

  const currentStreamUrl = useMemo(
    () => normalizeStreamUrl(currentStream?.url),
    [currentStream?.url]
  );
  const isLiveHls = !showTrailer && isHlsUrl(currentStreamUrl);

  // Flux live HLS : <video> + hls.js (pas d'iframe, pas de calque "protection anti-pub")
  useEffect(() => {
    if (!isLiveHls) return;
    const video = videoRef.current;
    if (!video || !currentStreamUrl) return;

    let hls: Hls | null = null;

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = currentStreamUrl;
    } else if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: true });
      hls.loadSource(currentStreamUrl);
      hls.attachMedia(video);
    }

    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // autoplay bloqué par le navigateur : l'utilisateur lancera via les controles natifs
      });
    }

    return () => {
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [isLiveHls, currentStreamUrl]);

  // Auto-hide controls in fullscreen
  const resetHideControlsTimer = useCallback(
    (mode: 'mouse' | 'touch' = 'mouse') => {
      if (hideControlsTimeoutRef.current) {
        clearTimeout(hideControlsTimeoutRef.current);
      }
      setControlsVisible(true);

      if (isFullscreen && !isDropdownOpen) {
        const delay = mode === 'touch' ? 5000 : 3500;
        hideControlsTimeoutRef.current = window.setTimeout(() => {
          setControlsVisible(false);
        }, delay);
      }
    },
    [isFullscreen, isDropdownOpen]
  );

  // Important: iframe doesn't bubble input events. Provide a click-catcher overlay to bring controls back.
  const handleTapCatcher = useCallback(
    (e: React.SyntheticEvent) => {
      e.stopPropagation();
      resetHideControlsTimer('touch');
    },
    [resetHideControlsTimer]
  );

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      if (trailerUrl && streamingOptions.length === 0) {
        setShowTrailer(true);
      }
      setIsProtectionActive(true);
      setControlsVisible(true);
      setTrackedTime(Number(initialTimeSeconds) || 0);
    } else {
      document.body.style.overflow = '';
      setShowTrailer(false);
      setIsDropdownOpen(false);
      setIsFullscreen(false);
      setIsProtectionActive(true);
      setControlsVisible(true);
      if (hideControlsTimeoutRef.current) {
        clearTimeout(hideControlsTimeoutRef.current);
      }
    }
    return () => {
      document.body.style.overflow = '';
      if (hideControlsTimeoutRef.current) {
        clearTimeout(hideControlsTimeoutRef.current);
      }
    };
  }, [isOpen, trailerUrl, streamingOptions.length, initialTimeSeconds]);

  // Start timer when entering fullscreen
  useEffect(() => {
    if (isFullscreen) {
      resetHideControlsTimer('touch');
    } else {
      setControlsVisible(true);
      if (hideControlsTimeoutRef.current) {
        clearTimeout(hideControlsTimeoutRef.current);
      }
    }
  }, [isFullscreen, resetHideControlsTimer]);

  useEffect(() => {
    const onFsChange = () => {
      const active = !!document.fullscreenElement;
      setIsFullscreen(active);
      if (!active) {
        try {
          (screen.orientation as unknown as { unlock?: () => void })?.unlock?.();
        } catch {
          // ignore
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const enterFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) {
      setIsFullscreen(true);
      return;
    }

    try {
      await el.requestFullscreen();
      try {
        await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> })?.lock?.(
          'landscape'
        );
      } catch {
        // ignore
      }
    } catch {
      setIsFullscreen(true);
    }
  }, []);

  const exitFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
    setIsFullscreen(false);
    try {
      (screen.orientation as unknown as { unlock?: () => void })?.unlock?.();
    } catch {
      // ignore
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement || isFullscreen) {
      void exitFullscreen();
    } else {
      void enterFullscreen();
    }
  }, [enterFullscreen, exitFullscreen, isFullscreen]);

  const toggleProtection = useCallback(() => {
    setIsProtectionActive((prev) => !prev);
  }, []);

  // ESC closes modal
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  // Best-effort progress tracking (increments time while protection is OFF)
  useEffect(() => {
    if (!isOpen) return;
    if (!trackingKey) return;
    if (!durationSeconds || durationSeconds <= 0) return;
    if (showTrailer) return;
    if (isProtectionActive) return;

    const interval = window.setInterval(() => {
      setTrackedTime((prev) => {
        const next = prev + 1;
        updateWatchProgress(trackingKey, next, durationSeconds);
        return next;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [durationSeconds, isOpen, isProtectionActive, showTrailer, trackingKey]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.95)' }}
      onClick={onClose}
    >
      <div
        ref={containerRef}
        className={
          isFullscreen
            ? 'absolute inset-0 flex flex-col bg-black'
            : 'relative w-full max-w-5xl mx-2 md:mx-4 flex flex-col rounded-2xl overflow-hidden'
        }
        style={
          isFullscreen
            ? ({
              width: '100dvw',
              height: '100dvh',
              cursor: controlsVisible ? 'default' : 'none',
            } as React.CSSProperties)
            : {
              background:
                'linear-gradient(180deg, rgba(28,28,30,0.9) 0%, rgba(18,18,20,0.95) 100%)',
              backdropFilter: 'blur(25px) saturate(180%)',
              border: '1px solid rgba(255,255,255,0.1)',
              maxHeight: '90vh',
            }
        }
        onClick={(e) => e.stopPropagation()}
        onMouseMove={isFullscreen ? () => resetHideControlsTimer('mouse') : undefined}
        onTouchStart={isFullscreen ? () => resetHideControlsTimer('touch') : undefined}
      >
        {/* Header - auto-hide in fullscreen */}
        <div
          className={`flex items-center justify-between px-3 py-2 md:px-4 md:py-3 transition-all duration-300 ${isFullscreen
              ? `absolute top-0 left-0 right-0 z-30 bg-gradient-to-b from-black/90 to-transparent ${controlsVisible
                ? 'opacity-100 translate-y-0'
                : 'opacity-0 -translate-y-full pointer-events-none'
              }`
              : 'border-b border-white/10'
            }`}
          style={
            isFullscreen
              ? ({ paddingTop: 'env(safe-area-inset-top)' } as React.CSSProperties)
              : undefined
          }
        >
          <h2 className="text-sm md:text-base font-semibold line-clamp-1 max-w-[45%] text-white/90">
            {title}
          </h2>
          <div className="flex items-center gap-1.5 md:gap-2">
            {/* Watch Party (used by Live TV) */}
            {onWatchParty && (
              <button
                onClick={onWatchParty}
                className="flex items-center gap-1.5 px-2 py-1.5 md:px-3 md:py-2 rounded-lg text-[11px] md:text-xs font-medium bg-primary/20 text-primary border border-primary/30 hover:bg-primary/30 transition-all"
                title="Créer une Watch Party"
              >
                <Users className="h-3 w-3 md:h-4 md:w-4" />
                <span className="hidden sm:inline">Watch Party</span>
              </button>
            )}

            {/* Toggle Trailer / Player */}
            {hasTrailer && hasStreamingOptions && (
              <button
                onClick={() => setShowTrailer(!showTrailer)}
                className={`flex items-center gap-1.5 px-2 py-1.5 md:px-3 md:py-2 rounded-lg text-[11px] md:text-xs font-medium transition-all ${showTrailer
                    ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                    : 'bg-white/5 text-white/70 border border-white/10 hover:bg-white/10'
                  }`}
              >
                <Youtube className="h-3 w-3 md:h-4 md:w-4" />
                <span className="hidden sm:inline">{showTrailer ? 'Lecteur' : 'Trailer'}</span>
              </button>
            )}

            {/* Player Selector */}
            {!showTrailer && hasStreamingOptions && (
              <div className="relative">
                <button
                  onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                  className="flex items-center gap-1.5 px-2 py-1.5 md:px-3 md:py-2 rounded-lg text-[11px] md:text-xs font-medium bg-white/5 border border-white/10 hover:bg-white/10 transition-all"
                >
                  <span className="max-w-[50px] md:max-w-[80px] truncate text-white/80">
                    {currentStream?.player || 'Sélectionner'}
                  </span>
                  <span className="hidden sm:inline text-white/50">
                    - {currentStream?.version || 'VF'}
                  </span>
                  <ChevronDown className="h-3 w-3 md:h-4 md:w-4 text-white/50" />
                </button>

                {isDropdownOpen && (
                  <div
                    className="absolute right-0 top-full mt-1 w-44 md:w-56 rounded-xl overflow-hidden z-50 animate-scale-in max-h-52 overflow-y-auto"
                    style={{
                      background: 'rgba(28,28,30,0.95)',
                      backdropFilter: 'blur(20px)',
                      border: '1px solid rgba(255,255,255,0.1)',
                      boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
                    }}
                  >
                    {streamingOptions.map((stream, index) => (
                      <button
                        key={index}
                        onClick={() => {
                          setSelectedPlayer(index);
                          setIsDropdownOpen(false);
                          setIsProtectionActive(true);
                          resetHideControlsTimer('touch');
                        }}
                        className={`w-full px-3 py-2.5 text-left text-[11px] md:text-xs transition-all ${selectedPlayer === index
                            ? 'bg-primary/20 text-primary'
                            : 'text-white/70 hover:bg-white/10 hover:text-white'
                          }`}
                      >
                        <span className="font-medium">{stream.player}</span>
                        <span className="ml-1.5 text-white/40">({stream.version})</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Protection Toggle (sans objet pour un flux live HLS direct) */}
            {!showTrailer && hasStreamingOptions && !isLiveHls && (
              <button
                onClick={() => {
                  toggleProtection();
                  resetHideControlsTimer('touch');
                }}
                className={`p-1.5 md:p-2 rounded-lg transition-all ${isProtectionActive
                    ? 'bg-primary/20 text-primary border border-primary/30'
                    : 'bg-green-500/20 text-green-400 border border-green-500/30'
                  }`}
                title={isProtectionActive ? 'Protection anti-pub active' : 'Protection désactivée'}
              >
                {isProtectionActive ? (
                  <Shield className="h-3.5 w-3.5 md:h-4 md:w-4" />
                ) : (
                  <ShieldOff className="h-3.5 w-3.5 md:h-4 md:w-4" />
                )}
              </button>
            )}

            <button
              onClick={toggleFullscreen}
              className="p-1.5 md:p-2 rounded-lg bg-white/5 border border-white/10 hover:bg-white/10 transition-all"
            >
              {isFullscreen ? (
                <Minimize className="h-3.5 w-3.5 md:h-4 md:w-4 text-white/70" />
              ) : (
                <Maximize className="h-3.5 w-3.5 md:h-4 md:w-4 text-white/70" />
              )}
            </button>

            <button
              onClick={onClose}
              className="p-1.5 md:p-2 rounded-lg bg-white/5 border border-white/10 hover:bg-red-500/20 hover:border-red-500/30 hover:text-red-400 transition-all"
            >
              <X className="h-3.5 w-3.5 md:h-4 md:w-4 text-white/70" />
            </button>
          </div>
        </div>

        {/* Player */}
        <div className={`relative w-full bg-black ${isFullscreen ? 'flex-1' : 'aspect-video'}`}>
          {/* Tap catcher to bring controls back (especially in fullscreen / mobile) */}
          {isFullscreen && (
            <div
              className="absolute inset-0 z-[5]"
              onClick={handleTapCatcher}
              onTouchStart={handleTapCatcher}
            />
          )}

          {showTrailer && youtubeEmbedUrl ? (
            <iframe
              src={youtubeEmbedUrl}
              className="absolute inset-0 h-full w-full"
              allowFullScreen
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            />
          ) : isLiveHls ? (
            <video
              ref={videoRef}
              className="absolute inset-0 h-full w-full"
              controls
              autoPlay
              playsInline
            />
          ) : currentStreamUrl ? (
            <>
              <iframe
                src={currentStreamUrl}
                className="absolute inset-0 h-full w-full"
                allowFullScreen
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              />

              {/* Protection overlay with activate button */}
              {isProtectionActive && (
                <div className="absolute inset-0 z-10 flex items-center justify-center">
                  <button
                    onClick={() => {
                      toggleProtection();
                      resetHideControlsTimer('touch');
                    }}
                    className="flex flex-col items-center gap-3 px-6 py-4 rounded-2xl transition-all hover:scale-105 active:scale-95"
                    style={{
                      background: 'rgba(0,0,0,0.7)',
                      backdropFilter: 'blur(10px)',
                      border: '1px solid rgba(255,255,255,0.15)',
                    }}
                  >
                    <div
                      className="p-4 rounded-full"
                      style={{
                        background:
                          'linear-gradient(135deg, hsl(var(--primary)) 0%, hsl(var(--primary) / 0.7) 100%)',
                      }}
                    >
                      <Play className="h-8 w-8 text-primary-foreground fill-current" />
                    </div>
                    <span className="text-sm font-medium text-white/90">Activer le lecteur</span>
                    <span className="text-xs text-white/50">Protection anti-pub activée</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4">
              <p className="text-sm text-white/60">Aucun lecteur disponible</p>
              {hasTrailer && (
                <button
                  onClick={() => setShowTrailer(true)}
                  className="glass-button-primary !px-5 !py-3"
                >
                  <Youtube className="h-4 w-4" />
                  Voir le trailer
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
