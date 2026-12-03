import { useEffect, useRef, useState } from 'react';

/**
 * Affiche un sticker d'après son URL, en choisissant le bon élément selon
 * l'extension : <video> muet en boucle pour un webm, <img> décodé en async
 * pour webp/png/gif. Les .tgs (Lottie) ne passent jamais par ici : ils sont
 * écartés en amont par stickers-api, donc aucun sticker cassé à l'écran.
 *
 * Perf : `content-visibility:auto` laisse le navigateur sauter le décodage et
 * l'animation des stickers hors écran dans la grille, ce qui supprime le lag
 * à l'ouverture du tray. Les webm ne sont lus que lorsqu'ils deviennent
 * visibles (IntersectionObserver), jamais tous en même temps.
 */
export default function StickerImage({
  src,
  size = 64,
  alt = 'sticker',
}: {
  src: string;
  size?: number;
  alt?: string;
}) {
  const isVideo = /\.webm(\?|$)/i.test(src);
  const vidRef = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!isVideo) return;
    const el = vidRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        setVisible(e.isIntersecting);
        if (e.isIntersecting) el.play().catch(() => {});
        else el.pause();
      },
      { threshold: 0.1 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [isVideo]);

  const box = {
    width: size,
    height: size,
    contentVisibility: 'auto' as const,
    containIntrinsicSize: `${size}px ${size}px`,
  };

  if (isVideo) {
    return (
      <video
        ref={vidRef}
        src={src}
        muted
        loop
        playsInline
        preload={visible ? 'auto' : 'metadata'}
        style={{ ...box, objectFit: 'contain' }}
        aria-label={alt}
      />
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      style={{ ...box, objectFit: 'contain' }}
    />
  );
}
