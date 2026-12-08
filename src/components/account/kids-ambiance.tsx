import { useEffect } from 'react';
import { useProfile } from '@/hooks/use-profile';
import '@/styles/kids.css';

let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  try {
    ctx ||= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch { return null; }
}

/** Son court synthétisé : aucun fichier réseau, aucune lecture automatique. */
function ping(kind: 'click' | 'transition') {
  const a = audio();
  if (!a) return;
  const now = a.currentTime;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = kind === 'click' ? 'sine' : 'triangle';
  osc.frequency.setValueAtTime(kind === 'click' ? 520 : 420, now);
  osc.frequency.exponentialRampToValueAtTime(kind === 'click' ? 720 : 660, now + (kind === 'click' ? .055 : .16));
  gain.gain.setValueAtTime(.0001, now);
  gain.gain.exponentialRampToValueAtTime(kind === 'click' ? .035 : .045, now + .008);
  gain.gain.exponentialRampToValueAtTime(.0001, now + (kind === 'click' ? .08 : .2));
  osc.connect(gain).connect(a.destination);
  osc.start(now); osc.stop(now + (kind === 'click' ? .085 : .21));
}

/** Ambiance visuelle et sonore du profil Enfant. */
export default function KidsAmbiance() {
  const { isKid } = useProfile();
  useEffect(() => {
    const root = document.documentElement;
    if (isKid) root.setAttribute('data-kids', '1');
    else root.removeAttribute('data-kids');
    if (!isKid) return () => root.removeAttribute('data-kids');

    // Les sons ne démarrent qu'après un geste utilisateur, conformément aux
    // règles des navigateurs. On ignore champs, sliders et clics secondaires.
    const onPointer = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const t = ev.target as HTMLElement | null;
      if (!t?.closest('button,a,[role="button"],[role="tab"],[role="gridcell"]')) return;
      if (t.closest('input,textarea,select,[role="slider"]')) return;
      ping('click');
    };
    const onNav = () => ping('transition');
    document.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('popstate', onNav);
    return () => {
      root.removeAttribute('data-kids');
      document.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('popstate', onNav);
    };
  }, [isKid]);
  return null;
}
