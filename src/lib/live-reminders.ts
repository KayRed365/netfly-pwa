import { readScopedJson, writeScopedJson, removeScoped } from './profile-storage';

/**
 * Phase 3.1 (Bloc D) — Rappels de programmes Live.
 * « Mon émission commence dans X min » : l'utilisateur pose une cloche sur un
 * programme de la timeline « À suivre » de la fiche /live/<slug> ; l'app ouverte
 * lève un toast à l'approche (fenêtre de 5 min). Stockage scoped par profil
 * (même mécanique que les favoris Live — effacé au changement de profil).
 * Périmètre honnête : rappel IN-APP (PWA ouverte), pas de serveur push.
 */

const KEY = 'liveReminders';
export const REMINDER_WINDOW_MIN = 5;

export interface LiveReminder {
  /** id EPG de la chaîne (ex. « TF1.fr »). */
  epgId: string;
  /** Nom de la chaîne (affiché dans le toast). */
  channelName: string;
  /** Slug de la fiche (le toast renvoie vers /live/<slug>?play=1). */
  slug: string;
  /** Titre du programme rappelé. */
  title: string;
  /** Début du programme (epoch s). */
  start: number;
  /** Posé à (epoch ms) — dédoublonnage et purge. */
  at: number;
}

export function readLiveReminders(): LiveReminder[] {
  const v = readScopedJson<LiveReminder[]>(KEY, []);
  return Array.isArray(v) ? v : [];
}

/** Posé/annulé : true si le rappel est maintenant actif. Clé = epgId+start. */
export function toggleLiveReminder(r: Omit<LiveReminder, 'at'>): boolean {
  const cur = readLiveReminders();
  const k = (x: LiveReminder) => `${x.epgId}:${x.start}`;
  const key = k(r as LiveReminder);
  const exists = cur.some((x) => k(x) === key);
  if (exists) {
    writeScopedJson(KEY, cur.filter((x) => k(x) !== key));
    return false;
  }
  writeScopedJson(KEY, [...cur, { ...r, at: Date.now() }].slice(-60));
  return true;
}

export function isReminderSet(epgId: string, start: number): boolean {
  return readLiveReminders().some((x) => x.epgId === epgId && x.start === start);
}

export function removeLiveReminder(epgId: string, start: number): void {
  writeScopedJson(KEY, readLiveReminders().filter((x) => !(x.epgId === epgId && x.start === start)));
}

export function clearLiveReminders(): void {
  removeScoped(KEY);
}

/**
 * Rappels DUS : programme commencé depuis moins de 2 min (pour ne pas rater
 * le début si le tick est retardé) ou qui démarre dans la fenêtre de
 * REMINDER_WINDOW_MIN minutes. Pur — testé par vitest.
 */
export function dueLiveReminders(reminders: LiveReminder[], nowSec: number): LiveReminder[] {
  return reminders.filter((r) => {
    const inMin = (r.start - nowSec) / 60;
    return inMin <= REMINDER_WINDOW_MIN && inMin >= -2;
  });
}

/** Purge silencieuse : on ne garde que les programmes à venir et ceux
 * commencés depuis moins de 2 h (fenêtre de rattrapage du toast). */
export function pruneLiveReminders(reminders: LiveReminder[], nowSec: number): LiveReminder[] {
  return reminders.filter((r) => r.start > nowSec - 2 * 3600);
}

/** « commence dans 12 min » / « commence dans 1 h 05 » — pur, testé. */
export function reminderInLabel(start: number, nowSec: number): string {
  const min = Math.round((start - nowSec) / 60);
  if (min <= 0) return 'commence maintenant';
  if (min < 60) return `commence dans ${min} min`;
  return `commence dans ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}
