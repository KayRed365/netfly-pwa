import { useState, useEffect, useCallback, useRef } from 'react';
import {
  WatchRoom,
  RoomParticipant,
  PlaybackState,
  subscribeToRoom,
  updatePlaybackState,
  getRoomParticipants,
  isHost,
  getParticipantId,
  sendSystemMessage,
} from '@/lib/watch-party';
import { systemMessage } from '@/lib/watch-party-system';
import { readScoped } from '@/lib/profile-storage';
import { supabase } from '@/integrations/supabase/client';

interface UseWatchPartyOptions {
  room: WatchRoom;
  onSync?: (time: number, action?: string) => void;
  onRoomUpdate?: (room: WatchRoom) => void;
}

interface BroadcastPayload {
  type: 'play' | 'pause' | 'seek' | 'request_sync' | 'state';
  time: number;
  playing?: boolean;
  senderId: string;
  senderName?: string;
  timestamp: number;
}

/**
 * Une correction dure (seek) n'est utile que sur une vraie derive. Sous ce
 * seuil le buffer HLS et l'horloge du navigateur se recalent naturellement ;
 * forcer la position a chaque update etait la cause des saccades en boucle.
 */
const HARD_SYNC_THRESHOLD = 8;
const DB_FALLBACK_THRESHOLD = 12;
const CORRECTION_COOLDOWN_MS = 8000;
const DB_WRITE_MS = 2500;

function fmtTime(s: number): string {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function useWatchParty({ room, onSync, onRoomUpdate }: UseWatchPartyOptions) {
  const [participants, setParticipants] = useState<RoomParticipant[]>([]);
  const [playbackState, setPlaybackState] = useState<PlaybackState>({
    playback_time: Number(room.playback_time) || 0,
    is_playing: room.is_playing,
    playback_rate: Number(room.playback_rate) || 1,
  });
  const [isConnected, setIsConnected] = useState(false);
  const participantId = getParticipantId();
  const isHostUser = isHost(room);
  const me = participants.find((p) => p.participant_id === participantId);
  const canControl =
    isHostUser ||
    me?.role === 'host' ||
    !!(me?.role === 'admin' && me.permissions?.canControl) ||
    (!!room.shared_control && !!me);

  const lastTargetRef = useRef(Number(room.playback_time) || 0);
  const lastCorrectionRef = useRef(0);
  const lastDbWriteRef = useRef(0);
  const stateRef = useRef(playbackState);
  const canControlRef = useRef(canControl);
  const onSyncRef = useRef(onSync);
  const onRoomUpdateRef = useRef(onRoomUpdate);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const myNameRef = useRef(readScoped('watch_party_name') || 'Quelqu\'un');

  useEffect(() => { stateRef.current = playbackState; }, [playbackState]);
  useEffect(() => { canControlRef.current = canControl; }, [canControl]);
  useEffect(() => { onSyncRef.current = onSync; }, [onSync]);
  useEffect(() => { onRoomUpdateRef.current = onRoomUpdate; }, [onRoomUpdate]);

  const send = useCallback((payload: Omit<BroadcastPayload, 'senderId' | 'timestamp'>) => {
    channelRef.current?.send({
      type: 'broadcast',
      event: 'sync_action',
      payload: { ...payload, senderId: participantId, senderName: myNameRef.current, timestamp: Date.now() },
    });
  }, [participantId]);

  const applyCorrection = useCallback((time: number, action: string | undefined, force: boolean) => {
    const now = Date.now();
    const drift = Math.abs(time - lastTargetRef.current);
    const explicit = action === 'play' || action === 'pause' || action === 'seek';
    if (!force && !explicit && (drift < HARD_SYNC_THRESHOLD || now - lastCorrectionRef.current < CORRECTION_COOLDOWN_MS)) return;
    onSyncRef.current?.(time, action);
    lastTargetRef.current = time;
    lastCorrectionRef.current = now;
  }, []);

  useEffect(() => {
    const ch = supabase.channel(`broadcast-${room.id}`, { config: { broadcast: { self: false } } });
    ch.on('broadcast', { event: 'sync_action' }, ({ payload }) => {
      const data = payload as BroadcastPayload;
      if (data.senderId === participantId) return;
      if (data.type === 'request_sync') {
        if (canControlRef.current) {
          const s = stateRef.current;
          send({ type: 'state', time: s.playback_time, playing: s.is_playing });
        }
        return;
      }
      if (canControlRef.current && data.type === 'state') return;
      const latency = Math.max(0, Math.min(3, (Date.now() - data.timestamp) / 1000));
      const playing = data.type === 'play' ? true : data.type === 'pause' ? false : data.playing ?? stateRef.current.is_playing;
      const t = data.time + (playing && data.type !== 'pause' ? latency : 0);
      const action = data.type === 'state' ? (playing !== stateRef.current.is_playing ? (playing ? 'play' : 'pause') : undefined) : data.type;
      // Une action humaine explicite est immediate. Un etat periodique ne seek
      // que si la derive est vraiment perceptible, avec cooldown anti-boucle.
      applyCorrection(t, action, data.type === 'seek');
      setPlaybackState((prev) => ({ ...prev, is_playing: playing, playback_time: t }));
    }).subscribe((status) => {
      if (status === 'SUBSCRIBED' && !canControlRef.current) send({ type: 'request_sync', time: 0 });
    });
    channelRef.current = ch;
    return () => { supabase.removeChannel(ch); channelRef.current = null; };
  }, [room.id, participantId, send, applyCorrection]);

  useEffect(() => {
    getRoomParticipants(room.id).then(setParticipants);
    const unsubscribe = subscribeToRoom(
      room.id,
      (next) => {
        setPlaybackState(next);
        // PostgreSQL n'est qu'un filet de securite (reconnexion / broadcast
        // perdu), jamais la boucle primaire de synchronisation.
        if (!canControlRef.current && Math.abs(next.playback_time - lastTargetRef.current) > DB_FALLBACK_THRESHOLD) {
          applyCorrection(next.playback_time, next.is_playing !== stateRef.current.is_playing ? (next.is_playing ? 'play' : 'pause') : undefined, false);
        }
      },
      setParticipants,
      (r) => onRoomUpdateRef.current?.(r)
    );
    setIsConnected(true);
    return () => { unsubscribe(); setIsConnected(false); };
  }, [room.id, applyCorrection]);

  const broadcastAction = useCallback((type: 'play' | 'pause' | 'seek', time: number) => {
    if (!canControlRef.current) return;
    lastTargetRef.current = time;
    send({ type, time, playing: type === 'play' ? true : type === 'pause' ? false : stateRef.current.is_playing });
    const name = myNameRef.current;
    if (type === 'play') void sendSystemMessage(room.id, systemMessage('play', `${name} a repris la lecture`));
    else if (type === 'pause') void sendSystemMessage(room.id, systemMessage('pause', `${name} a mis en pause`));
    else if (type === 'seek') void sendSystemMessage(room.id, systemMessage('forward', `${name} a déplacé la lecture à ${fmtTime(time)}`));
  }, [send, room.id]);

  const syncPlayback = useCallback(async (state: Partial<PlaybackState>, force = false) => {
    if (!canControlRef.current) return;
    const next = { ...stateRef.current, ...state };
    stateRef.current = next;
    lastTargetRef.current = next.playback_time;
    setPlaybackState(next);
    const now = Date.now();
    const important = force || state.is_playing !== undefined;
    if (!important && now - lastDbWriteRef.current < DB_WRITE_MS) return;
    lastDbWriteRef.current = now;
    await updatePlaybackState(room.id, next);
  }, [room.id]);

  const requestSync = useCallback(() => {
    // Ne jamais appliquer ici l'etat local : il peut dater de plusieurs
    // secondes. On attend la reponse temps reel du host/admin.
    send({ type: 'request_sync', time: 0 });
  }, [send]);

  const play = useCallback(() => syncPlayback({ is_playing: true }, true), [syncPlayback]);
  const pause = useCallback(() => syncPlayback({ is_playing: false }, true), [syncPlayback]);
  const seek = useCallback((time: number) => syncPlayback({ playback_time: time }, true), [syncPlayback]);
  const setPlaybackRate = useCallback((rate: number) => syncPlayback({ playback_rate: rate }, true), [syncPlayback]);

  return { participants, playbackState, isConnected, isHost: isHostUser, canControl, participantId, play, pause, seek, setPlaybackRate, syncPlayback, broadcastAction, requestSync };
}
