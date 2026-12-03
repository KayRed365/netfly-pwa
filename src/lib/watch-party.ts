import { supabase } from '@/integrations/supabase/client';

export function getParticipantId(): string {
  let id = localStorage.getItem('watch_party_participant_id');
  if (!id) {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      id = crypto.randomUUID();
    } else {
      id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
      });
    }
    localStorage.setItem('watch_party_participant_id', id);
  }
  return id;
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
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
  /** Contrôle partagé : tout participant peut piloter la lecture. */
  shared_control?: boolean;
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

const HOST_PERMS = { canControl: true, canKick: true, canChangeMedia: true };
const VIEWER_PERMS = { canControl: false, canKick: false, canChangeMedia: false };

export async function createRoom(
  hostName: string,
  title: string,
  mediaUrl: string,
  mediaType: 'movie' | 'series' | 'live',
  coverUrl?: string
): Promise<WatchRoom | null> {
  const hostId = getParticipantId();
  const code = generateRoomCode();
  try { localStorage.setItem('watch_party_name', hostName); } catch { /* ignore */ }

  const { data, error } = await supabase
    .from('watch_rooms')
    .insert({ code, host_id: hostId, host_name: hostName, title, media_url: mediaUrl, media_type: mediaType, cover_url: coverUrl || null })
    .select()
    .single();

  if (error) {
    console.error('Error creating room:', error);
    return null;
  }

  await supabase.from('watch_room_participants').insert({
    room_id: data.id,
    participant_id: hostId,
    participant_name: hostName,
    is_host: true,
    role: 'host',
    permissions: HOST_PERMS,
  });

  return data as WatchRoom;
}

/**
 * Rejoint une salle par son code.
 * Optimisé : room + participant chargés en parallèle.
 * L'hôte retrouve toujours son rôle même si sa ligne a été supprimée.
 */
export async function joinRoom(code: string, participantName: string): Promise<WatchRoom | null> {
  const participantId = getParticipantId();
  try { localStorage.setItem('watch_party_name', participantName); } catch { /* ignore */ }

  const { data: room, error: roomError } = await supabase
    .from('watch_rooms')
    .select('*')
    .eq('code', code.toUpperCase())
    .maybeSingle();

  if (roomError || !room) {
    console.error('Room not found:', roomError);
    return null;
  }

  const isRoomHostUser = room.host_id === participantId;

  const [{ data: existing }] = await Promise.all([
    supabase
      .from('watch_room_participants')
      .select('id, participant_name, role')
      .eq('room_id', room.id)
      .eq('participant_id', participantId)
      .maybeSingle(),
  ]);

  if (!existing) {
    const { error: participantError } = await supabase.from('watch_room_participants').insert({
      room_id: room.id,
      participant_id: participantId,
      participant_name: participantName,
      is_host: isRoomHostUser,
      role: isRoomHostUser ? 'host' : 'viewer',
      permissions: isRoomHostUser ? HOST_PERMS : VIEWER_PERMS,
    });
    if (participantError) console.error('Error joining room:', participantError);
  } else if (existing.participant_name !== participantName) {
    await supabase.from('watch_room_participants').update({ participant_name: participantName }).eq('id', existing.id);
  }

  return room as WatchRoom;
}

export async function getRoomByCode(code: string): Promise<WatchRoom | null> {
  const { data, error } = await supabase.from('watch_rooms').select('*').eq('code', code.toUpperCase()).maybeSingle();
  if (error || !data) return null;
  return data as WatchRoom;
}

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

  return (data || []).map((p) => ({
    ...p,
    permissions: (p.permissions || VIEWER_PERMS) as unknown as ParticipantPermissions,
    role: (p.role || 'viewer') as 'host' | 'admin' | 'viewer',
  }));
}

export async function updatePlaybackState(roomId: string, state: PlaybackState): Promise<boolean> {
  const { error } = await supabase
    .from('watch_rooms')
    .update({ playback_time: state.playback_time, is_playing: state.is_playing, playback_rate: state.playback_rate })
    .eq('id', roomId);

  if (error) {
    console.error('Error updating playback state:', error);
    return false;
  }
  return true;
}

export async function updateRoomMedia(
  roomId: string,
  title: string,
  mediaUrl: string,
  mediaType: 'movie' | 'series' | 'live',
  coverUrl?: string
): Promise<boolean> {
  const { error } = await supabase
    .from('watch_rooms')
    .update({ title, media_url: mediaUrl, media_type: mediaType, cover_url: coverUrl || null, playback_time: 0, is_playing: false })
    .eq('id', roomId);

  if (error) {
    console.error('Error updating room media:', error);
    return false;
  }
  return true;
}

/** Active ou désactive le contrôle partagé de la salle. */
export async function setSharedControl(roomId: string, on: boolean): Promise<boolean> {
  const { error } = await supabase
    .from('watch_rooms')
    .update({ shared_control: on } as never)
    .eq('id', roomId);
  if (error) {
    console.error('Error updating shared control:', error);
    return false;
  }
  return true;
}

export async function updateParticipantRole(
  roomId: string,
  participantId: string,
  role: 'admin' | 'viewer',
  permissions: ParticipantPermissions
): Promise<boolean> {
  const { error } = await supabase
    .from('watch_room_participants')
    .update({ role, permissions: JSON.parse(JSON.stringify(permissions)) })
    .eq('room_id', roomId)
    .eq('participant_id', participantId);

  if (error) {
    console.error('Error updating participant role:', error);
    return false;
  }
  return true;
}

export async function kickParticipant(roomId: string, participantId: string): Promise<boolean> {
  const channel = supabase.channel(`kick-${roomId}`, { config: { broadcast: { self: false } } });
  await channel.subscribe();
  await channel.send({ type: 'broadcast', event: 'force_leave', payload: { kicked_participant_id: participantId } });
  await new Promise((r) => setTimeout(r, 300));
  supabase.removeChannel(channel);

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

export function subscribeToKickEvents(roomId: string, onKicked: () => void): () => void {
  const participantId = getParticipantId();
  const channel = supabase.channel(`kick-${roomId}`, { config: { broadcast: { self: false } } });
  channel
    .on('broadcast', { event: 'force_leave' }, ({ payload }) => {
      if (payload?.kicked_participant_id === participantId) onKicked();
    })
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

/**
 * Quitter une salle.
 * Seuls les spectateurs sont retirés de la liste. L'hôte et les admins gardent
 * leur ligne : sinon, en revenant, ils étaient recréés en « Spectateur » et leurs
 * droits accordés par l'hôte étaient perdus.
 */
export async function leaveRoom(roomId: string): Promise<void> {
  const participantId = getParticipantId();
  const { data } = await supabase
    .from('watch_room_participants')
    .select('role')
    .eq('room_id', roomId)
    .eq('participant_id', participantId)
    .maybeSingle();

  if (data && data.role && data.role !== 'viewer') return;

  await supabase
    .from('watch_room_participants')
    .delete()
    .eq('room_id', roomId)
    .eq('participant_id', participantId);
}

export async function deleteRoom(roomId: string): Promise<void> {
  await supabase.from('watch_rooms').delete().eq('id', roomId);
}

/** Envoie un message système centré dans le chat (style WhatsApp). */
export async function sendSystemMessage(roomId: string, text: string): Promise<void> {
  await supabase.from('watch_room_messages').insert({
    room_id: roomId,
    participant_id: 'system',
    participant_name: 'Système',
    message_type: 'system',
    content: text,
    sticker_id: null,
    reply_to_id: null,
  });
}

export async function sendMessage(
  roomId: string,
  content: string,
  messageType: 'text' | 'sticker' | 'image' = 'text',
  stickerId?: string,
  replyToId?: string
): Promise<ChatMessage | null> {
  const participantId = getParticipantId();
  const participantName = localStorage.getItem('watch_party_name') || 'Anonymous';

  const { data, error } = await supabase
    .from('watch_room_messages')
    .insert({
      room_id: roomId,
      participant_id: participantId,
      participant_name: participantName,
      message_type: messageType,
      content,
      sticker_id: messageType === 'sticker' ? stickerId : null,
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

export function subscribeToRoom(
  roomId: string,
  onPlaybackChange: (state: PlaybackState) => void,
  onParticipantsChange: (participants: RoomParticipant[]) => void,
  onRoomUpdate?: (room: WatchRoom) => void
) {
  const channel = supabase
    .channel(`room-${roomId}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'watch_rooms', filter: `id=eq.${roomId}` }, (payload) => {
      const newData = payload.new as WatchRoom;
      onPlaybackChange({
        playback_time: Number(newData.playback_time),
        is_playing: newData.is_playing,
        playback_rate: Number(newData.playback_rate),
      });
      onRoomUpdate?.(newData);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'watch_room_participants', filter: `room_id=eq.${roomId}` }, async () => {
      onParticipantsChange(await getRoomParticipants(roomId));
    })
    .subscribe();

  return () => { supabase.removeChannel(channel); };
}

export function subscribeToMessages(roomId: string, onMessage: (message: ChatMessage) => void) {
  const channel = supabase
    .channel(`chat-${roomId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'watch_room_messages', filter: `room_id=eq.${roomId}` }, (payload) => {
      onMessage(payload.new as ChatMessage);
    })
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

export function subscribeToReactions(roomId: string, onReaction: (reaction: LiveReaction) => void) {
  const channel = supabase
    .channel(`reactions-${roomId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'watch_room_reactions', filter: `room_id=eq.${roomId}` }, (payload) => {
      onReaction(payload.new as LiveReaction);
    })
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

export function isHost(room: WatchRoom): boolean {
  return room.host_id === getParticipantId();
}

export function getCurrentParticipant(participants: RoomParticipant[]): RoomParticipant | undefined {
  const participantId = getParticipantId();
  return participants.find((p) => p.participant_id === participantId);
}

export function canPerformAction(participants: RoomParticipant[], action: keyof ParticipantPermissions): boolean {
  const current = getCurrentParticipant(participants);
  if (!current) return false;
  if (current.role === 'host') return true;
  return current.permissions[action] || false;
}
