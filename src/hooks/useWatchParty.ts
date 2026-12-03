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
} from '@/lib/watch-party';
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
  timestamp: number;
}

const SYNC_THRESHOLD = 2;
const DB_WRITE_MS = 2500;

/**
 * Synchro Watch Party.
 * - Le droit de contrôler vient du rôle réel (hôte ou admin avec canControl),
 *   pas seulement de room.host_id : un admin peut donc piloter la lecture.
 * - Les participants sans contrôle appliquent les actions reçues ; ceux qui
 *   contrôlent ignorent les échos pour éviter les boucles.
 * - Les écritures en base sont limitées (2,5 s) : le broadcast reste la voie rapide.
 * - requestSync() demande l'état courant à un contrôleur (bouton « Forcer la synchro »).
 */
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
  const canControl = isHostUser || me?.role === 'host' || !!(me?.role === 'admin' && me.permissions?.canControl);

  const lastSyncRef = useRef(0);
  const lastDbWriteRef = useRef(0);
  const stateRef = useRef(playbackState);
  const canControlRef = useRef(canControl);
  const onSyncRef = useRef(onSync);
  const onRoomUpdateRef = useRef(onRoomUpdate);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  useEffect(() => { stateRef.current = playbackState; }, [playbackState]);
  useEffect(() => { canControlRef.current = canControl; }, [canControl]);
  useEffect(() => { onSyncRef.current = onSync; }, [onSync]);
  useEffect(() => { onRoomUpdateRef.current = onRoomUpdate; }, [onRoomUpdate]);

  const send = useCallback((payload: Omit<BroadcastPayload, 'senderId' | 'timestamp'>) => {
    channelRef.current?.send({
      type: 'broadcast',
      event: 'sync_action',
      payload: { ...payload, senderId: participantId, timestamp: Date.now() },
    });
  }, [participantId]);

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
      if (canControlRef.current && data.type !== 'state') return;

      // Compense la latence réseau quand la lecture tourne.
      const latency = Math.max(0, Math.min(3, (Date.now() - data.timestamp) / 1000));
      const playing = data.type === 'play' ? true : data.type === 'pause' ? false : data.playing ?? stateRef.current.is_playing;
      const t = data.time + (playing ? latency : 0);
      const action = data.type === 'state' ? (playing ? 'play' : 'pause') : data.type;

      if (data.type !== 'seek' || Math.abs(t - lastSyncRef.current) > SYNC_THRESHOLD) {
        onSyncRef.current?.(t, action);
        lastSyncRef.current = t;
      }
      setPlaybackState((prev) => ({ ...prev, is_playing: playing, playback_time: t }));
    }).subscribe((status) => {
      if (status === 'SUBSCRIBED' && !canControlRef.current) send({ type: 'request_sync', time: 0 });
    });
    channelRef.current = ch;
    return () => { supabase.removeChannel(ch); channelRef.current = null; };
  }, [room.id, participantId, send]);

  useEffect(() => {
    getRoomParticipants(room.id).then(setParticipants);
    const unsubscribe = subscribeToRoom(
      room.id,
      (next) => {
        setPlaybackState(next);
        if (!canControlRef.current && Math.abs(next.playback_time - lastSyncRef.current) > SYNC_THRESHOLD * 2) {
          onSyncRef.current?.(next.playback_time, next.is_playing ? 'play' : 'pause');
          lastSyncRef.current = next.playback_time;
        }
      },
      setParticipants,
      (r) => onRoomUpdateRef.current?.(r)
    );
    setIsConnected(true);
    return () => { unsubscribe(); setIsConnected(false); };
  }, [room.id]);

  const broadcastAction = useCallback((type: 'play' | 'pause' | 'seek', time: number) => {
    if (!canControlRef.current) return;
    send({ type, time, playing: type === 'play' ? true : type === 'pause' ? false : stateRef.current.is_playing });
  }, [send]);

  const syncPlayback = useCallback(async (state: Partial<PlaybackState>, force = false) => {
    if (!canControlRef.current) return;
    const next = { ...stateRef.current, ...state };
    stateRef.current = next;
    setPlaybackState(next);
    const now = Date.now();
    const important = force || state.is_playing !== undefined;
    if (!important && now - lastDbWriteRef.current < DB_WRITE_MS) return;
    lastDbWriteRef.current = now;
    await updatePlaybackState(room.id, next);
  }, [room.id]);

  const requestSync = useCallback(() => {
    send({ type: 'request_sync', time: 0 });
    const s = stateRef.current;
    onSyncRef.current?.(s.playback_time, s.is_playing ? 'play' : 'pause');
  }, [send]);

  const play = useCallback(() => syncPlayback({ is_playing: true }, true), [syncPlayback]);
  const pause = useCallback(() => syncPlayback({ is_playing: false }, true), [syncPlayback]);
  const seek = useCallback((time: number) => syncPlayback({ playback_time: time }, true), [syncPlayback]);
  const setPlaybackRate = useCallback((rate: number) => syncPlayback({ playback_rate: rate }, true), [syncPlayback]);

  return {
    participants,
    playbackState,
    isConnected,
    isHost: isHostUser,
    canControl,
    participantId,
    play,
    pause,
    seek,
    setPlaybackRate,
    syncPlayback,
    broadcastAction,
    requestSync,
  };
}
