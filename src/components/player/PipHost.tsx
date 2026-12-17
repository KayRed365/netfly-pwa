import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import PlayerBridge from '@/components/player/PlayerBridge';
import { saveProgress } from '@/lib/api';
import { clampPipPos, defaultPos, exitPip, loadPipPos, savePipPos, usePipSession, type PipPos, type PipSession } from '@/lib/pip-store';

/**
 * CHANTIER 1 (QA réelle 2026-12-17) — HÔTE PiP GLOBAL, monté à la racine de
 * l'App HORS du routeur.
 *
 * La vignette de lecture flottante est rendue ICI : la navigation SPA (fiche →
 * explorer → fiche) ne démonte plus la lecture. Elle ne se ferme que par le
 * bouton « Fermer » explicite ou la fin de la vidéo (message `ended`).
 *
 * Deux modes pilotés par le MÊME composant PlayerBridge (aucun rechargement
 * d'iframe entre les deux — seules les classes/style changent) :
 *   - `float`    : vignette 320px draggable (pointer events), page derrière
 *                  scrollable (hôte pointer-transparent, pas de verrou body) ;
 *   - `expanded` : lecteur complet (plein overlay) — bouton PiP de la vignette.
 *
 * Limites navigateur documentées : changer d'onglet ou minimiser le navigateur
 * ne détruit PAS la session (l'audio continue) mais la vignette n'est plus
 * visible au-dessus des autres applications — seul le PiP natif OS (EXE/APK)
 * peut passer au-dessus des autres fenêtres.
 */

/** « S1 · É3 » si le titre/sous-titre désigne un épisode (miroir player-modal). */
function episodeLabel(...texts: Array<string | undefined>): string | undefined {
  for (const t of texts) {
    const m = (t || '').match(/S\s*(\d+)\s*[·.\-\s]*[EÉ]\s*(\d+)/i)
      || (t || '').match(/Saison\s*(\d+)\s*[·.\-\s]*[ÉE]pisode\s*(\d+)/i);
    if (m) return `S${Number(m[1])} · É${Number(m[2])}`;
  }
  return undefined;
}

const PIP_WIDTH = 320;

export default function PipHost() {
  const session = usePipSession();
  const [expanded, setExpanded] = useState(false);
  const [pos, setPos] = useState<PipPos | null>(null);
  const dragRef = useRef<{ id: number; startLeft: number; startTop: number; px: number; py: number; w: number; h: number } | null>(null);
  const dragStateRef = useRef(false);

  // Nouvelle session : position restaurée du localStorage (contrainte aux
  // bords), sinon haut-droite par défaut. F5 conserve donc l'endroit où
  // l'utilisateur a posé la vignette lors d'une session précédente.
  useLayoutEffect(() => {
    if (!session) {
      setPos(null);
      setExpanded(false);
      return;
    }
    const loaded = loadPipPos();
    setPos(loaded ? clampPipPos(loaded, PIP_WIDTH, 260) : defaultPos(PIP_WIDTH));
  }, [session?.createdAt]);

  // Fin de session (Fermer / fin de vidéo) : on repart du lecteur complet.
  useEffect(() => {
    if (!session) setExpanded(false);
  }, [session]);

  const onDragPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button,a,input,.pb-srcmenu,.pb-veil')) return;
    const el = e.currentTarget as HTMLElement;
    const box = el.getBoundingClientRect();
    dragRef.current = { id: e.pointerId, startLeft: box.left, startTop: box.top, px: e.clientX, py: e.clientY, w: box.width, h: box.height };
    dragStateRef.current = true;
    try { el.setPointerCapture(e.pointerId); } catch { /* capture refusée : le drag suivra quand même */ }
  }, []);

  const onDragPointerMove = useCallback((e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    setPos(clampPipPos({ left: d.startLeft + (e.clientX - d.px), top: d.startTop + (e.clientY - d.py) }, d.w, d.h));
  }, []);

  const onDragPointerUp = useCallback((e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragRef.current = null;
    dragStateRef.current = false;
    const el = e.currentTarget as HTMLElement;
    try { el.releasePointerCapture(e.pointerId); } catch { /* déjà relâché */ }
    setPos((p) => {
      if (p) savePipPos(p);
      return p;
    });
  }, []);

  // « Continuer à regarder » continue d'être alimenté pendant le PiP
  // (miroir du track() de player-modal, clé de reprise conservée).
  const onProgress = useCallback((t: number, d: number | null) => {
    const s = session;
    if (!s || !s.trackingKey || s.kind === 'live' || s.kind === 'trailer' || t < 5) return;
    const ep = episodeLabel(s.sub, s.title);
    saveProgress({
      type: ep ? 'series' : 'movie',
      url: s.trackingKey,
      title: s.title.replace(/\s*[·\-]\s*S\d+\s*[EÉ]\d+.*$/i, ''),
      cover: s.backdrop || s.poster || '',
      progress: 0,
      currentTime: t,
      duration: d,
      episodeInfo: ep,
    });
  }, [session]);

  if (!session) return null;

  // La largeur effective peut être contrainte par le viewport (CSS min()).
  const style: React.CSSProperties | undefined = pos && !expanded
    ? { left: Math.round(pos.left), top: Math.round(pos.top), right: 'auto' }
    : undefined;

  return (
    <PlayerBridge
      key={session.createdAt}
      sources={session.sources}
      title={session.title}
      sub={session.sub}
      kind={session.kind || 'movie'}
      startAt={session.startAt}
      description={session.description}
      poster={session.poster}
      onClose={() => exitPip()}
      onEnded={() => exitPip()}
      onProgress={onProgress}
      titleToken={session.titleToken}
      season={session.season}
      episode={session.episode}
      pipActive={!expanded}
      pipStyle={style}
      pipDrag={{ onPointerDown: onDragPointerDown, onPointerMove: onDragPointerMove, onPointerUp: onDragPointerUp }}
      onPipToggle={() => setExpanded((v) => !v)}
    />
  );
}
