import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

export interface LightboxSource {
  src: string;
  caption?: string;
}

interface LightboxProps {
  items: LightboxSource[];
  index: number;
  /** Position de la vignette cliquée : l'image zoome depuis cet endroit. */
  origin?: DOMRect | null;
  onClose: () => void;
  onIndexChange: (index: number) => void;
}

/**
 * Visionneuse plein écran. L'ouverture est une animation FLIP : on mesure la
 * position finale de l'image, puis on la ramène sur la vignette d'origine avant
 * de laisser le navigateur l'animer. Pas de saut, pas de recalcul de mise en page.
 */
export default function Lightbox({ items, index, origin, onClose, onIndexChange }: LightboxProps) {
  const imgRef = useRef<HTMLImageElement>(null);
  const [ready, setReady] = useState(false);

  const go = useCallback(
    (delta: number) => {
      const next = (index + delta + items.length) % items.length;
      onIndexChange(next);
    },
    [index, items.length, onIndexChange]
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowRight') go(1);
      if (event.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [go, onClose]);

  useLayoutEffect(() => {
    const node = imgRef.current;
    if (!node || ready) return;
    if (!origin || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setReady(true);
      return;
    }

    const target = node.getBoundingClientRect();
    if (!target.width || !target.height) {
      setReady(true);
      return;
    }

    const scaleX = origin.width / target.width;
    const scaleY = origin.height / target.height;
    const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
    const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);

    node.style.transformOrigin = 'center center';
    node.style.transform = `translate(${dx}px, ${dy}px) scale(${scaleX}, ${scaleY})`;
    node.style.transition = 'none';

    requestAnimationFrame(() => {
      node.style.transition = 'transform .34s cubic-bezier(.22,.9,.25,1)';
      node.style.transform = 'translate(0, 0) scale(1)';
      setReady(true);
    });
  }, [origin, ready]);

  const current = items[index];
  if (!current) return null;

  return (
    <div className="lightbox" onClick={onClose} role="dialog" aria-modal="true">
      <button onClick={onClose} className="glass-icon absolute right-4 top-4 z-10" aria-label="Fermer">
        <X className="h-5 w-5" strokeWidth={1.75} />
      </button>

      {items.length > 1 && (
        <>
          <button
            onClick={(event) => { event.stopPropagation(); go(-1); }}
            className="glass-icon absolute left-3 top-1/2 z-10 -translate-y-1/2"
            aria-label="Image précédente"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={1.75} />
          </button>
          <button
            onClick={(event) => { event.stopPropagation(); go(1); }}
            className="glass-icon absolute right-3 top-1/2 z-10 -translate-y-1/2"
            aria-label="Image suivante"
          >
            <ChevronRight className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </>
      )}

      <figure className="flex max-h-full flex-col items-center gap-3" onClick={(event) => event.stopPropagation()}>
        <img ref={imgRef} src={current.src} alt={current.caption || ''} className="lightbox-img" decoding="async" />
        <figcaption className="flex items-center gap-3 text-[var(--fs-meta)] text-white/60">
          {current.caption && <span>{current.caption}</span>}
          {items.length > 1 && <span className="glass-badge">{index + 1} / {items.length}</span>}
        </figcaption>
      </figure>
    </div>
  );
}
