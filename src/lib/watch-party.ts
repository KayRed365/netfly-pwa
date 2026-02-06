import { supabase } from '@/integrations/supabase/client';

// Generate a unique participant ID (stored in localStorage)
// Generate a unique participant ID (stored in localStorage)
export function getParticipantId(): string {
  let id = localStorage.getItem('watch_party_participant_id');
  if (!id) {
    // Fallback for non-secure contexts (HTTP) where crypto.randomUUID is undefined
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      id = crypto.randomUUID();
    } else {
      // Simple UUID v4 polyfill
      id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
      });
    }
    localStorage.setItem('watch_party_participant_id', id);
  }
  return id;
}

// Generate a random 6-character room code
export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

export interface WatchRoom {
  id: string;
  code: string;
  host_id: string;
  host_name: string;
  title: string;
  media_url: string;
  media_type: 'movie' | 'series' | 'live';
  cover_url: string | null;
  playback_time: number;
  is_playing: boolean;
  playback_rate: number;
  created_at: string;
  updated_at: string;
  expires_at: string;
}

export interface ParticipantPermissions {
  canControl: boolean;
  canKick: boolean;
  canChangeMedia: boolean;
}

export interface RoomParticipant {
  id: string;
  room_id: string;
  participant_id: string;
  participant_name: string;
  is_host: boolean;
  role: 'host' | 'admin' | 'viewer';
  permissions: ParticipantPermissions;
  joined_at: string;
}

export interface PlaybackState {
  playback_time: number;
  is_playing: boolean;
  playback_rate: number;
}

export interface ChatMessage {
  id: string;
  room_id: string;
  participant_id: string;
  participant_name: string;
  message_type: 'text' | 'sticker' | 'reaction' | 'system' | 'image';
  content: string | null;
  sticker_id: string | null;
  reply_to_id: string | null;
  created_at: string;
}

export interface LiveReaction {
  id: string;
  room_id: string;
  participant_id: string;
  participant_name: string;
  emoji_id: string;
  created_at: string;
}

// Create a new watch room
export async function createRoom(
  hostName: string,
  title: string,
  mediaUrl: string,
  mediaType: 'movie' | 'series' | 'live',
  coverUrl?: string
): Promise<WatchRoom | null> {
  const hostId = getParticipantId();
  const code = generateRoomCode();

  // Persist pseudo for chat/reactions
  try {
    localStorage.setItem('watch_party_name', hostName);
  } catch {
    // ignore
  }

  const { data, error } = await supabase
    .from('watch_rooms')
    .insert({
      code,
      host_id: hostId,
      host_name: hostName,
      title,
      media_url: mediaUrl,
      media_type: mediaType,
      cover_url: coverUrl || null,
    })
    .select()
    .single();

  if (error) {
    console.error('Error creating room:', error);
    return null;
  }

  // Add host as participant with full permissions
  await supabase.from('watch_room_participants').insert({
    room_id: data.id,
    participant_id: hostId,
    participant_name: hostName,
    is_host: true,
    role: 'host',
    permissions: JSON.parse(
      JSON.stringify({ canControl: true, canKick: true, canChangeMedia: true })
    ),
  });

  return data as WatchRoom;
}

// Join an existing room by code
export async function joinRoom(
  code: string,
  participantName: string
): Promise<WatchRoom | null> {
  const participantId = getParticipantId();

  // Persist pseudo for chat/reactions
  try {
    localStorage.setItem('watch_party_name', participantName);
  } catch {
    // ignore
  }

  // Find the room
  const { data: room, error: roomError } = await supabase
    .from('watch_rooms')
    .select('*')
    .eq('code', code.toUpperCase())
    .maybeSingle();

  if (roomError || !room) {
    console.error('Room not found:', roomError);
    return null;
  }

  // Check if participant already exists
  const { data: existing } = await supabase
    .from('watch_room_participants')
    .select('*')
    .eq('room_id', room.id)
    .eq('participant_id', participantId)
    .maybeSingle();

  if (!existing) {
    // Add new participant as viewer
    const hostPermissions = JSON.parse(
      JSON.stringify({ canControl: true, canKick: true, canChangeMedia: true })
    );
    const viewerPermissions = JSON.parse(
      JSON.stringify({ canControl: false, canKick: false, canChangeMedia: false })
    );

    const { error: participantError } = await supabase
      .from('watch_room_participants')
      .insert({
        room_id: room.id,
        participant_id: participantId,
        participant_name: participantName,
        is_host: room.host_id === participantId,
        role: room.host_id === participantId ? 'host' : 'viewer',
        permissions: room.host_id === participantId ? hostPermissions : viewerPermissions,
      });

    if (participantError) {
      console.error('Error joining room:', participantError);
    }
  }

  return room as WatchRoom;
}

// Get room by code
export async function getRoomByCode(code: string): Promise<WatchRoom | null> {
  const { data, error } = await supabase
    .from('watch_rooms')
    .select('*')
    .eq('code', code.toUpperCase())
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data as WatchRoom;
}

// Get room participants
export async function getRoomParticipants(roomId: string): Promise<RoomParticipant[]> {
  const { data, error } = await supabase
    .from('watch_room_participants')
    .select('*')
    .eq('room_id', roomId)
    .order('joined_at', { ascending: true });

  if (error) {
    console.error('Error fetching participants:', error);
    return [];
  }

  return (data || []).map(p => ({
    ...p,
    permissions: (p.permissions || { canControl: false, canKick: false, canChangeMedia: false }) as unknown as ParticipantPermissions,
    role: (p.role || 'viewer') as 'host' | 'admin' | 'viewer',
  }));
}

// Update playback state (host or admin with canControl)
export async function updatePlaybackState(
  roomId: string,
  state: PlaybackState
): Promise<boolean> {
  const { error } = await supabase
    .from('watch_rooms')
    .update({
      playback_time: state.playback_time,
      is_playing: state.is_playing,
      playback_rate: state.playback_rate,
    })
    .eq('id', roomId);

  if (error) {
    console.error('Error updating playback state:', error);
    return false;
  }

  return true;
}

// Update room media (for dynamic media change)
export async function updateRoomMedia(
  roomId: string,
  title: string,
  mediaUrl: string,
  mediaType: 'movie' | 'series' | 'live',
  coverUrl?: string
): Promise<boolean> {
  const { error } = await supabase
    .from('watch_rooms')
    .update({
      title,
      media_url: mediaUrl,
      media_type: mediaType,
      cover_url: coverUrl || null,
      playback_time: 0,
      is_playing: false,
    })
    .eq('id', roomId);

  if (error) {
    console.error('Error updating room media:', error);
    return false;
  }

  return true;
}

// Update participant role (host only)
export async function updateParticipantRole(
  roomId: string,
  participantId: string,
  role: 'admin' | 'viewer',
  permissions: ParticipantPermissions
): Promise<boolean> {
  const permissionsJson = JSON.parse(JSON.stringify(permissions));

  const { error } = await supabase
    .from('watch_room_participants')
    .update({
      role,
      permissions: permissionsJson
    })
    .eq('room_id', roomId)
    .eq('participant_id', participantId);

  if (error) {
    console.error('Error updating participant role:', error);
    return false;
  }

  return true;
}

// Kick participant from room - also broadcasts a force-leave event
export async function kickParticipant(roomId: string, participantId: string): Promise<boolean> {
  // 1) Broadcast force-leave event via Realtime so the kicked user leaves immediately
  const channel = supabase.channel(`kick-${roomId}`, { config: { broadcast: { self: false } } });
  await channel.subscribe();
  await channel.send({
    type: 'broadcast',
    event: 'force_leave',
    payload: { kicked_participant_id: participantId },
  });
  // Give a moment for the message to propagate
  await new Promise((r) => setTimeout(r, 300));
  supabase.removeChannel(channel);

  // 2) Delete from database
  const { error } = await supabase
    .from('watch_room_participants')
    .delete()
    .eq('room_id', roomId)
    .eq('participant_id', participantId);

  if (error) {
    console.error('Error kicking participant:', error);
    return false;
  }

  return true;
}

// Subscribe to kick events (for viewers to know when they are kicked)
export function subscribeToKickEvents(
  roomId: string,
  onKicked: () => void
): () => void {
  const participantId = getParticipantId();
  const channel = supabase.channel(`kick-${roomId}`, { config: { broadcast: { self: false } } });

  channel
    .on('broadcast', { event: 'force_leave' }, ({ payload }) => {
      if (payload?.kicked_participant_id === participantId) {
        onKicked();
      }
    })
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

// Leave a room
export async function leaveRoom(roomId: string): Promise<void> {
  const participantId = getParticipantId();

  await supabase
    .from('watch_room_participants')
    .delete()
    .eq('room_id', roomId)
    .eq('participant_id', participantId);
}

// Delete a room (host only)
export async function deleteRoom(roomId: string): Promise<void> {
  await supabase.from('watch_rooms').delete().eq('id', roomId);
}

// Chat functions
export async function sendMessage(
  roomId: string,
  content: string,
  messageType: 'text' | 'sticker' | 'image' = 'text',
  stickerId?: string,
  replyToId?: string
): Promise<ChatMessage | null> {
  const participantId = getParticipantId();
  const participantName = localStorage.getItem('watch_party_name') || 'Anonymous';

  // Map 'image' type to 'text' for database compatibility (will be updated in migration)
  // Images are stored in content as URLs, so they work as text messages
  const dbMessageType = messageType === 'image' ? 'text' : messageType;
  const dbStickerId = messageType === 'image' ? messageType : (messageType === 'sticker' ? stickerId : null);

  const { data, error } = await supabase
    .from('watch_room_messages')
    .insert({
      room_id: roomId,
      participant_id: participantId,
      participant_name: participantName,
      message_type: dbMessageType,
      content: messageType === 'text' || messageType === 'sticker' || messageType === 'image' ? content : null,
      sticker_id: dbStickerId,
      reply_to_id: replyToId || null,
    })
    .select()
    .single();

  if (error) {
    console.error('Error sending message:', error);
    return null;
  }

  return data as ChatMessage;
}

export async function getRoomMessages(roomId: string, limit = 50): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('watch_room_messages')
    .select('*')
    .eq('room_id', roomId)
    .order('created_at', { ascending: true })
    .limit(limit);

  if (error) {
    console.error('Error fetching messages:', error);
    return [];
  }

  return (data || []) as ChatMessage[];
}

// Live reactions
export async function sendReaction(roomId: string, emojiId: string): Promise<void> {
  const participantId = getParticipantId();
  const participantName = localStorage.getItem('watch_party_name') || 'Anonymous';

  await supabase.from('watch_room_reactions').insert({
    room_id: roomId,
    participant_id: participantId,
    participant_name: participantName,
    emoji_id: emojiId,
  });
}

// Subscribe to room changes
export function subscribeToRoom(
  roomId: string,
  onPlaybackChange: (state: PlaybackState) => void,
  onParticipantsChange: (participants: RoomParticipant[]) => void,
  onRoomUpdate?: (room: WatchRoom) => void
) {
  const channel = supabase
    .channel(`room-${roomId}`)
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'watch_rooms',
        filter: `id=eq.${roomId}`,
      },
      (payload) => {
        const newData = payload.new as WatchRoom;
        onPlaybackChange({
          playback_time: Number(newData.playback_time),
          is_playing: newData.is_playing,
          playback_rate: Number(newData.playback_rate),
        });
        onRoomUpdate?.(newData);
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'watch_room_participants',
        filter: `room_id=eq.${roomId}`,
      },
      async () => {
        // Refresh participants list
        const participants = await getRoomParticipants(roomId);
        onParticipantsChange(participants);
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

// Subscribe to chat messages
export function subscribeToMessages(
  roomId: string,
  onMessage: (message: ChatMessage) => void
) {
  const channel = supabase
    .channel(`chat-${roomId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'watch_room_messages',
        filter: `room_id=eq.${roomId}`,
      },
      (payload) => {
        onMessage(payload.new as ChatMessage);
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

// Subscribe to live reactions
export function subscribeToReactions(
  roomId: string,
  onReaction: (reaction: LiveReaction) => void
) {
  const channel = supabase
    .channel(`reactions-${roomId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'watch_room_reactions',
        filter: `room_id=eq.${roomId}`,
      },
      (payload) => {
        onReaction(payload.new as LiveReaction);
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

// Check if current user is host
export function isHost(room: WatchRoom): boolean {
  return room.host_id === getParticipantId();
}

// Get current participant's role
export function getCurrentParticipant(participants: RoomParticipant[]): RoomParticipant | undefined {
  const participantId = getParticipantId();
  return participants.find(p => p.participant_id === participantId);
}

// Check if current user can perform action
export function canPerformAction(
  participants: RoomParticipant[],
  action: keyof ParticipantPermissions
): boolean {
  const current = getCurrentParticipant(participants);
  if (!current) return false;
  if (current.role === 'host') return true;
  return current.permissions[action] || false;
}
