/**
 * Jetons Watch Party.
 *
 * - `participant_secret` : prouve que ce navigateur est bien ce participant.
 *   Exigé par wp_set_role / wp_kick / wp_leave.
 * - `host_secret` : prouve que ce navigateur est l'hôte de la salle.
 *   Exigé par wp_delete_room.
 *
 * Les deux sont générés côté base et ne sont JAMAIS lisibles via l'API REST :
 * les tables watch_room_secrets / watch_participant_secrets ont RLS activé
 * sans aucune policy. Seules les fonctions SECURITY DEFINER y accèdent.
 */

const PK = 'wp_secret_';
const HK = 'wp_host_secret_';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* stockage indisponible (navigation privée) : on continue sans persister */
  }
}

export function getParticipantSecret(roomId: string): string | null {
  return read(PK + roomId);
}

export function setParticipantSecret(roomId: string, secret: string | null) {
  write(PK + roomId, secret);
}

export function getHostSecret(roomId: string): string | null {
  return read(HK + roomId);
}

export function setHostSecret(roomId: string, secret: string | null) {
  write(HK + roomId, secret);
}

export function clearRoomSecrets(roomId: string) {
  write(PK + roomId, null);
  write(HK + roomId, null);
}
