import { useEffect, useRef, useState } from 'react';
import { loadTLottieReact, type ReactAdapter } from '@/lib/tlottie-cdn';

/**
 * Sticker Telegram animé (.tgs = JSON Lottie compressé gzip).
 *
 * Rendu principal : tlottie. Le parsing et le rendu tournent dans un pool de
 * Web Workers qui dessinent dans un OffscreenCanvas, donc le thread principal
 * ne bloque jamais, même avec 30 stickers animés dans la grille. La
 * décompression gzip du .tgs se fait dans le worker avec DecompressionStream
 * natif (pas de pako). Le moteur est chargé depuis le CDN à la demande : tant
 * qu'aucun .tgs n'est affiché, rien n'est téléchargé.
 *
 * Repli : si le CDN, le worker ou le WASM échoue (CSP, hors ligne, navigateur
 * ancien), on retombe sur lottie_light + pako sur le thread principal.
 */

/* ---------- Repli : lottie_light + pako ---------- */

const jsonCache = new Map<string, Promise<unknown>>();

function loadTgs(url: string): Promise<unknown> {
  let p = jsonCache.get(url);
  if (!p) {
    p = (async () => {
      const [{ inflate }, res] = await Promise.all([import('pako'), fetch(url)]);
      if (!res.ok) throw new Error(`tgs ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      // Certains CDN renvoient déjà le JSON décompressé : on gère les deux cas.
      const text =
        buf[0] === 0x1f && buf[1] === 0x8b
          ? inflate(buf, { to: 'string' })
          : new TextDecoder().decode(buf);
      return JSON.parse(text);
    })();
    p.catch(() => jsonCache.delete(url));
    jsonCache.set(url, p);
  }
  return p;
}

type Anim = { play: () => void; pause: () => void; destroy: () => void };

function LegacyTgs({ src, size, alt }: { src: string; size: number; alt: string }) {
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
        const [data, mod] = await Promise.all([
          loadTgs(src),
          import('lottie-web/build/player/lottie_light'),
        ]);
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
      style={{
        width: size,
        height: size,
        contain: 'strict',
        contentVisibility: 'auto',
        containIntrinsicSize: `${size}px ${size}px`,
      }}
    />
  );
}

/* ---------- Composant exporté ---------- */

// Une seule bascule pour toute la session : si tlottie casse une fois (CDN
// injoignable, CSP, WASM refusé), on ne réessaie pas sticker par sticker.
let tlottieBroken = false;

export default function TgsSticker({
  src,
  size = 64,
  alt = 'sticker',
}: {
  src: string;
  size?: number;
  alt?: string;
}) {
  const [adapter, setAdapter] = useState<ReactAdapter | null>(null);
  const [failed, setFailed] = useState(tlottieBroken);

  useEffect(() => {
    if (failed) return;
    let alive = true;
    loadTLottieReact()
      .then((mod) => { if (alive) setAdapter(mod); })
      .catch(() => { tlottieBroken = true; if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [failed]);

  if (failed) return <LegacyTgs src={src} size={size} alt={alt} />;

  const box = {
    width: size,
    height: size,
    contain: 'strict' as const,
    contentVisibility: 'auto' as const,
    containIntrinsicSize: `${size}px ${size}px`,
  };

  if (!adapter) return <div className="tgs-sticker" style={box} role="img" aria-label={alt} />;

  const Player = adapter.LottiePlayer;
  return (
    <div className="tgs-sticker" style={box} role="img" aria-label={alt}>
      <Player
        src={src}
        loop
        autoplay
        className="tlottie-player"
        style={{ width: size, height: size }}
        onError={() => { tlottieBroken = true; setFailed(true); }}
      />
    </div>
  );
}
