import { useEffect, useRef, useState } from 'react';
import TgsSticker from './TgsSticker';
import { useCachedSticker } from '@/lib/sticker-blobs';
import { stickerKind } from '@/lib/sticker-kind';

/**
 * Affiche un sticker d'après son URL, avec le bon élément selon l'extension :
 * - .tgs  -> TgsSticker (tlottie en Web Worker, repli lottie_light)
 * - .webm -> <video> muet en boucle, lu seulement quand visible
 * - sinon -> <img> décodé en async
 *
 * Cache : chaque fichier est gardé en Blob dans IndexedDB ; après le premier
 * affichage il est servi depuis une URL blob: locale, sans réseau.
 * Le type est déterminé sur l'URL d'origine (une URL blob: n'a pas d'extension).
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
  const kind = stickerKind(src);
  const isTgs = kind === 'tgs';
  const isVideo = kind === 'video';
  const local = useCachedSticker(src);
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

  if (isTgs) return <TgsSticker src={local} size={size} alt={alt} />;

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
        src={local}
        muted
        loop
        playsInline
        preload={visible ? 'auto' : 'metadata'}
        style={{ ...box, objectFit: 'contain' }}
        aria-label={alt}
      />
    );
  }

  return <img src={local} alt={alt} loading="lazy" decoding="async" style={{ ...box, objectFit: 'contain' }} />;
}
