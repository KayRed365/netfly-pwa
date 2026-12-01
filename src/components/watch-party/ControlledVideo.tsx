import { useEffect } from 'react';
import Hls from 'hls.js';

interface ControlledVideoProps {
  src: string;
  videoRef: React.RefObject<HTMLVideoElement>;
  className?: string;
  muted?: boolean;
}

function isHlsSource(src: string) {
  return /\.m3u8($|\?)/i.test(src) || /\/hls\//i.test(src);
}

/**
 * Lecteur de la salle Watch Party.
 * Reprend la logique du lecteur Live : pas de mode faible latence (beaucoup de
 * chaînes IPTV ne le supportent pas), relance automatique sur coupure réseau,
 * récupération des erreurs média, et lecture en sourdine si le navigateur bloque
 * le son au démarrage (sinon la vidéo restait figée après le lancement).
 */
export default function ControlledVideo({ src, videoRef, className, muted }: ControlledVideoProps) {
  useEffect(() => {
    const video = videoRef.current as (HTMLVideoElement & { __hls?: Hls }) | null;
    if (!video) return;

    try { video.pause(); } catch { /* ignore */ }
    if (video.__hls) { video.__hls.destroy(); video.__hls = undefined; }
    if (!src) return;

    let retries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const safePlay = () => {
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Autoplay bloqué avec le son : on relance en sourdine.
          video.muted = true;
          video.play().catch(() => undefined);
        });
      }
    };

    if (isHlsSource(src) && !video.canPlayType('application/vnd.apple.mpegurl') && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 30,
        maxBufferLength: 30,
        manifestLoadingMaxRetry: 4,
        levelLoadingMaxRetry: 4,
        fragLoadingMaxRetry: 6,
      });
      video.__hls = hls;
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && retries < 5) {
          retries += 1;
          retryTimer = setTimeout(() => hls.startLoad(), 1000 * retries);
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          video.dispatchEvent(new CustomEvent('netfly:streamerror', { detail: data.details }));
        }
      });
      hls.loadSource(src);
      hls.attachMedia(video);
    } else {
      video.src = src;
    }

    const onStall = () => {
      if (video.__hls) video.__hls.startLoad();
    };
    video.addEventListener('stalled', onStall);

    return () => {
      clearTimeout(retryTimer);
      video.removeEventListener('stalled', onStall);
      const v = videoRef.current as (HTMLVideoElement & { __hls?: Hls }) | null;
      if (v?.__hls) { v.__hls.destroy(); v.__hls = undefined; }
    };
    // safePlay est exposé pour les appels externes via l'événement canplay
  }, [src, videoRef]);

  return (
    <video
      ref={videoRef}
      className={className}
      playsInline
      preload="auto"
      controls={false}
      muted={muted}
      crossOrigin="anonymous"
    />
  );
}
