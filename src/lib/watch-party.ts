import { supabase } from '@/integrations/supabase/client';
import { readScoped, writeScoped } from '@/lib/profile-storage';
import {
  getParticipantSecret,
  getParticipantSecretByCode,
  setParticipantSecret,
  getHostSecret,
  setHostSecret,
  clearRoomSecrets,
} from './watch-party-secrets';

async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<{ data: T | null; error: unknown }> {
  const res = await (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: T | null; error: unknown }>)(fn, args);
  return { data: res.data, error: res.error };
}

export function getParticipantId(): string {
  // P1-5 (Phase 5.4) : l'identité Watch Party est PORTÉE PAR LE PROFIL —
  // chaque profil a son propre participant_id et son propre pseudo (la clé
  // globale partagée faisait apparaître le pseudo du profil B dans les
  // événements du profil A). readScoped migre la clé historique une fois.
  let id = readScoped('watch_party_participant_id');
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
    writeScoped('watch_party_participant_id', id);
  }
  return id;
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
  return code;
}

export type ExpiryMode = 'timed' | 'indefinite';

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
  shared_control?: boolean;
  expiry_mode?: ExpiryMode;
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
  writeScoped('watch_party_name', hostName);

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

export async function joinRoom(code: string, participantName: string): Promise<WatchRoom | null> {
  const participantId = getParticipantId();
  writeScoped('watch_party_name', participantName);

  const { data, error } = await rpc<{
    room: WatchRoom | null;
    participant_secret: string | null;
    host_secret: string | null;
    identity_locked?: boolean;
    reason?: string;
  }>('wp_join_room', {
    p_code: code.toUpperCase(),
    p_participant_id: participantId,
    p_participant_name: participantName,
    p_secret: getParticipantSecretByCode(code),
  });

  if (error) {
    console.error('Room error:', error);
    return null;
  }

  if (!data || !data.room) {
    // La base renvoie `reason` pour distinguer not_found et expired.
    const reason = data?.reason as string | undefined;
    if (reason === 'expired') {
      throw Object.assign(new Error('expired'), { code: 'expired' });
    }
    return null;
  }

  if (data.participant_secret) setParticipantSecret(data.room.id, data.participant_secret, data.room.code);
  if (data.host_secret) setHostSecret(data.room.id, data.host_secret, data.room.code);
  if (data.identity_locked) {
    console.warn('[watch-party] Identité déjà revendiquée par un autre appareil : lecture seule.');
  }
  return data.room;
}

/**
 * P0-4 (Phase 5.5) — récupération du secret d'hôte : un navigateur qui a
 * (re)ouvert une salle SANS la créer dans cette session (cache nettoyé,
 * changement de profil, onglet restauré) peut être reconnu comme hôte par
 * `wp_join_room`, qui rend le host_secret au VRAI hôte.
 */
export async function recoverHostSecret(code: string): Promise<boolean> {
  const participantId = getParticipantId();
  try {
    const { data, error } = await rpc<{ host_secret: string | null }>('wp_join_room', {
      p_code: code.toUpperCase(),
      p_participant_id: participantId,
      p_participant_name: 'Hôte',
      p_secret: getParticipantSecretByCode(code),
    });
    if (error || !data || !(data as { host_secret?: string }).host_secret) return false;
    const room = (data as unknown as { room: WatchRoom }).room;
    setHostSecret(room.id, (data as { host_secret: string }).host_secret, room.code);
    return true;
  } catch {
    return false;
  }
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
  if (error) { console.error('Error updating playback state:', error); return false; }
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
  if (error) { console.error('Error updating room media:', error); return false; }
  return true;
}

export async function setSharedControl(roomId: string, on: boolean): Promise<boolean> {
  const { error } = await supabase
    .from('watch_rooms')
    .update({ shared_control: on } as never)
    .eq('id', roomId);
  if (error) { console.error('Error updating shared control:', error); return false; }
  return true;
}

export async function updateParticipantRole(
  roomId: string,
  participantId: string,
  role: 'admin' | 'viewer',
  permissions: ParticipantPermissions
): Promise<boolean> {
  const secret = getParticipantSecret(roomId);
  if (!secret) { console.error('[watch-party] Pas de jeton : changement de rôle refusé.'); return false; }
  const { data, error } = await rpc<boolean>('wp_set_role', {
    p_room: roomId,
    p_actor_id: getParticipantId(),
    p_actor_secret: secret,
    p_target_id: participantId,
    p_role: role,
    p_perms: JSON.parse(JSON.stringify(permissions)),
  });
  if (error || data !== true) { console.error('Error updating role:', error || 'refusé'); return false; }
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
  if (error || data !== true) { console.error('Error kicking:', error || 'refusé'); return false; }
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

export async function leaveRoom(roomId: string): Promise<void> {
  const secret = getParticipantSecret(roomId);
  if (!secret) return;
  await rpc('wp_leave', { p_room: roomId, p_pid: getParticipantId(), p_secret: secret });
}

export async function deleteRoom(roomId: string, code?: string): Promise<void> {
  const secret = getHostSecret(roomId);
  if (!secret) { console.error('[watch-party] Pas de secret d’hôte.'); return; }
  await rpc('wp_delete_room', { p_room: roomId, p_host_secret: secret });
  clearRoomSecrets(roomId, code);
}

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
  const participantName = readScoped('watch_party_name') || 'Anonymous';
  const { data, error } = await supabase
    .from('watch_room_messages')
    .insert({ room_id: roomId, participant_id: participantId, participant_name: participantName, message_type: messageType, content, sticker_id: messageType === 'sticker' ? stickerId : null, reply_to_id: replyToId || null })
    .select().single();
  if (error) { console.error('Error sending message:', error); return null; }
  return data as ChatMessage;
}

export async function getRoomMessages(roomId: string, limit = 50): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('watch_room_messages').select('*').eq('room_id', roomId)
    .order('created_at', { ascending: true }).limit(limit);
  if (error) { console.error('Error fetching messages:', error); return []; }
  return (data || []) as ChatMessage[];
}

export async function sendReaction(roomId: string, emojiId: string): Promise<void> {
  const participantId = getParticipantId();
  const participantName = readScoped('watch_party_name') || 'Anonymous';
  await supabase.from('watch_room_reactions').insert({ room_id: roomId, participant_id: participantId, participant_name: participantName, emoji_id: emojiId });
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
  const channel = supabase.channel(`chat-${roomId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'watch_room_messages', filter: `room_id=eq.${roomId}` }, (payload) => { onMessage(payload.new as ChatMessage); })
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

export function subscribeToReactions(roomId: string, onReaction: (reaction: LiveReaction) => void) {
  const channel = supabase.channel(`reactions-${roomId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'watch_room_reactions', filter: `room_id=eq.${roomId}` }, (payload) => { onReaction(payload.new as LiveReaction); })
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
