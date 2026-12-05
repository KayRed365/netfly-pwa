import { createElement, useEffect, useRef, useState } from 'react';
import { loadTLottieElement } from '@/lib/tlottie-cdn';

/**
 * Sticker Telegram animé (.tgs = JSON Lottie compressé gzip).
 *
 * Rendu principal : tlottie via son Web Component <tlottie-player>. Parsing et
 * rendu dans un Web Worker + OffscreenCanvas, gzip décompressé dans le worker,
 * pause automatique hors écran. Aucun React tiers n'est chargé (pas de
 * « Invalid hook call »).
 *
 * Repli : si le CDN, le worker ou le WASM échoue (CSP, hors ligne, navigateur
 * ancien), ou si l'élément émet `error`, on retombe sur lottie_light + pako.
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

function boxStyle(size: number) {
  return {
    width: size,
    height: size,
    contain: 'strict' as const,
    contentVisibility: 'auto' as const,
    containIntrinsicSize: `${size}px ${size}px`,
  };
}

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

  return <div ref={boxRef} role="img" aria-label={alt} className="tgs-sticker" style={boxStyle(size)} />;
}

/* ---------- Composant exporté ---------- */

// Une seule bascule pour la session : si tlottie casse une fois, on ne
// réessaie pas sticker par sticker.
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
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(tlottieBroken);
  const hostRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (failed) return;
    let alive = true;
    loadTLottieElement()
      .then(() => { if (alive) setReady(true); })
      .catch(() => { tlottieBroken = true; if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [failed]);

  // L'élément émet `error` si le worker/WASM/la source échoue.
  useEffect(() => {
    const el = hostRef.current;
    if (!el || !ready) return;
    const onErr = () => { tlottieBroken = true; setFailed(true); };
    el.addEventListener('error', onErr);
    return () => el.removeEventListener('error', onErr);
  }, [ready, src]);

  if (failed) return <LegacyTgs src={src} size={size} alt={alt} />;
  if (!ready) return <div className="tgs-sticker" style={boxStyle(size)} role="img" aria-label={alt} />;

  return (
    <div className="tgs-sticker" style={boxStyle(size)} role="img" aria-label={alt}>
      {createElement('tlottie-player', {
        key: src,
        ref: (n: HTMLElement | null) => { hostRef.current = n; },
        src,
        loop: '',
        autoplay: '',
        class: 'tlottie-player',
        style: { display: 'block', width: size, height: size },
      })}
    </div>
  );
}
