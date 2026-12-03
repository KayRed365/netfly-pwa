import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X, Users, Crown, Copy, LogOut, MessageCircle, Shield, Film, Radio, List, Check,
} from 'lucide-react';
import { toast } from 'sonner';
import { useWatchParty } from '@/hooks/useWatchParty';
import {
  WatchRoom, RoomParticipant, leaveRoom, canPerformAction, getCurrentParticipant,
  updateRoomMedia, subscribeToKickEvents, isHost as isRoomHost,
} from '@/lib/watch-party';
import { PLAYER_URL, PLAYER_ORIGIN, isPlayerMessage } from '@/lib/player-bridge';
import ChatPanel from './ChatPanel';
import PermissionsModal from './PermissionsModal';
import ContentSelectorModal from './ContentSelectorModal';
import '@/styles/player-bridge.css';
import '@/styles/watch-party-room-v2.css';

/**
 * Salle Watch Party.
 *
 * La lecture est assurée par le Netfly Player (service séparé), chargé en
 * iframe avec `embed=player&room=1`.
 *
 * Changement de contenu en cours de salle (bug corrigé) :
 *   le flux lu venait du prop `streamUrl`, figé à l'ouverture de la salle, qui
 *   avait la priorité sur `currentRoom.media_url`. Changer de chaîne/film mettait
 *   donc à jour le titre (media_url en base) mais PAS le flux réellement lu :
 *   on voyait le nouveau titre en haut et l'ancienne vidéo.
 *   Correctif : le flux suit `currentRoom.media_url` (mis à jour en direct et par
 *   la synchro Supabase), et les sources du nouveau contenu sont gardées en state
 *   (`liveSources`) au lieu du prop initial. Le prop ne sert plus qu'au tout
 *   premier rendu.
 *
 * Relais : le Player passe DÉJÀ les flux par Onyx quand c'est nécessaire. On lui
 * transmet toujours l'URL d'origine ; `stripRelay()` retire un emballage déjà
 * présent (sinon appel imbriqué /player/stream?url=…/player/stream?url=…).
 */

const START_TIMEOUT = 18000;
const SWITCH_GRACE = 2000;

function stripRelay(url: string): string {
  let out = url;
  for (let i = 0; i < 3; i++) {
    try {
      const u = new URL(out, window.location.href);
      const inner = u.searchParams.get('url');
      if (/\/player\/stream\/?$/i.test(u.pathname) && inner) out = inner;
      else break;
    } catch {
      break;
    }
  }
  return out;
}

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

function initials(name: string) {
  return (name || '?').trim().slice(0, 2).toUpperCase();
}

export default function WatchPartyPlayer({ room, streamUrl, onClose, streamingOptions = [] }: WatchPartyPlayerProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const readyRef = useRef(false);
  const attemptRef = useRef(-1);
  const switchedAtRef = useRef(0);
  const [currentRoom, setCurrentRoom] = useState<WatchRoom>(room);
  /** Sources du contenu courant : prop au 1er rendu, puis mises à jour à chaque changement. */
  const [liveSources, setLiveSources] = useState<StreamOption[]>(streamingOptions);
  const [showChat, setShowChat] = useState(true);
  const [showSelector, setShowSelector] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [tryIndex, setTryIndex] = useState(0);
  const [permTarget, setPermTarget] = useState<RoomParticipant | null>(null);
  const [copied, setCopied] = useState(false);
  const [synced, setSynced] = useState(true);
  const [dead, setDead] = useState(false);

  const amHost = isRoomHost(currentRoom);
  const isLive = currentRoom.media_type === 'live';

  const onRoomUpdate = useCallback((next: WatchRoom) => {
    setCurrentRoom((prev) => {
      // Un invité reçoit le changement de contenu par la synchro : on repart proprement.
      if (prev.media_url !== next.media_url) {
        setSourceIndex(0);
        setTryIndex(0);
        setDead(false);
        readyRef.current = false;
        attemptRef.current = -1;
        switchedAtRef.current = Date.now();
      }
      return next;
    });
  }, []);

  const post = useCallback((msg: Record<string, unknown>) => {
    const win = frameRef.current?.contentWindow;
    if (!win || !PLAYER_ORIGIN) return;
    try { win.postMessage(msg, PLAYER_ORIGIN); } catch { /* iframe pas prête */ }
  }, []);

  const applyRemote = useCallback((time: number, action?: string) => {
    if (!readyRef.current) return;
    if (typeof time === 'number' && isFinite(time)) post({ netfly: 'seek', t: time });
    if (action === 'play') post({ netfly: 'play' });
    if (action === 'pause') post({ netfly: 'pause' });
    setSynced(true);
  }, [post]);

  const { participants, playbackState, isHost: hostFlag, participantId, broadcastAction, syncPlayback } =
    useWatchParty({ room: currentRoom, onSync: applyRemote, onRoomUpdate });

  const me = getCurrentParticipant(participants);
  const canControl = amHost || hostFlag || canPerformAction(participants, 'canControl');
  const canChangeMedia = amHost || canPerformAction(participants, 'canChangeMedia');

  const sources = useMemo(
    () => liveSources.filter((o) => !!o.url && !o.player.toLowerCase().includes('premium')),
    [liveSources]
  );
  // media_url COURANT d'abord : il change quand on change de contenu. Le prop figé en dernier recours.
  const activeUrl = stripRelay(sources[sourceIndex]?.url || currentRoom.media_url || streamUrl || '');

  const candidates = useMemo(() => (activeUrl ? [activeUrl] : []), [activeUrl]);
  const safeIndex = Math.min(tryIndex, Math.max(0, candidates.length - 1));
  const tryUrl = candidates[safeIndex] || '';

  useEffect(() => {
    setTryIndex(0);
    setDead(false);
    readyRef.current = false;
    attemptRef.current = -1;
    switchedAtRef.current = Date.now();
  }, [activeUrl]);

  const playerSrc = useMemo(() => {
    if (!tryUrl) return '';
    const q = new URLSearchParams({
      embed: 'player',
      src: tryUrl,
      kind: isLive ? 'live' : 'movie',
      title: currentRoom.title || 'Watch Party',
      room: '1',
    });
    if (!canControl) q.set('lock', '1');
    const t = Number(playbackState.playback_time) || 0;
    if (!isLive && t > 5) q.set('t', String(Math.floor(t)));
    return `${PLAYER_URL}/?${q.toString()}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tryUrl, isLive, currentRoom.title, canControl]);

  const failover = useCallback((reason: string) => {
    if (Date.now() - switchedAtRef.current < SWITCH_GRACE) return;
    setTryIndex((i) => {
      if (attemptRef.current >= i) return i;
      attemptRef.current = i;
      if (i + 1 < candidates.length) {
        readyRef.current = false;
        switchedAtRef.current = Date.now();
        return i + 1;
      }
      setDead(true);
      return i;
    });
    if (import.meta.env.DEV) console.warn('[watch-party] bascule de source :', reason);
  }, [candidates.length]);

  useEffect(() => {
    if (!playerSrc || dead) return;
    const id = window.setTimeout(() => {
      if (!readyRef.current) failover('délai de démarrage dépassé');
    }, START_TIMEOUT);
    return () => window.clearTimeout(id);
  }, [playerSrc, dead, failover]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isPlayerMessage(event)) return;
      if (event.source && frameRef.current && event.source !== frameRef.current.contentWindow) return;
      const data = event.data as unknown as { netfly: string; t?: number; user?: boolean; paused?: boolean; detail?: string };

      switch (data.netfly) {
        case 'mounted':
          readyRef.current = true;
          break;
        case 'ready':
          readyRef.current = true;
          setDead(false);
          if (!canControl && !isLive && Number(playbackState.playback_time) > 5) {
            post({ netfly: 'seek', t: Number(playbackState.playback_time) });
            if (playbackState.is_playing) post({ netfly: 'play' });
          }
          break;
        case 'playing':
          readyRef.current = true;
          setDead(false);
          if (data.user && canControl) {
            broadcastAction('play', Number(data.t) || 0);
            void syncPlayback({ is_playing: true, playback_time: Number(data.t) || 0 });
          }
          break;
        case 'pause':
          if (data.user && canControl) {
            broadcastAction('pause', Number(data.t) || 0);
            void syncPlayback({ is_playing: false, playback_time: Number(data.t) || 0 });
          }
          break;
        case 'seeked':
          if (data.user && canControl) {
            broadcastAction('seek', Number(data.t) || 0);
            void syncPlayback({ playback_time: Number(data.t) || 0 });
          }
          break;
        case 'progress':
          readyRef.current = true;
          if (canControl) void syncPlayback({ playback_time: Number(data.t) || 0 });
          else {
            const drift = Math.abs((Number(data.t) || 0) - (Number(playbackState.playback_time) || 0));
            setSynced(drift < 2.5);
          }
          break;
        case 'error':
          failover(`error${data.detail ? ' · ' + data.detail : ''}`);
          break;
        case 'needs-relay':
          break;
        default:
          break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [canControl, isLive, broadcastAction, syncPlayback, playbackState.playback_time, playbackState.is_playing, post, failover]);

  useEffect(() => { post({ netfly: 'lock', on: !canControl }); }, [canControl, post]);

  useEffect(() => {
    const stop = subscribeToKickEvents(currentRoom.id, () => {
      toast.error('Vous avez été retiré de la salle');
      onClose();
    });
    return stop;
  }, [currentRoom.id, onClose]);

  useEffect(() => {
    const w = window as unknown as { __netflyRoomVolume?: (v: number) => void; __netflyRoomPause?: () => void };
    w.__netflyRoomVolume = (v: number) => post({ netfly: 'volume', v });
    w.__netflyRoomPause = () => {
      post({ netfly: 'pause' });
      if (canControl) broadcastAction('pause', Number(playbackState.playback_time) || 0);
    };
    return () => { delete w.__netflyRoomVolume; delete w.__netflyRoomPause; };
  }, [post, canControl, broadcastAction, playbackState.playback_time]);

  async function quit() {
    await leaveRoom(currentRoom.id);
    onClose();
  }

  function copyCode() {
    navigator.clipboard?.writeText(currentRoom.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => toast.error('Copie impossible'));
  }

  function retry() {
    setDead(false);
    setTryIndex(0);
    readyRef.current = false;
    attemptRef.current = -1;
    switchedAtRef.current = Date.now();
  }

  const kindLabel = isLive ? 'En direct' : currentRoom.media_type === 'series' ? 'Série' : 'Film';

  const membersPanel = showMembers && (
    <div className="wp-members glass" role="dialog" aria-label="Participants">
      <h4>Participants <small>{participants.length}</small></h4>
      <ul>
        {participants.map((p) => {
          const isMe = p.participant_id === participantId;
          return (
            <li key={p.id}>
              <span className={`wp-avatar ${p.role === 'host' ? 'host' : ''}`}>
                {p.role === 'host' ? <Crown className="h-3 w-3" /> : initials(p.participant_name)}
              </span>
              <span className="wp-member-name">
                {p.participant_name}{isMe ? ' (vous)' : ''}
                <small>{p.role === 'host' ? 'Hôte' : p.role === 'cohost' ? 'Co-hôte' : 'Spectateur'}</small>
              </span>
              {amHost && !isMe && (
                <button
                  className="glass-button !py-1 !text-[11px]"
                  onClick={() => { setShowMembers(false); setPermTarget(p); }}
                >
                  <Shield className="h-3 w-3" /> Gérer
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[9000] flex flex-col bg-[#070707]">
      <header className="wp-room-head">
        <button onClick={quit} className="glass-icon" aria-label="Quitter la salle">
          <X className="h-5 w-5" strokeWidth={1.9} />
        </button>

        {currentRoom.cover_url && (
          <img
            src={currentRoom.cover_url}
            alt=""
            className={`wp-room-cover ${isLive ? 'logo' : ''}`}
          />
        )}

        <div className="min-w-0 flex-1">
          <p className="truncate text-[var(--fs-body)] font-semibold">
            {currentRoom.title || 'Aucun contenu'}
          </p>
          <p className="flex items-center gap-2 text-[11px] text-white/55">
            {isLive ? <Radio className="h-3 w-3" /> : <Film className="h-3 w-3" />}
            {kindLabel}
            {!isLive && <span className={`wp-sync ${synced ? 'ok' : 'off'}`}>{synced ? 'Synchronisé' : 'Resynchronisation…'}</span>}
          </p>
        </div>

        <button onClick={copyCode} className={`glass-button !py-1.5 !text-xs ${copied ? 'glass-gold' : ''}`} title="Copier le code">
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {currentRoom.code}
        </button>

        <button
          className="wp-avatars"
          onClick={() => setShowMembers((v) => !v)}
          aria-expanded={showMembers}
          aria-label="Voir les participants"
        >
          {participants.slice(0, 5).map((p) => (
            <span
              key={p.id}
              className={`wp-avatar ${p.role === 'host' ? 'host' : ''}`}
              title={p.participant_name}
            >
              {p.role === 'host' ? <Crown className="h-3 w-3" /> : initials(p.participant_name)}
            </span>
          ))}
          {participants.length > 5 && <span className="wp-avatar more">+{participants.length - 5}</span>}
        </button>

        {sources.length > 1 && (
          <button onClick={() => setShowSources((v) => !v)} className="glass-icon" title="Changer de source">
            <List className="h-4 w-4" />
          </button>
        )}
        {canChangeMedia && (
          <button onClick={() => setShowSelector(true)} className="glass-icon" title="Changer de contenu">
            <Film className="h-4 w-4" />
          </button>
        )}
        <button onClick={() => setShowChat((v) => !v)} className={`glass-icon ${showChat ? 'glass-gold' : ''}`} title="Discussion">
          <MessageCircle className="h-4 w-4" />
        </button>
      </header>

      {membersPanel}

      {showSources && sources.length > 1 && (
        <div className="wp-sources">
          {sources.map((s, i) => (
            <button
              key={`${s.url}-${i}`}
              onClick={() => { setSourceIndex(i); setShowSources(false); readyRef.current = false; }}
              className={`filter-button !py-1.5 !text-xs ${i === sourceIndex ? 'active' : ''}`}
            >
              {s.player} {s.version ? `· ${s.version}` : ''}
            </button>
          ))}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <main className="relative min-w-0 flex-1 bg-black">
          {playerSrc && !dead ? (
            <iframe
              key={playerSrc}
              ref={frameRef}
              src={playerSrc}
              title="Netfly Player"
              className="h-full w-full border-0"
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
              allowFullScreen
            />
          ) : dead ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
              <span className="glass-icon !h-16 !w-16">
                <Radio className="h-7 w-7 text-[var(--gold-bright)]" strokeWidth={1.6} />
              </span>
              <div>
                <p className="text-[var(--fs-body)] font-semibold">Cette source ne répond pas</p>
                <p className="mt-1 text-[var(--fs-meta)] text-white/55">
                  Le flux ne répond pas pour l’instant. Essayez une autre chaîne ou réessayez.
                </p>
              </div>
              <div className="flex gap-2">
                <button onClick={retry} className="glass-button glass-gold">Réessayer</button>
                {canChangeMedia && (
                  <button onClick={() => setShowSelector(true)} className="glass-button">Autre contenu</button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
              <span className="glass-icon !h-16 !w-16">
                <Film className="h-7 w-7 text-[var(--gold-bright)]" strokeWidth={1.6} />
              </span>
              <div>
                <p className="text-[var(--fs-body)] font-semibold">Aucun contenu dans cette salle</p>
                <p className="mt-1 text-[var(--fs-meta)] text-white/55">
                  {canChangeMedia ? 'Choisissez un film, une série ou une chaîne en direct.' : "L’hôte va choisir un contenu."}
                </p>
              </div>
              {canChangeMedia && (
                <button onClick={() => setShowSelector(true)} className="glass-button-primary" style={{ padding: '11px 24px' }}>
                  <Film className="h-4 w-4" /> Choisir un contenu
                </button>
              )}
            </div>
          )}

          {!canControl && playerSrc && !dead && (
            <p className="wp-locked-hint glass">
              <Shield className="h-3.5 w-3.5" /> Seul l’hôte contrôle la lecture
            </p>
          )}
        </main>

        {showChat && (
          <aside className="wp-side">
            <div className="flex h-full flex-col">
              <div className="flex items-center justify-between px-3 py-2">
                <button
                  onClick={() => setShowMembers((v) => !v)}
                  className="flex items-center gap-2 text-[13px] font-semibold"
                >
                  <Users className="h-4 w-4 text-[var(--gold-bright)]" /> {participants.length}
                </button>
                <button onClick={() => setShowChat(false)} className="wp-tool !h-8 !w-8" aria-label="Fermer la discussion">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1">
                <ChatPanel roomId={currentRoom.id} />
              </div>
            </div>
          </aside>
        )}
      </div>

      <ContentSelectorModal
        isOpen={showSelector}
        onClose={() => setShowSelector(false)}
        onSelectContent={async (content) => {
          setShowSelector(false);
          // Nouvelles sources du contenu choisi : c'est ce qui manquait, le flux ne changeait pas.
          setLiveSources(content.streamingOptions || [{ url: content.mediaUrl, player: 'Direct', version: '' }]);
          setSourceIndex(0);
          setTryIndex(0);
          setDead(false);
          readyRef.current = false;
          attemptRef.current = -1;
          switchedAtRef.current = Date.now();
          await updateRoomMedia(currentRoom.id, content.title, content.mediaUrl, content.mediaType, content.coverUrl);
          setCurrentRoom((r) => ({
            ...r,
            title: content.title,
            media_url: content.mediaUrl,
            media_type: content.mediaType,
            cover_url: content.coverUrl || null,
            playback_time: 0,
            is_playing: false,
          }));
        }}
      />

      {permTarget && (
        <PermissionsModal
          isOpen
          onClose={() => setPermTarget(null)}
          participant={permTarget}
          roomId={currentRoom.id}
          isCurrentUserHost={amHost}
        />
      )}

      {me && !amHost && (
        <button onClick={quit} className="wp-quit glass-icon" aria-label="Quitter">
          <LogOut className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
