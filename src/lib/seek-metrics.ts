/**
 * Phase 4 (Bloc 5) — INSTRUMENTATION DU SEEK : métriques réelles, collecte
 * BORNÉE. Le pont lecteur (PlayerBridge) ne voit que les événements postés
 * par l'iframe Netfly Player (progress / seeked / skip-need / error) — la
 * position demandée n'est connue que pour les skips initiés côté PWA ; le
 * reste est mesuré honnêtement comme « saut observable » (écart > 1,5 s).
 *
 * Limitation assumée (documentée au rapport) : seek latency seeking→seeked
 * précise exigerait des événements dédiés du lecteur distant (Player-netfly) —
 * prévu pour la suite du Bloc 6 une fois la spécification SABR fournie.
 *
 * Budget : anneau mémoire 200 événements, envoi GROUPÉ (≥ 20 événements ou
 * 60 s ou pagehide) via sendBeacon → POST /api/v2/metrics/seek (anneau
 * serveur 500, sans base de données, rate-limit 20 POST/min/IP). AUCUN envoi
 * par événement vidéo : l'instrumentation ne doit jamais peser sur le réseau
 * ni sur les crédits Railway.
 */

export interface SeekMetric {
  kind: 'seek' | 'error' | 'ttff';
  /** Palier 0 SABR (Phase 5.4) — TTFF : chargement → première image (ms). */
  ttffMs?: number;
  /** Palier 0 SABR — demande seek → reprise de la lecture (ms). */
  latencyMs?: number;
  media: 'vod' | 'live';
  /** Position demandée (connue pour les skips PWA), en secondes. */
  requested?: number;
  /** Position obtenue (t du premier seeked/progress suivant), en secondes. */
  target?: number;
  /** |obtenu − demandé| (précision), en secondes. */
  deltaSec?: number;
  /** seeked/skip → première progression suivante (reprise), en ms. */
  resumeMs?: number;
  segments?: number;
  fetchErrors?: number;
  failed?: boolean;
  ts: number;
}

const MAX_RING = 200;
const FLUSH_BATCH = 20;
const FLUSH_EVERY_MS = 60_000;
const ENDPOINT = '/api/v2/metrics/seek';

const ring: SeekMetric[] = [];
let lastPos: number | null = null;
let pending: { requested: number | null; target: number | null; ts: number } | null = null;
// Dernier flush = chargement du module : le premier lot part après 60 s de
// session ou 20 événements — JAMAIS au premier tick (un flush immédiat sur
// lastFlush=0 aurait drainé chaque événement individuellement).
let lastFlush = Date.now();
let listenersBound = false;
// Tests uniquement : suspend le flush pour observer le plafond de l'anneau.
let flushEnabled = true;

function trim() {
  while (ring.length > MAX_RING) ring.shift();
}

function flush() {
  if (!ring.length) return;
  lastFlush = Date.now();
  const events = ring.splice(0, 50);
  try {
    const payload = JSON.stringify({ events });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' && typeof Blob !== 'undefined') {
      if (navigator.sendBeacon(ENDPOINT, new Blob([payload], { type: 'application/json' }))) return;
    }
    // Best-effort STRICT : une métrique jamais envoyée ne doit JAMAIS lever
    // (page en cours de fermeture, URL relative hors navigateur, réseau mort) —
    // la rejection est rattrapée, l'anneau a déjà borné la perte.
    void fetch(ENDPOINT, { method: 'POST', body: payload, keepalive: true, headers: { 'Content-Type': 'application/json' } })
      .catch(() => undefined);
  } catch {
    /* métriques best-effort : jamais d'erreur visible pour l'utilisateur */
  }
}

function maybeFlush() {
  if (!flushEnabled || !ring.length) return;
  if (ring.length >= FLUSH_BATCH || Date.now() - lastFlush > FLUSH_EVERY_MS) flush();
}

function bindOnce() {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;
  const onHide = () => { if (typeof document !== 'undefined' && document.visibilityState === 'hidden') flush(); };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', onHide);
}

/** Tick de progression du lecteur : clôt un seek en attente (reprise mesurée). */
export function seekOnProgress(t: number): void {
  bindOnce();
  const now = Date.now();
  if (pending && Number.isFinite(t)) {
    const p = pending;
    pending = null;
    const delta = p.requested !== null ? Math.abs(t - p.requested) : (lastPos !== null ? Math.abs(t - lastPos) : undefined);
    ring.push({
      kind: 'seek', media: 'vod',
      requested: p.requested ?? undefined,
      target: t,
      deltaSec: Number.isFinite(delta) ? delta : undefined,
      resumeMs: now - p.ts,
      // Palier 0 SABR (Phase 5.4) : le serveur agrège p50/p95 sur latencyMs —
      // ce champ n'était JAMAIS posé (p50/p95 null en /status depuis la Phase 4).
      latencyMs: now - p.ts,
      ts: p.ts,
    });
    trim();
  }
  lastPos = Number.isFinite(t) ? t : lastPos;
  maybeFlush();
}

/** Le lecteur signale un seek terminé : s'il ne vient pas d'un skip PWA,
 *  on ne l'enregistre que comme SAUT observable (écart > 1,5 s). */
export function seekOnSeeked(t: number): void {
  bindOnce();
  if (!Number.isFinite(t)) return;
  if (pending) { pending.target = t; return; }
  if (lastPos !== null && Math.abs(t - lastPos) > 1.5) {
    pending = { requested: null, target: t, ts: Date.now() };
  }
}

/** Palier 0 SABR (Phase 5.4) — `seek-start` du lecteur distant : l'INSTANT et
 *  la position exacte de la demande sont connus (événement `seeking` du
 *  <video> relayé par l'iframe). La précision seeking→seeked devient réelle
 *  (avant : « saut observable » estimé, limitation documentée du Bloc 5). */
export function seekOnSeekStart(t: number): void {
  bindOnce();
  if (!Number.isFinite(t)) return;
  pending = { requested: t, target: null, ts: Date.now() };
}

/** Palier 0 SABR — TTFF (time-to-first-frame) remonté par le lecteur. */
export function ttffOnFirstFrame(ms: number, media: 'vod' | 'live' = 'vod'): void {
  bindOnce();
  if (!Number.isFinite(ms) || ms < 0) return;
  ring.push({ kind: 'ttff', media, ttffMs: Math.round(ms), ts: Date.now() });
  trim();
  maybeFlush();
}

/** Skip initié côté PWA : la position DEMANDÉE est connue précisément. */
export function seekOnSkipRequested(d: number): void {
  bindOnce();
  if (!Number.isFinite(d) || d <= 0) return;
  pending = { requested: d, target: null, ts: Date.now() };
}

/** Erreur de lecture réelle (hors pause) : échec de reprise. */
export function seekOnError(segments?: number, fetchErrors?: number): void {
  bindOnce();
  const p = pending;
  pending = null;
  ring.push({
    kind: 'error', media: 'vod', failed: true,
    requested: p?.requested ?? undefined,
    target: p?.target ?? undefined,
    segments: Number.isFinite(segments) ? segments : undefined,
    fetchErrors: Number.isFinite(fetchErrors) ? fetchErrors : undefined,
    ts: Date.now(),
  });
  trim();
  maybeFlush();
}

/** Tests : réinitialise l'état module (jamais appelé en prod). */
export function _resetSeekMetrics(): void {
  ring.length = 0;
  lastPos = null;
  pending = null;
  lastFlush = Date.now();
  flushEnabled = true;
}

/** Tests : suspend le flush automatique (observation du plafond). */
export function _setFlushEnabled(v: boolean): void { flushEnabled = v; }

/** Tests : exécute le flush manuellement. */
export function _flushNow(): void { flush(); }

/** Tests : accès lecture à l'anneau. */
export function _ringSnapshot(): readonly SeekMetric[] { return ring; }
