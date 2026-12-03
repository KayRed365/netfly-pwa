import { useEffect, useRef } from 'react';

/**
 * Sticker Telegram animé (.tgs = JSON Lottie compressé gzip).
 * lottie-web (build light, rendu canvas) et pako sont importés à la demande :
 * rien n'est ajouté au bundle tant qu'aucun sticker .tgs n'est affiché.
 * L'animation ne tourne que lorsque le sticker est visible.
 */

const jsonCache = new Map<string, Promise<unknown>>();

function loadTgs(url: string): Promise<unknown> {
  let p = jsonCache.get(url);
  if (!p) {
    p = (async () => {
      const [{ inflate }, res] = await Promise.all([import('pako'), fetch(url)]);
      if (!res.ok) throw new Error(`tgs ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      // Certains CDN renvoient déjà le JSON décompressé : on gère les deux cas.
      const text = buf[0] === 0x1f && buf[1] === 0x8b ? inflate(buf, { to: 'string' }) : new TextDecoder().decode(buf);
      return JSON.parse(text);
    })();
    p.catch(() => jsonCache.delete(url));
    jsonCache.set(url, p);
  }
  return p;
}

type Anim = { play: () => void; pause: () => void; destroy: () => void };

export default function TgsSticker({ src, size = 64, alt = 'sticker' }: { src: string; size?: number; alt?: string }) {
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    let anim: Anim | null = null;
    let visible = false;
    let started = false;
    let dead = false;

    const start = async () => {
      started = true;
      try {
        const [data, mod] = await Promise.all([loadTgs(src), import('lottie-web/build/player/lottie_light')]);
        if (dead || !el) return;
        const lottie = (mod as { default: { loadAnimation: (o: unknown) => Anim } }).default;
        anim = lottie.loadAnimation({
          container: el,
          renderer: 'canvas',
          loop: true,
          autoplay: visible,
          animationData: data,
          rendererSettings: { clearCanvas: true, progressiveLoad: true },
        });
      } catch {
        if (!dead && el) el.dataset.failed = '1';
      }
    };

    const io = new IntersectionObserver(
      ([e]) => {
        visible = e.isIntersecting;
        if (visible && !started) start();
        if (anim) (visible ? anim.play() : anim.pause());
      },
      { rootMargin: '80px', threshold: 0.01 }
    );
    io.observe(el);
    return () => {
      dead = true;
      io.disconnect();
      anim?.destroy();
    };
  }, [src]);

  return (
    <div
      ref={boxRef}
      role="img"
      aria-label={alt}
      className="tgs-sticker"
      style={{ width: size, height: size, contain: 'strict', contentVisibility: 'auto', containIntrinsicSize: `${size}px ${size}px` }}
    />
  );
}
