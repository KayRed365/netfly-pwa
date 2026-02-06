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
  type: 'play' | 'pause' | 'seek';
  time: number;
  senderId: string;
  timestamp: number;
}

export function useWatchParty({ room, onSync, onRoomUpdate }: UseWatchPartyOptions) {
  const [participants, setParticipants] = useState<RoomParticipant[]>([]);
  const [playbackState, setPlaybackState] = useState<PlaybackState>({
    playback_time: Number(room.playback_time) || 0,
    is_playing: room.is_playing,
    playback_rate: Number(room.playback_rate) || 1,
  });
  const [isConnected, setIsConnected] = useState(false);
  const lastSyncRef = useRef<number>(0);
  const isHostUser = isHost(room);
  const participantId = getParticipantId();
  const broadcastChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  // Sync threshold - only sync if difference is more than 2 seconds
  const SYNC_THRESHOLD = 2;

  // Setup broadcast channel for instant sync
  useEffect(() => {
    const broadcastChannel = supabase.channel(`broadcast-${room.id}`, {
      config: {
        broadcast: { self: false }, // Don't receive own broadcasts
      },
    });

    broadcastChannel
      .on('broadcast', { event: 'sync_action' }, ({ payload }) => {
        const data = payload as BroadcastPayload;
        
        // Ignore if we're the sender
        if (data.senderId === participantId) return;
        
        // If not host, sync playback
        if (!isHostUser) {
          const timeDiff = Math.abs(data.time - lastSyncRef.current);
          if (timeDiff > SYNC_THRESHOLD || data.type !== 'seek') {
            onSync?.(data.time, data.type);
            lastSyncRef.current = data.time;
          }
          
          // Update local state
          setPlaybackState(prev => ({
            ...prev,
            is_playing: data.type === 'play' ? true : data.type === 'pause' ? false : prev.is_playing,
            playback_time: data.time,
          }));
        }
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          console.log('Broadcast channel subscribed');
        }
      });

    broadcastChannelRef.current = broadcastChannel;

    return () => {
      supabase.removeChannel(broadcastChannel);
    };
  }, [room.id, isHostUser, participantId, onSync]);

  // Broadcast action (for host/admin)
  const broadcastAction = useCallback(
    (type: 'play' | 'pause' | 'seek', time: number) => {
      if (!broadcastChannelRef.current) return;
      
      const payload: BroadcastPayload = {
        type,
        time,
        senderId: participantId,
        timestamp: Date.now(),
      };
      
      broadcastChannelRef.current.send({
        type: 'broadcast',
        event: 'sync_action',
        payload,
      });
    },
    [participantId]
  );

  useEffect(() => {
    // Load initial participants
    getRoomParticipants(room.id).then(setParticipants);

    // Subscribe to realtime changes (DB)
    const unsubscribe = subscribeToRoom(
      room.id,
      (newState) => {
        setPlaybackState(newState);
        
        // If not host, sync playback from DB updates too
        if (!isHostUser) {
          const timeDiff = Math.abs(newState.playback_time - lastSyncRef.current);
          if (timeDiff > SYNC_THRESHOLD && onSync) {
            onSync(newState.playback_time);
            lastSyncRef.current = newState.playback_time;
          }
        }
      },
      setParticipants,
      onRoomUpdate
    );

    setIsConnected(true);

    return () => {
      unsubscribe();
      setIsConnected(false);
    };
  }, [room.id, isHostUser, onSync, onRoomUpdate]);

  // Host: update playback state
  const syncPlayback = useCallback(
    async (state: Partial<PlaybackState>) => {
      if (!isHostUser) return;

      const newState = { ...playbackState, ...state };
      setPlaybackState(newState);
      await updatePlaybackState(room.id, newState);
    },
    [isHostUser, playbackState, room.id]
  );

  // Host actions
  const play = useCallback(() => {
    syncPlayback({ is_playing: true });
  }, [syncPlayback]);

  const pause = useCallback(() => {
    syncPlayback({ is_playing: false });
  }, [syncPlayback]);

  const seek = useCallback(
    (time: number) => {
      syncPlayback({ playback_time: time });
    },
    [syncPlayback]
  );

  const setPlaybackRate = useCallback(
    (rate: number) => {
      syncPlayback({ playback_rate: rate });
    },
    [syncPlayback]
  );

  return {
    participants,
    playbackState,
    isConnected,
    isHost: isHostUser,
    participantId,
    play,
    pause,
    seek,
    setPlaybackRate,
    syncPlayback,
    broadcastAction,
  };
}