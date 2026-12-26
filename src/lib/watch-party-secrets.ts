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
 *
 * Ils sont indexés par id de salle ET par code, car au moment de rejoindre on
 * ne connaît que le code.
 */

const PK = 'wp_secret_';
const HK = 'wp_host_secret_';
const PKC = 'wp_secret_code_';
const HKC = 'wp_host_secret_code_';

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

export function setParticipantSecret(roomId: string, secret: string | null, code?: string) {
  write(PK + roomId, secret);
  if (code) write(PKC + code.toUpperCase(), secret);
}

export function getParticipantSecretByCode(code: string): string | null {
  return read(PKC + code.toUpperCase());
}

export function getHostSecret(roomId: string): string | null {
  return read(HK + roomId);
}

export function setHostSecret(roomId: string, secret: string | null, code?: string) {
  write(HK + roomId, secret);
  if (code) write(HKC + code.toUpperCase(), secret);
}

/** P56 (P0-4) : vrai si ce navigateur DÉTIENT le secret d'hôte de la salle
 *  (créateur ou hôte qui a rejoint par le code). Indépendant du participant_id
 *  scopé par profil — un changement de profil ne doit JAMAIS retirer les
 *  commandes hôte (durée de salle) à qui possède le secret. */
export function hasHostSecret(roomId: string): boolean {
  return Boolean(read(HK + roomId));
}

export function clearRoomSecrets(roomId: string, code?: string) {
  write(PK + roomId, null);
  write(HK + roomId, null);
  if (code) {
    write(PKC + code.toUpperCase(), null);
    write(HKC + code.toUpperCase(), null);
  }
}
