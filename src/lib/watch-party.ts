import { supabase } from '@/integrations/supabase/client';
import {
  getParticipantSecret,
  getParticipantSecretByCode,
  setParticipantSecret,
  getHostSecret,
  setHostSecret,
  clearRoomSecrets,
} from './watch-party-secrets';

/**
 * Appel RPC non typé : les types générés (integrations/supabase/types.ts) ne
 * déclarent pas encore les fonctions wp_*. On garde un seul point d'entrée.
 */
async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<{ data: T | null; error: unknown }> {
  const res = await (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: T | null; error: unknown }>)(fn, args);
  return { data: res.data, error: res.error };
}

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

const VIEWER_PERMS = { canControl: false, canKick: false, canChangeMedia: false };

/** True si ce navigateur a prouvé son identité pour cette salle (secret présent). */
export function hasIdentity(roomId: string): boolean {
  return !!getParticipantSecret(roomId);
}

export async function createRoom(
  hostName: string,
  title: string,
  mediaUrl: string,
  mediaType: 'movie' | 'series' | 'live',
  coverUrl?: string
): Promise<WatchRoom | null> {
  const hostId = getParticipantId();
  try { localStorage.setItem('watch_party_name', hostName); } catch { /* ignore */ }

  const { data, error } = await rpc<{ room: WatchRoom; host_secret: string; participant_secret: string }>('wp_create_room', {
    p_host_id: hostId,
    p_host_name: hostName,
    p_title: title,
    p_media_url: mediaUrl,
    p_media_type: mediaType,
    p_cover_url: coverUrl || null,
  });

  if (error || !data || !data.room) {
    console.error('Error creating room:', error);
    return null;
  }

  setHostSecret(data.room.id, data.host_secret, data.room.code);
  setParticipantSecret(data.room.id, data.participant_secret, data.room.code);
  return data.room;
}

/**
 * Rejoint une salle par son code via wp_join_room.
 * La base renvoie un secret d'identité la première fois ; on le renvoie
 * ensuite pour prouver qu'on est bien le même navigateur. Si l'identité a été
 * revendiquée par un autre appareil, `identity_locked` est vrai et ce client
 * reste en lecture seule (aucun droit d'administration).
 */
export async function joinRoom(code: string, participantName: string): Promise<WatchRoom | null> {
  const participantId = getParticipantId();
  try { localStorage.setItem('watch_party_name', participantName); } catch { /* ignore */ }

  const { data, error } = await rpc<{
    room: WatchRoom | null;
    participant_secret: string | null;
    host_secret: string | null;
    identity_locked?: boolean;
  }>('wp_join_room', {
    p_code: code.toUpperCase(),
    p_participant_id: participantId,
    p_participant_name: participantName,
    p_secret: getParticipantSecretByCode(code),
  });

  if (error || !data || !data.room) {
    console.error('Room not found:', error);
    return null;
  }

  if (data.participant_secret) setParticipantSecret(data.room.id, data.participant_secret, data.room.code);
  if (data.host_secret) setHostSecret(data.room.id, data.host_secret, data.room.code);
  if (data.identity_locked) {
    console.warn('[watch-party] Identité déjà revendiquée par un autre appareil : lecture seule.');
  }
  return data.room;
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
  const secret = getParticipantSecret(roomId);
  if (!secret) {
    console.error('[watch-party] Pas de jeton d’identité : changement de rôle refusé.');
    return false;
  }
  const { data, error } = await rpc<boolean>('wp_set_role', {
    p_room: roomId,
    p_actor_id: getParticipantId(),
    p_actor_secret: secret,
    p_target_id: participantId,
    p_role: role,
    p_perms: JSON.parse(JSON.stringify(permissions)),
  });
  if (error || data !== true) {
    console.error('Error updating participant role:', error || 'refusé');
    return false;
  }
  return true;
}

export async function kickParticipant(roomId: string, participantId: string): Promise<boolean> {
  const secret = getParticipantSecret(roomId);
  if (!secret) return false;

  const { data, error } = await rpc<boolean>('wp_kick', {
    p_room: roomId,
    p_actor_id: getParticipantId(),
    p_actor_secret: secret,
    p_target_id: participantId,
  });
  if (error || data !== true) {
    console.error('Error kicking participant:', error || 'refusé');
    return false;
  }

  // l'expulsion est enregistrée : on prévient l'expulsé en temps réel
  const channel = supabase.channel(`kick-${roomId}`, { config: { broadcast: { self: false } } });
  await channel.subscribe();
  await channel.send({ type: 'broadcast', event: 'force_leave', payload: { kicked_participant_id: participantId } });
  await new Promise((r) => setTimeout(r, 300));
  supabase.removeChannel(channel);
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
 * Quitter une salle via wp_leave.
 * Côté serveur, seuls les spectateurs sont retirés ; l'hôte et les admins
 * gardent leur ligne (sinon ils reviendraient en « Spectateur »).
 */
export async function leaveRoom(roomId: string): Promise<void> {
  const secret = getParticipantSecret(roomId);
  if (!secret) return;
  await rpc('wp_leave', { p_room: roomId, p_pid: getParticipantId(), p_secret: secret });
}

export async function deleteRoom(roomId: string, code?: string): Promise<void> {
  const secret = getHostSecret(roomId);
  if (!secret) {
    console.error('[watch-party] Pas de secret d’hôte : suppression refusée.');
    return;
  }
  await rpc('wp_delete_room', { p_room: roomId, p_host_secret: secret });
  clearRoomSecrets(roomId, code);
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
