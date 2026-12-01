import { useMemo } from 'react';
import NetflyPlayer, { type PlayerSource } from '@/components/player/NetflyPlayer';

interface ControlledVideoProps {
  src: string;
  videoRef: React.RefObject<HTMLVideoElement>;
  className?: string;
  muted?: boolean;
  title?: string;
}

/**
 * Lecteur de la salle Watch Party.
 *
 * Utilise le moteur du Netfly Player (meme hls.js, memes reprises sur coupure,
 * memes diagnostics) en mode "moteur seul" : la salle garde ses propres
 * controles synchronises (hote / spectateurs), le Player ne dessine que la
 * video, le chargement et les messages d'erreur.
 */
export default function ControlledVideo({ src, videoRef, className, title }: ControlledVideoProps) {
  const sources = useMemo<PlayerSource[]>(() => (src ? [{ url: src, label: 'Watch Party', kind: 'auto' }] : []), [src]);

  return (
    <div className={className}>
      <NetflyPlayer
        mode="inline"
        chrome={false}
        autoPlay={false}
        title={title || 'Watch Party'}
        sources={sources}
        videoRef={videoRef as React.MutableRefObject<HTMLVideoElement | null>}
      />
    </div>
  );
}
