import { useEffect, useRef, useState } from 'react';
import TgsSticker from './TgsSticker';

/**
 * Affiche un sticker d'après son URL, avec le bon élément selon l'extension :
 * - .tgs  -> TgsSticker (Lottie canvas, chargé à la demande)
 * - .webm -> <video> muet en boucle, lu seulement quand visible
 * - sinon -> <img> décodé en async
 *
 * Perf : content-visibility:auto laisse le navigateur sauter le décodage des
 * stickers hors écran dans la grille ; aucune animation ne tourne hors champ.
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
  const isTgs = /\.tgs(\?|$)/i.test(src);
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

  if (isTgs) return <TgsSticker src={src} size={size} alt={alt} />;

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

  return <img src={src} alt={alt} loading="lazy" decoding="async" style={{ ...box, objectFit: 'contain' }} />;
}
