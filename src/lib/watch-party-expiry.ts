/**
 * Expiration d'une salle Watch Party.
 *
 * La base porte deux colonnes : `expiry_mode` ('timed' | 'indefinite') et
 * `expires_at`. En mode `indefinite`, `expires_at` est poussé à +100 ans et
 * n'est jamais vérifié : la salle reste ouverte tant que l'hôte ne la supprime
 * pas. En mode `timed`, `wp_join_room` refuse l'entrée passée l'échéance et
 * renvoie `reason: 'expired'`, ce qui permet d'afficher un message net au lieu
 * du flou « salle introuvable ou expirée ».
 */

import { supabase } from '@/integrations/supabase/client';
import { getHostSecret } from './watch-party-secrets';

export type ExpiryMode = 'timed' | 'indefinite';

export interface ExpiryPreset {
  label: string;
  minutes: number | null;
}

/** Durées proposées dans le menu. `null` = indéfiniment. */
export const EXPIRY_PRESETS: ExpiryPreset[] = [
  { label: '30 minutes', minutes: 30 },
  { label: '1 heure', minutes: 60 },
  { label: '2 heures', minutes: 120 },
  { label: '4 heures', minutes: 240 },
  { label: '12 heures', minutes: 720 },
  { label: '1 jour', minutes: 1440 },
  { label: '7 jours', minutes: 10080 },
  { label: 'Indéfiniment', minutes: null },
];

async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T | null> {
  const call = supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: T | null; error: unknown }>;
  const { data, error } = await call(fn, args);
  if (error) {
    console.error(`[watch-party] ${fn}:`, error);
    return null;
  }
  return data;
}

/**
 * Définit la durée de vie de la salle. `minutes = null` → indéfiniment.
 * Réservé à l'hôte : le secret d'hôte est vérifié côté serveur.
 *
 * P57 P0-4 (26/12, 4e signalement) — DEUX causes du « gris puis plus rien » :
 *  1. supabase.rpc n'a AUCUN timeout : un RPC qui pend laisse `busy=true`
 *     indéfiniment (boutons gris, jamais de retour). Désormais plafonné 12 s ;
 *  2. l'erreur RPC n'était pas exploitable en QA — log complet maintenant
 *     (message + code + détails) pour DevTools/Railway.
 */
export async function setRoomExpiry(roomId: string, minutes: number | null): Promise<boolean> {
  const secret = getHostSecret(roomId);
  if (!secret) {
    console.error('[watch-party] Pas de secret d’hôte : durée non modifiée.');
    return false;
  }
  console.log(`[wp_set_expiry] appel → { p_room: ${roomId.slice(0, 8)}…, p_minutes: ${minutes} }`);
  const t0 = Date.now();
  const call = supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
  const raced = await Promise.race([
    call('wp_set_expiry', { p_room: roomId, p_host_secret: secret, p_minutes: minutes }),
    new Promise<null>((res) => setTimeout(() => res(null), 12_000)),
  ]);
  if (raced === null) {
    console.error(`[wp_set_expiry] timeout après 12 s — la durée n'a PAS été changée (minutes=${minutes})`);
    return false;
  }
  const { data, error } = raced;
  if (error) {
    console.error('[watch-party] wp_set_expiry:', typeof error === 'object' ? JSON.stringify(error) : error);
    return false;
  }
  console.log(`[wp_set_expiry] 200 en ${Date.now() - t0}ms → returned:`, JSON.stringify(data));
  return !!data;
}

/** Millisecondes restantes, ou `null` si la salle n'expire pas. */
export function msRemaining(mode: ExpiryMode | undefined, expiresAt: string | undefined): number | null {
  if (!expiresAt || mode !== 'timed') return null;
  return new Date(expiresAt).getTime() - Date.now();
}

/** Formate un compte à rebours : `2 j 04:12`, `1:04:12`, `04:12`, `expirée`. */
export function formatCountdown(ms: number | null): string {
  if (ms === null) return 'Indéfiniment';
  if (ms <= 0) return 'Expirée';
  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d} j ${two(h)}:${two(m)}`;
  if (h > 0) return `${h}:${two(m)}:${two(s)}`;
  return `${two(m)}:${two(s)}`;
}

/** `true` si la salle a une échéance dépassée. */
export function isExpired(mode: ExpiryMode | undefined, expiresAt: string | undefined): boolean {
  const ms = msRemaining(mode, expiresAt);
  return ms !== null && ms <= 0;
}
