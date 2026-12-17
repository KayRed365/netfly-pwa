/**
 * CHANTIER 1 (QA réelle 2026-12-17) — STORE PiP GLOBAL.
 *
 * Le repli web du PiP vivait DANS le PlayerBridge de la page : la navigation
 * SPA démontait la fiche (et donc la vignette). Désormais la session de
 * lecture en PiP vit dans un store module-level, rendu par un hôte monté à la
 * racine de l'App (PipHost) — HORS du routeur. La navigation entre fiche,
 * liste et explorer ne détruit plus la vignette.
 *
 * La fenêtre PiP ne se ferme que par :
 *   - le bouton « Fermer » explicite ;
 *   - la fin de la vidéo (message `ended` du Player).
 *
 * Limites navigateur documentées (rapport QA) : changer d'onglet ou minimiser
 * le navigateur ne détruit PAS la session (l'audio continue), mais la vignette
 * n'est plus visible au-dessus des autres applications — seul le PiP natif
 * OS (EXE/APK) peut passer au-dessus des autres fenêtres.
 */
import { useSyncExternalStore } from 'react';

export interface PipSession {
  /** Sources ordonnées (la source choisie d'abord). */
  sources: Array<{ url: string; label?: string; lang?: string; quality?: string }>;
  title: string;
  sub?: string;
  kind?: 'movie' | 'episode' | 'live' | 'trailer';
  /** Reprise : position au moment du basculement en PiP. */
  startAt: number;
  description?: string;
  poster?: string;
  /** Image paysage (16:9) pour « Continuer à regarder ». */
  backdrop?: string;
  /** Jeton nf_ de la fiche — Skip/sous-titres côté Player. */
  titleToken?: string;
  /** Clé de reprise « Continuer à regarder » (path /t/nf_…). */
  trackingKey?: string;
  season?: number;
  episode?: number;
  /** Instant de création (anti-doublon). */
  createdAt: number;
}

let session: PipSession | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Ouvre la vignette flottante (remplace une session existante). */
export function enterPip(s: Omit<PipSession, 'createdAt'>): void {
  session = { ...s, createdAt: Date.now() };
  emit();
}

/** Ferme la vignette (bouton « Fermer » ou fin de la vidéo). */
export function exitPip(): void {
  session = null;
  emit();
}

/** Snapshot courant (référence stable tant que la session ne change pas). */
export function pipSession(): PipSession | null {
  return session;
}

/** Hook React : réagit aux entrées/sorties de PiP. */
export function usePipSession(): PipSession | null {
  return useSyncExternalStore(subscribe, pipSession, () => null);
}

/* --------------------------- position persistée --------------------------- */

const POS_KEY = 'netfly_pip_pos_v1';

export interface PipPos {
  left: number;
  top: number;
}

/** Position par défaut : en haut à droite, SOUS la navbar (~64px) pour ne
 * pas intercepter les clics des boutons d'en-tête (bug réel détecté par
 * l'E2E : la vignette à top:20 recouvrait « Rechercher »). */
export function defaultPos(width = 320): PipPos {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  return { left: Math.max(8, vw - width - 20), top: 84 };
}

export function loadPipPos(): PipPos | null {
  try {
    const raw = localStorage.getItem(POS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as PipPos;
    if (typeof p?.left !== 'number' || typeof p?.top !== 'number') return null;
    return p;
  } catch {
    return null;
  }
}

export function savePipPos(p: PipPos): void {
  try {
    localStorage.setItem(POS_KEY, JSON.stringify({ left: Math.round(p.left), top: Math.round(p.top) }));
  } catch {
    /* localStorage indisponible : la position ne sera pas persistée */
  }
}

/** Contrainte aux bords du viewport : la vignette reste ENTIÈREMENT visible
 * (8px de marge). L'ancien clamp « 72px visibles » laissait une dragée pousser
 * la vignette à 140px hors écran — le bouton ▼ devenait inclicable
 * (bug réel détecté par l'E2E : « element is outside of the viewport »). */
export function clampPipPos(p: PipPos, width: number, height: number): PipPos {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.min(Math.max(p.left, 8), Math.max(8, vw - width - 8));
  const top = Math.min(Math.max(p.top, 8), Math.max(8, vh - height - 8));
  return { left, top };
}
