import { useEffect } from 'react';
import Hls from 'hls.js';

interface ControlledVideoProps {
  src: string;
  videoRef: React.RefObject<HTMLVideoElement>;
  className?: string;
  muted?: boolean;
}

function isHlsSource(src: string) {
  return /\.m3u8($|\?)/i.test(src);
}

export default function ControlledVideo({ src, videoRef, className, muted }: ControlledVideoProps) {
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    // Reset current source
    try {
      video.pause();
    } catch {
      // ignore
    }

    // Clean previous HLS instance (stored on element)
    const anyVideo = video as HTMLVideoElement & { __hls?: Hls };
    if (anyVideo.__hls) {
      anyVideo.__hls.destroy();
      anyVideo.__hls = undefined;
    }

    if (!src) return;

    if (isHlsSource(src)) {
      // Safari (and some browsers) can play HLS natively
      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = src;
        return;
      }

      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
        });
        anyVideo.__hls = hls;
        hls.loadSource(src);
        hls.attachMedia(video);
        return;
      }

      // Unsupported HLS
      video.removeAttribute('src');
      video.load();
      return;
    }

    // MP4/WebM/etc
    video.src = src;

    return () => {
      const v = videoRef.current as (HTMLVideoElement & { __hls?: Hls }) | null;
      if (v?.__hls) {
        v.__hls.destroy();
        v.__hls = undefined;
      }
    };
  }, [src, videoRef]);

  return (
    <video
      ref={videoRef}
      className={className}
      playsInline
      preload="metadata"
      controls={false}
      muted={muted}
    />
  );
}
