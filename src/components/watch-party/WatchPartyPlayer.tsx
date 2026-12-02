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
 * iframe avec `embed=player&room=1`. Le Player dessine lui-même ses contrôles :
 * la PWA ne pose plus aucun calque par-dessus.
 *
 * Direct : comme la page Live TV, on construit une liste de candidats
 * (flux direct puis relais Onyx) et on bascule au premier échec.
 *
 * Pourquoi le relais n'était jamais réellement essayé (bug corrigé ici) :
 * à chaque basculement, l'iframe est recréée (`key={playerSrc}`). L'ANCIENNE
 * iframe continue d'émettre des `error` pendant son démontage — le Player
 * observe la classe de son bloc d'erreur, qui change encore au déchargement.
 * Ces événements tardifs étaient comptés comme un échec du NOUVEAU candidat :
 * le compteur dépassait le dernier candidat et la salle affichait aussitôt
 * « le flux direct et le relais ont échoué », alors que le relais n'avait même
 * pas commencé à charger.
 *
 * Trois garde-fous :
 *   1. on n'écoute que l'iframe courante (`event.source`) ;
 *   2. fenêtre de garde de 2 s après un basculement ;
 *   3. une seule avancée par candidat (`attemptRef`).
 *
 * Synchronisation :
 *   - l'hôte agit dans le Player -> message `user: true` -> diffusé à la salle ;
 *   - l'invité reçoit -> la PWA commande SON Player (play/pause/seek) ;
 *   - `lock=1` empêche un invité sans droit de contrôler la lecture.
 */

const RELAY_BASE = ((import.meta.env.VITE_STREAM_RELAY as string | undefined) || 'https://onyx-tv-api-production.up.railway.app').replace(/\/+$/, '');

/** Temps laissé à une source pour émettre `ready` avant d'essayer la suivante. */
const START_TIMEOUT = 18000;
/** Les erreurs qui arrivent juste après un basculement viennent de la source précédente. */
const SWITCH_GRACE = 2000;

function relayed(url: string) {
  return `${RELAY_BASE}/player/stream?url=${encodeURIComponent(url)}`;
}

/** Même logique que PlayerBridge.expand() : direct d'abord, relais en repli. */
function liveCandidates(url: string): string[] {
  if (!url) return [];
  const isHttp = /^http:\/\//i.test(url);
  const isStream = /\.m3u8|\.ts(\?|$)|\/live\/|mpegurl/i.test(url);
  const alreadyRelayed = /\/player\/stream\?/i.test(url);
  if (alreadyRelayed) return [url];
  if (isHttp) return [relayed(url)];
  return isStream ? [url, relayed(url)] : [url, relayed(url)];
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
  /** Index du candidat pour lequel un échec a déjà été compté. */
  const attemptRef = useRef(-1);
  /** Date du dernier basculement : sert à ignorer les erreurs en retard. */
  const switchedAtRef = useRef(0);
  const [currentRoom, setCurrentRoom] = useState<WatchRoom>(room);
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

  const onRoomUpdate = useCallback((next: WatchRoom) => setCurrentRoom(next), []);

  /** Commande envoyée à NOTRE Player (jamais rediffusée ensuite : user=false). */
  const post = useCallback((msg: Record<string, unknown>) => {
    const win = frameRef.current?.contentWindow;
    if (!win || !PLAYER_ORIGIN) return;
    try { win.postMessage(msg, PLAYER_ORIGIN); } catch { /* iframe pas prête */ }
  }, []);

  /** Reçoit l'état de l'hôte : on recale notre Player. */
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
    () => streamingOptions.filter((o) => !!o.url && !o.player.toLowerCase().includes('premium')),
    [streamingOptions]
  );
  const activeUrl = sources[sourceIndex]?.url || streamUrl || currentRoom.media_url || '';

  /** Candidats de lecture : direct puis relais pour le direct, URL seule sinon. */
  const candidates = useMemo(
    () => (isLive ? liveCandidates(activeUrl) : activeUrl ? [activeUrl] : []),
    [isLive, activeUrl]
  );
  const safeIndex = Math.min(tryIndex, Math.max(0, candidates.length - 1));
  const tryUrl = candidates[safeIndex] || '';

  // Nouvelle source : on repart du premier candidat.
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
    // La reconstruction de l'URL ne doit pas dépendre du temps courant : sinon
    // l'iframe se rechargerait à chaque mise à jour de la salle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tryUrl, isLive, currentRoom.title, canControl]);

  /**
   * Flux qui ne répond pas : candidat suivant (relais), sinon message clair.
   * Un seul passage par candidat, et on ignore ce qui arrive juste après un
   * basculement (c'est l'iframe précédente qui finit de mourir).
   */
  const failover = useCallback((reason: string) => {
    if (Date.now() - switchedAtRef.current < SWITCH_GRACE) return;
    setTryIndex((i) => {
      if (attemptRef.current >= i) return i;        // échec déjà compté pour ce candidat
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

  // Une source qui ne dit rien ne doit pas bloquer la salle.
  useEffect(() => {
    if (!playerSrc || dead) return;
    const id = window.setTimeout(() => {
      if (!readyRef.current) failover('délai de démarrage dépassé');
    }, START_TIMEOUT);
    return () => window.clearTimeout(id);
  }, [playerSrc, dead, failover]);

  // Messages venant du Player.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isPlayerMessage(event)) return;
      // Seule l'iframe actuellement montée a le droit de nous parler : une
      // iframe en cours de démontage émet encore des erreurs.
      if (event.source && frameRef.current && event.source !== frameRef.current.contentWindow) return;
      const data = event.data as unknown as { netfly: string; t?: number; user?: boolean; paused?: boolean; detail?: string };

      switch (data.netfly) {
        case 'mounted':
          readyRef.current = true;
          break;
        case 'ready':
          readyRef.current = true;
          setDead(false);
          // Un invité qui arrive en retard se cale tout de suite sur l'hôte.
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
        case 'needs-relay':
          failover(`${data.netfly}${data.detail ? ' · ' + data.detail : ''}`);
          break;
        default:
          break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [canControl, isLive, broadcastAction, syncPlayback, playbackState.playback_time, playbackState.is_playing, post, failover]);

  // Un invité qui perd le droit de contrôler voit son Player se verrouiller.
  useEffect(() => { post({ netfly: 'lock', on: !canControl }); }, [canControl, post]);

  // Expulsion
  useEffect(() => {
    const stop = subscribeToKickEvents(currentRoom.id, () => {
      toast.error('Vous avez été retiré de la salle');
      onClose();
    });
    return stop;
  }, [currentRoom.id, onClose]);

  // Le chat vocal baisse le son du film à l'intérieur de l'iframe.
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
  const viaRelay = safeIndex > 0;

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
            {viaRelay && <span className="wp-sync off">Relais</span>}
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
                  {candidates.length > 1
                    ? 'Le flux direct et le relais ont été essayés sans succès.'
                    : 'Le flux ne répond pas.'}{' '}
                  Essayez une autre chaîne ou réessayez.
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
          readyRef.current = false;
          attemptRef.current = -1;
          switchedAtRef.current = Date.now();
          setSourceIndex(0);
          setTryIndex(0);
          setDead(false);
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
