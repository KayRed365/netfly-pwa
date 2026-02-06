import { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  Users,
  Crown,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Maximize,
  Copy,
  LogOut,
  MessageCircle,
  Shield,
  ChevronDown,
  Film,
  Tv,
  Minus,
  ShieldOff,
  Radio,
  Monitor,
  MonitorOff,
  List,
  Upload,
  Download,
  Construction,
} from 'lucide-react';
import { useWatchParty } from '@/hooks/useWatchParty';
import { useFileTransfer } from '@/hooks/useFileTransfer';

import {
  WatchRoom,
  leaveRoom,
  RoomParticipant,
  canPerformAction,
  getCurrentParticipant,
  updateRoomMedia,
  subscribeToKickEvents,
} from '@/lib/watch-party';
import { toast } from 'sonner';
import ChatPanel from './ChatPanel';
import PermissionsModal from './PermissionsModal';
import LiveEmojiOverlay from './LiveEmojiOverlay';
import ContentSelectorModal from './ContentSelectorModal';
import EpisodeSelectorModal from './EpisodeSelectorModal';
import ControlledVideo from './ControlledVideo';

interface StreamOption {
  url: string;
  player: string;
  version: string;
}

interface WatchPartyPlayerProps {
  room: WatchRoom;
  streamUrl: string;
  onClose: () => void;
  streamingOptions?: StreamOption[];
}

// Check if URL is a direct video source (MP4, M3U8, WebM) vs iframe player
function isDirectVideoSource(url: string): boolean {
  if (!url) return false;
  const lowerUrl = url.toLowerCase();
  return (
    lowerUrl.includes('.mp4') ||
    lowerUrl.includes('.m3u8') ||
    lowerUrl.includes('.webm') ||
    lowerUrl.includes('.mkv') ||
    lowerUrl.includes('/manifest') ||
    lowerUrl.includes('video/') ||
    lowerUrl.includes('stream/') ||
    lowerUrl.includes('cloudinary') || // Trust Cloudinary links
    lowerUrl.includes('mux.dev') ||    // Trust Mux test links
    lowerUrl.startsWith('blob:')       // Trust local blob URLs
  );
}

function normalizeStreamUrl(url?: string): string {
  const trimmed = (url ?? '').trim();
  if (!trimmed) return '';

  let normalized = trimmed;
  // Allow http(s), blob, and file protocols
  // Note: blob: URLs do not usually have // after the protocol
  if (!/^(https?|file):\/\/|^blob:/i.test(normalized)) {
    normalized = `https://${normalized}`;
  }


  try {
    const u = new URL(normalized);
    if (!['http:', 'https:', 'blob:', 'file:'].includes(u.protocol)) return '';
    return normalized;
  } catch {
    return '';
  }
}

export default function WatchPartyPlayer({
  room: initialRoom,
  streamUrl: initialStreamUrl,
  onClose,
  streamingOptions: initialStreamingOptions,
}: WatchPartyPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [showControls, setShowControls] = useState(true);
  const [showParticipants, setShowParticipants] = useState(false);
  const [isChatVisible, setIsChatVisible] = useState(false);
  const [showSourceSelector, setShowSourceSelector] = useState(false);
  const [showContentSelector, setShowContentSelector] = useState(false);
  const [showEpisodeSelector, setShowEpisodeSelector] = useState(false);
  const [selectedParticipant, setSelectedParticipant] = useState<RoomParticipant | null>(null);
  const [liveReactions, setLiveReactions] = useState<any[]>([]);
  const [currentRoom, setCurrentRoom] = useState(initialRoom);
  const [currentStreamUrl, setCurrentStreamUrl] = useState(initialStreamUrl);
  const [streamingOptions, setStreamingOptions] = useState<StreamOption[]>(
    initialStreamingOptions || []
  );
  const [selectedSourceIndex, setSelectedSourceIndex] = useState(0);
  const [isProtectionActive, setIsProtectionActive] = useState(true); // Start with protection ON for viewers (will be disabled for hosts)
  const [lastSyncAction, setLastSyncAction] = useState<{ type: string; time: number } | null>(null);
  const [displayTitle, setDisplayTitle] = useState(initialRoom.title);
  const [displayMediaType, setDisplayMediaType] = useState<'movie' | 'series' | 'live'>(initialRoom.media_type);
  const controlsTimeoutRef = useRef<number | null>(null);
  const lastHostDbSyncRef = useRef<number>(0);

  const handleSync = useCallback(
    (time: number, action?: string) => {
      setLastSyncAction({ type: action || 'sync', time: Date.now() });

      const player = videoRef.current;
      if (!player) return;

      // Viewers: disable protection as soon as we receive a sync.
      if (isProtectionActive) setIsProtectionActive(false);

      // Viewers: mute by default to satisfy autoplay policies (user can unmute).
      player.muted = true;

      // 1) Seek if drift > 0.5s
      if (Number.isFinite(time) && Math.abs(player.currentTime - time) > 0.5) {
        try {
          player.currentTime = time;
        } catch {
          // ignore
        }
      }

      // 2) Apply action
      if (action === 'play') {
        player.play().catch(() => {
          // Autoplay can still be blocked on some devices.
        });
      } else if (action === 'pause') {
        try {
          player.pause();
        } catch {
          // ignore
        }
      }
    },
    [isProtectionActive]
  );

  const handleRoomUpdate = useCallback(
    (updatedRoom: WatchRoom) => {
      setCurrentRoom(updatedRoom);
      if (updatedRoom.media_url !== currentStreamUrl) {
        setCurrentStreamUrl(updatedRoom.media_url);
        setSelectedSourceIndex(0);
        toast.info(`Contenu changé: ${updatedRoom.title}`);
      }
    },
    [currentStreamUrl]
  );

  const {
    participants,
    playbackState,
    isConnected,
    isHost,
    play,
    pause,
    seek,
    syncPlayback,
    broadcastAction,
  } = useWatchParty({
    room: currentRoom,
    onSync: handleSync,
    onRoomUpdate: handleRoomUpdate,
  });

  // Some sessions were incorrectly treated as "viewer" due to transient participant role state.
  // We infer host status from the room.host_id as a hard fallback.
  const inferredIsHost =
    isHost || (getCurrentParticipant(participants)?.participant_id === currentRoom.host_id);

  // P2P File Transfer Hook
  const { transferState, sendFileP2P } = useFileTransfer(
    currentRoom.id,
    getCurrentParticipant(participants)?.participant_id || '',
    inferredIsHost,
    participants
  );

  const currentParticipant = getCurrentParticipant(participants);
  const canControl = inferredIsHost || canPerformAction(participants, 'canControl');
  const canChangeMedia = inferredIsHost || canPerformAction(participants, 'canChangeMedia');

  // Host should never be blocked by the "activate player" overlay.
  useEffect(() => {
    setIsProtectionActive(!inferredIsHost);
  }, [inferredIsHost]);

  // Host should never be blocked by the "activate player" overlay.
  useEffect(() => {
    setIsProtectionActive(!inferredIsHost);
  }, [inferredIsHost]);

  // Subscribe to kick events - if we get kicked, leave immediately
  useEffect(() => {
    const unsubscribe = subscribeToKickEvents(currentRoom.id, () => {
      toast.error('Vous avez été expulsé de la session');
      // Clear localStorage and redirect
      localStorage.removeItem('watchparty:lastRoomCode');
      onClose();
    });

    return unsubscribe;
  }, [currentRoom.id, onClose]);

  useEffect(() => {
    if (!isHost) return;
    if (!playbackState.is_playing) return;

    const player = videoRef.current;
    if (!player) return;

    const interval = window.setInterval(() => {
      const t = player.currentTime || 0;
      broadcastAction?.('seek', t);

      const now = Date.now();
      if (now - lastHostDbSyncRef.current > 8000) {
        syncPlayback({ playback_time: t });
        lastHostDbSyncRef.current = now;
      }
    }, 2000);

    return () => window.clearInterval(interval);
  }, [isHost, playbackState.is_playing, broadcastAction, syncPlayback]);

  const isPanelOpen = isChatVisible || showParticipants;

  const resetControlsTimer = useCallback(() => {
    setShowControls(true);
    if (controlsTimeoutRef.current) window.clearTimeout(controlsTimeoutRef.current);
    controlsTimeoutRef.current = window.setTimeout(() => {
      if (!showParticipants && !isChatVisible && !showSourceSelector) {
        setShowControls(false);
      }
    }, 5000);
  }, [showParticipants, isChatVisible, showSourceSelector]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onMove = () => resetControlsTimer();
    container.addEventListener('mousemove', onMove);
    container.addEventListener('touchstart', onMove, { passive: true });

    return () => {
      container.removeEventListener('mousemove', onMove);
      container.removeEventListener('touchstart', onMove);
      if (controlsTimeoutRef.current) window.clearTimeout(controlsTimeoutRef.current);
    };
  }, [resetControlsTimer]);

  const handleCopyCode = async () => {
    await navigator.clipboard.writeText(currentRoom.code);
    toast.success('Code copié !');
  };

  const handleLeave = async () => {
    await leaveRoom(currentRoom.id);
    onClose();
  };

  const handleFullscreen = async () => {
    if (!containerRef.current) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await containerRef.current.requestFullscreen();
        try {
          await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> })?.lock?.(
            'landscape'
          );
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  };

  const handlePlayPause = () => {
    if (!canControl) {
      toast.error("Vous n'avez pas la permission de contrôler la lecture");
      return;
    }

    const player = videoRef.current;
    if (!player) {
      toast.error('Lecteur non prêt');
      return;
    }

    // If host uses the controls, we ensure the player is activated
    if (isProtectionActive) setIsProtectionActive(false);

    const t = player.currentTime || playbackState.playback_time;

    if (playbackState.is_playing) {
      // Persist accurate time on pause
      syncPlayback({ is_playing: false, playback_time: t });
      try {
        player.pause();
      } catch {
        // ignore
      }
      broadcastAction?.('pause', t);
    } else {
      // Persist accurate time on play
      syncPlayback({ is_playing: true, playback_time: t });
      player.play().catch(() => {
        // ignore (autoplay policy)
      });
      broadcastAction?.('play', t);
    }
  };

  const handleSeek = (delta: number) => {
    if (!canControl) {
      toast.error("Vous n'avez pas la permission de contrôler la lecture");
      return;
    }

    const player = videoRef.current;
    const base = player?.currentTime ?? playbackState.playback_time;
    const newTime = Math.max(0, base + delta);

    // Update backend state
    seek(newTime);

    // Update local player immediately
    if (player) {
      try {
        player.currentTime = newTime;
      } catch {
        // ignore
      }
    }

    broadcastAction?.('seek', newTime);
  };

  const handleParticipantClick = (p: RoomParticipant) => {
    if (isHost && p.participant_id !== currentRoom.host_id) {
      setSelectedParticipant(p);
    }
  };

  const handleSourceChange = (index: number) => {
    if (!canControl && !isHost) {
      toast.error("Vous n'avez pas la permission de changer de source");
      return;
    }
    const next = streamingOptions[index];
    if (!next?.url) {
      toast.error('Source invalide');
      return;
    }
    setSelectedSourceIndex(index);
    setCurrentStreamUrl(next.url);
    setShowSourceSelector(false);
    setIsProtectionActive(true);
    toast.success(`Source changée: ${next.player}`);
  };

  const handleContentSelect = async (content: {
    title: string;
    mediaUrl: string;
    mediaType: 'movie' | 'series' | 'live';
    coverUrl: string;
    streamingOptions?: StreamOption[];
  }) => {
    if (!canChangeMedia) {
      toast.error("Vous n'avez pas la permission de changer de contenu");
      return;
    }

    const success = await updateRoomMedia(
      currentRoom.id,
      content.title,
      content.mediaUrl,
      content.mediaType,
      content.coverUrl
    );

    if (success) {
      setCurrentStreamUrl(content.mediaUrl);
      if (content.streamingOptions) {
        setStreamingOptions(content.streamingOptions);
        setSelectedSourceIndex(0);
      }
      setIsProtectionActive(true);
      // Update display immediately for the host
      setDisplayTitle(content.title);
      setDisplayMediaType(content.mediaType);
      toast.success(`Contenu changé: ${content.title}`);
    } else {
      toast.error('Erreur lors du changement de contenu');
    }
  };

  const getRoleBadge = (p: RoomParticipant) => {
    if (p.role === 'host') return <Crown className="h-4 w-4 text-primary" />;
    if (p.role === 'admin') return <Shield className="h-4 w-4 text-primary" />;
    return null;
  };

  const currentSource = streamingOptions[selectedSourceIndex];

  // Use P2P file URL if available, otherwise use stream URL
  const activeStreamUrl = transferState.fileUrl || currentStreamUrl;
  const normalizedUrl = normalizeStreamUrl(activeStreamUrl);

  const handleLocalFileTransfer = (file: File) => {
    if (inferredIsHost) {
      sendFileP2P(file);
    }
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[100] bg-black flex flex-col"
      onClick={resetControlsTimer}
      onTouchStart={resetControlsTimer}
    >
      <LiveEmojiOverlay reactions={liveReactions} />

      {/* Tap-catcher over iframe - only when controls hidden AND no panel open */}
      {!showControls && !isPanelOpen && (
        <div
          className="absolute inset-0 z-[5]"
          onClick={(e) => {
            e.stopPropagation();
            resetControlsTimer();
          }}
          onTouchStart={(e) => {
            e.stopPropagation();
            resetControlsTimer();
          }}
        />
      )}

      {/* Top bar - HIDE when chat/participants open */}
      <div
        className={`absolute top-0 left-0 right-0 z-30 transition-all duration-300 ${showControls && !isPanelOpen ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-full pointer-events-none'
          }`}
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 bg-gradient-to-b from-black/90 to-transparent">
          <div className="flex items-center gap-3">
            <button onClick={handleLeave} className="glass-button !p-2">
              <X className="h-5 w-5" />
            </button>
            <div>
              <h3 className="font-semibold line-clamp-1">{currentRoom.title}</h3>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span
                  className={`inline-block h-2 w-2 rounded-full ${isConnected ? 'bg-green-500 animate-pulse' : 'bg-red-500'
                    }`}
                />
                {isConnected ? 'Synchronisé' : 'Déconnecté'}
                {lastSyncAction && Date.now() - lastSyncAction.time < 3000 && (
                  <span className="flex items-center gap-1 text-primary animate-pulse">
                    <Radio className="h-3 w-3" />
                    {lastSyncAction.type === 'play' ? '▶' : lastSyncAction.type === 'pause' ? '⏸' : '⏩'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {streamingOptions.length > 1 && (
              <div className="relative">
                <button
                  onClick={() => setShowSourceSelector(!showSourceSelector)}
                  className="glass-button !py-1.5 !px-3 text-sm"
                >
                  <span className="max-w-[60px] truncate">{currentSource?.player || 'Source'}</span>
                  <ChevronDown
                    className={`ml-1 h-4 w-4 transition-transform ${showSourceSelector ? 'rotate-180' : ''
                      }`}
                  />
                </button>

                {showSourceSelector && (
                  <div
                    className="absolute right-0 top-full mt-1 w-48 rounded-xl overflow-hidden z-50 animate-scale-in max-h-52 overflow-y-auto"
                    style={{
                      background: 'rgba(28,28,30,0.95)',
                      backdropFilter: 'blur(20px)',
                      border: '1px solid rgba(255,255,255,0.1)',
                      boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
                    }}
                  >
                    {streamingOptions.map((option, index) => (
                      <button
                        key={index}
                        onClick={() => handleSourceChange(index)}
                        className={`w-full px-3 py-2.5 text-left text-xs transition-all ${selectedSourceIndex === index
                          ? 'bg-primary/20 text-primary'
                          : 'text-white/70 hover:bg-white/10 hover:text-white'
                          }`}
                      >
                        <span className="font-medium">{option.player}</span>
                        <span className="ml-1.5 text-white/40">({option.version})</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Episode selector for series - everyone can view episodes */}
            {currentRoom.media_type === 'series' && (
              <button
                onClick={() => setShowEpisodeSelector(true)}
                className="glass-button !py-1.5 !px-3 text-sm"
                title={canChangeMedia ? "Changer d'épisode" : "Consulter les épisodes"}
              >
                <List className="h-4 w-4" />
                <span className="hidden sm:inline ml-1.5">Épisodes</span>
              </button>
            )}

            {canChangeMedia && (
              <button
                onClick={() => setShowContentSelector(true)}
                className="glass-button !py-1.5 !px-3 text-sm"
                title="Changer de contenu"
              >
                {currentRoom.media_type === 'live' ? <Tv className="h-4 w-4" /> : <Film className="h-4 w-4" />}
                <span className="hidden sm:inline ml-1.5">Contenu</span>
              </button>
            )}

            <button
              onClick={() => {
                setIsProtectionActive((prev) => !prev);
                resetControlsTimer();
              }}
              className={`glass-button !p-2 ${isProtectionActive
                ? 'bg-primary/20 text-primary border-primary/30'
                : 'bg-green-500/20 text-green-400 border-green-500/30'
                }`}
              title={isProtectionActive ? 'Protection anti-pub active' : 'Protection désactivée'}
            >
              {isProtectionActive ? (
                <Shield className="h-4 w-4" />
              ) : (
                <ShieldOff className="h-4 w-4" />
              )}
            </button>

            <button onClick={handleCopyCode} className="glass-button !py-1.5 !px-3 text-sm">
              <Copy className="mr-1.5 h-4 w-4" />
              {currentRoom.code}
            </button>

            <button
              onClick={() => {
                setIsChatVisible(!isChatVisible);
                setShowParticipants(false);
                resetControlsTimer();
              }}
              className={`glass-button !p-2 ${isChatVisible ? 'bg-primary/20' : ''}`}
            >
              <MessageCircle className="h-5 w-5" />
            </button>

            <button
              onClick={() => {
                setShowParticipants(!showParticipants);
                setIsChatVisible(false);
                resetControlsTimer();
              }}
              className={`glass-button !p-2 ${showParticipants ? 'bg-primary/20' : ''}`}
            >
              <Users className="h-5 w-5" />
              <span className="ml-1 text-sm">{participants.length}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Chat sidebar - HIGHEST z-index so it's clickable */}
      <div
        className={`absolute top-0 right-0 bottom-0 w-80 z-[9999] transition-transform duration-300 ${isChatVisible ? 'translate-x-0' : 'translate-x-full'
          }`}
        style={{ pointerEvents: isChatVisible ? 'auto' : 'none' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-full bg-background/95 backdrop-blur-xl border-l border-glass-border flex flex-col" style={{ pointerEvents: 'auto' }}>
          <div className="h-16 flex items-center justify-between px-4 bg-gradient-to-b from-black/70 to-transparent shrink-0">
            <div className="text-sm font-semibold">Chat</div>
            <button onClick={() => setIsChatVisible(false)} className="glass-button !p-2" title="Réduire">
              <Minus className="h-4 w-4" />
            </button>
          </div>
          <div className="flex-1 overflow-hidden relative" style={{ pointerEvents: 'auto' }}>
            <ChatPanel roomId={currentRoom.id} onReaction={(r) => setLiveReactions((prev) => [...prev, r])} />
          </div>
        </div>
      </div>

      {/* Participants sidebar - HIGHEST z-index */}
      <div
        className={`absolute top-0 right-0 bottom-0 w-64 z-[9998] transition-transform duration-300 ${showParticipants ? 'translate-x-0' : 'translate-x-full'
          }`}
        style={{ pointerEvents: showParticipants ? 'auto' : 'none' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-full bg-background/95 backdrop-blur-xl border-l border-glass-border p-4 pt-4" style={{ pointerEvents: 'auto' }}>
          <div className="flex items-center justify-between mb-4">
            <h4 className="font-semibold flex items-center gap-2">
              <Users className="h-4 w-4" />
              Participants ({participants.length})
            </h4>
            <button onClick={() => setShowParticipants(false)} className="glass-button !p-2" title="Fermer">
              <Minus className="h-4 w-4" />
            </button>
          </div>
          <div className="space-y-2">
            {participants.map((p) => (
              <div
                key={p.id}
                onClick={() => handleParticipantClick(p)}
                className={`flex items-center gap-2 p-2 rounded-lg bg-glass-hover ${isHost && p.participant_id !== currentRoom.host_id
                  ? 'cursor-pointer hover:bg-glass-hover/80'
                  : ''
                  }`}
              >
                <div className="h-8 w-8 rounded-full bg-primary/20 flex items-center justify-center text-sm font-medium">
                  {p.participant_name.charAt(0).toUpperCase()}
                </div>
                <span className="flex-1 truncate text-sm">{p.participant_name}</span>
                {getRoleBadge(p)}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* P2P Transfer Overlay */}
      {transferState.isTransferring && (
        <div className="absolute inset-0 z-[100000] flex flex-col items-center justify-center bg-black/90 backdrop-blur-md">
          <div className="w-full max-w-md p-6 space-y-4 text-center">
            <div className="flex items-center justify-center mb-4">
              {transferState.role === 'host' ? (
                <div className="h-16 w-16 bg-primary/20 rounded-full flex items-center justify-center animate-pulse">
                  <Upload className="h-8 w-8 text-primary" />
                </div>
              ) : (
                <div className="h-16 w-16 bg-blue-500/20 rounded-full flex items-center justify-center animate-bounce">
                  <Download className="h-8 w-8 text-blue-400" />
                </div>
              )}
            </div>

            <h3 className="text-2xl font-bold text-white">
              {transferState.role === 'host' ? 'Diffusion du film...' : 'Réception du film...'}
            </h3>
            <p className="text-white/60 text-sm truncate max-w-xs mx-auto">
              {transferState.fileName}
            </p>

            <div className="relative h-4 w-full bg-white/10 rounded-full overflow-hidden">
              <div
                className="absolute top-0 left-0 h-full bg-gradient-to-r from-primary to-blue-500 transition-all duration-300"
                style={{ width: `${transferState.progress}%` }}
              />
            </div>
            <div className="text-right text-sm font-mono text-primary">
              {transferState.progress}%
            </div>

            <p className="text-xs text-white/40 mt-4">
              Ne quittez pas cette page. Le transfert se fait directement entre vous.
            </p>
          </div>
        </div>
      )}

      {/* Video area */}
      <div className="flex-1 relative z-0 video-overlay">
        {normalizedUrl ? (
          isDirectVideoSource(normalizedUrl) ? (
            <ControlledVideo
              src={normalizedUrl}
              videoRef={videoRef}
              muted={false}
              className="absolute inset-0 w-full h-full object-contain bg-black"
            />
          ) : (
            <iframe
              src={normalizedUrl}
              className="absolute inset-0 w-full h-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
            />
          )
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-muted-foreground gap-4">
            <Film className="h-12 w-12 text-muted-foreground/30" />
            <div className="text-center">
              <p className="text-lg font-medium text-white/50">En attente de contenu...</p>
              {inferredIsHost && <p className="text-sm text-white/30">Sélectionnez un média pour commencer</p>}
            </div>
          </div>
        )}

        {/* Protection overlay - only show for viewers when protection is active */}
        {!inferredIsHost && isProtectionActive && (
          <div className="absolute inset-0 z-[15] flex items-center justify-center">
            <button
              onClick={() => setIsProtectionActive(false)}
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

        {/* Viewer "vitre de protection" – block any native video interactions ONLY for direct video sources */}
        {!inferredIsHost && isDirectVideoSource(normalizedUrl) && (
          <div
            className="absolute inset-0 z-[14] pointer-events-auto"
            style={{ background: 'transparent' }}
          />
        )}

        {/* --- CUSTOM CONTROLS OVERLAY (For Host/Direct Sources) --- */}
        {/* Only show if it's a direct video source (not an iframe) and we have controls permission */}
        {isDirectVideoSource(normalizedUrl) && (
          <div
            className={`absolute inset-0 z-[99999] flex flex-col justify-end transition-opacity duration-300 pointer-events-none ${showControls ? 'opacity-100' : 'opacity-0'}`}
            style={{ paddingBottom: '90px' }} // Space for bottom bar
          >
            {/* Central Play/Pause Button (Big) */}
            {!playbackState.is_playing && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-auto">
                <button
                  onClick={(e) => { e.stopPropagation(); handlePlayPause(); }}
                  className="p-6 rounded-full bg-black/50 backdrop-blur-sm border border-white/10 hover:bg-primary/20 hover:scale-110 transition-all group"
                >
                  <Play className="h-12 w-12 text-white group-hover:text-primary fill-current" />
                </button>
              </div>
            )}

            {/* Progress Bar & Controls */}
            <div className="px-4 pointer-events-auto bg-gradient-to-t from-black/80 to-transparent pb-4 pt-12">
              {/* Progress */}
              <div
                className="relative h-1.5 w-full bg-white/20 rounded-full cursor-pointer group mb-4"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const percent = (e.clientX - rect.left) / rect.width;
                  const player = videoRef.current;
                  if (player && player.duration) {
                    const newTime = percent * player.duration;
                    handleSeek(newTime - player.currentTime);
                  }
                }}
              >
                <div
                  className="absolute top-0 left-0 h-full bg-primary rounded-full"
                  style={{ width: `${(playbackState.playback_time / (videoRef.current?.duration || 1)) * 100}%` }}
                />
                {/* Scrubber handle */}
                <div
                  className="absolute top-1/2 -translate-y-1/2 h-3 w-3 bg-white rounded-full shadow-lg opacity-0 group-hover:opacity-100 transition-opacity"
                  style={{ left: `${(playbackState.playback_time / (videoRef.current?.duration || 1)) * 100}%` }}
                />
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <button onClick={(e) => { e.stopPropagation(); handlePlayPause(); }} className="hover:text-primary transition-colors">
                    {playbackState.is_playing ? <Pause className="h-6 w-6" /> : <Play className="h-6 w-6" />}
                  </button>

                  <div className="flex items-center gap-2">
                    <button onClick={(e) => { e.stopPropagation(); handleSeek(-10); }} className="hover:text-white/80 transition-colors">
                      <SkipBack className="h-5 w-5" />
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); handleSeek(10); }} className="hover:text-white/80 transition-colors">
                      <SkipForward className="h-5 w-5" />
                    </button>
                  </div>

                  <span className="text-xs font-medium font-mono text-white/80">
                    {new Date(playbackState.playback_time * 1000).toISOString().substr(11, 8)} /
                    {videoRef.current?.duration ? new Date(videoRef.current.duration * 1000).toISOString().substr(11, 8) : "--:--:--"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom controls - HIDE when chat/participants open */}
      <div
        className={`absolute bottom-0 left-0 right-0 z-[99999] transition-all duration-300 pointer-events-auto ${showControls && !isPanelOpen ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-full pointer-events-none'
          }`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 bg-gradient-to-t from-black/90 to-transparent">
          <div className="mb-3 flex items-center justify-center gap-3">
            {/* Role Badge Display */}
            {currentParticipant && (
              <div className="flex items-center gap-2 text-sm">
                {getRoleBadge(currentParticipant)}
                <span className="text-primary">
                  {currentParticipant.role === 'host' ? 'Host' : currentParticipant.role === 'admin' ? 'Admin' : 'Viewer'}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center justify-center gap-4">
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleFullscreen();
              }}
              className="glass-button !p-3"
              title="Plein écran"
            >
              <Maximize className="h-5 w-5" />
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                handleLeave();
              }}
              className="glass-button !p-3 text-red-400"
              title="Quitter"
            >
              <LogOut className="h-5 w-5" />
            </button>
          </div>

          {/* Instructions */}
          <div className="mt-3 text-center text-xs text-muted-foreground">
            {canControl ? (
              <span>Contrôlez la lecture — tous les participants seront synchronisés automatiquement</span>
            ) : (
              <span>Lecture synchronisée avec le Host (MP4/HLS). Si la lecture ne démarre pas, cliquez d'abord sur "Activer le lecteur".</span>
            )}
          </div>
        </div>
      </div>

      {selectedParticipant && (
        <PermissionsModal
          isOpen={!!selectedParticipant}
          onClose={() => setSelectedParticipant(null)}
          participant={selectedParticipant}
          roomId={currentRoom.id}
          isCurrentUserHost={isHost}
        />
      )}

      <ContentSelectorModal
        isOpen={showContentSelector}
        onClose={() => setShowContentSelector(false)}
        onSelectContent={(content) => {
          handleContentSelect(content);
          // If it's a P2P local file transfer
          if (content.rawFile && inferredIsHost) {
            handleLocalFileTransfer(content.rawFile);
          }
        }}
      />

      <EpisodeSelectorModal
        isOpen={showEpisodeSelector}
        onClose={() => setShowEpisodeSelector(false)}
        seriesTitle={currentRoom.title}
        isHost={inferredIsHost}
        onSelectEpisode={async (episode) => {
          // Only host can actually change the episode for everyone
          if (!inferredIsHost) {
            toast.error('Seul le host peut changer d\'épisode');
            return;
          }

          const success = await updateRoomMedia(
            currentRoom.id,
            episode.title,
            episode.mediaUrl,
            'series',
            episode.coverUrl
          );

          if (success) {
            setCurrentStreamUrl(episode.mediaUrl);
            setStreamingOptions(episode.streamingOptions);
            setSelectedSourceIndex(0);
            // Update display immediately for the host
            setDisplayTitle(episode.title);
            setDisplayMediaType('series');
            toast.success(`Épisode changé: ${episode.title}`);
          } else {
            toast.error("Erreur lors du changement d'épisode");
          }
        }}
      />

      {/* Work in Progress Banner */}
      <div className="fixed bottom-6 right-6 z-[1000000] pointer-events-none">
        <div className="glass-panel flex items-center gap-3 px-5 py-2.5 rounded-2xl border-primary/30 shadow-glow animate-fade-in-up">
          <div className="relative">
            <Construction className="h-4 w-4 text-primary" />
            <span className="absolute -top-1 -right-1 flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
            </span>
          </div>
          <div className="flex flex-col">
            <span className="text-[10px] font-bold tracking-[0.2em] uppercase text-primary leading-none">Development</span>
            <span className="text-[8px] font-medium text-muted-foreground uppercase leading-none mt-1">Beta Feature</span>
          </div>
        </div>
      </div>
    </div>
  );
}
