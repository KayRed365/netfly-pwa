import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { LiveReaction } from '@/lib/watch-party';
import { stickerUrl } from './stickers';
import { LIVE_EMOJIS } from './EmojiReactionPicker';

interface LiveEmojiOverlayProps {
  reactions: LiveReaction[];
}

/** id de réaction → point de code Noto (source unique : LIVE_EMOJIS). */
const CODE_BY_ID: Record<string, string> = Object.fromEntries(
  LIVE_EMOJIS.map((e) => [e.id, e.code])
);

interface FloatingEmoji {
  id: string;
  code: string;
  x: number;
  drift: number;
  scale: number;
  startTime: number;
}

const LIFE_MS = 3000;
/** Plafond dur : au-delà, les plus anciens sont retirés. Empêche qu'une
 *  rafale de réactions fasse monter des centaines de nœuds animés. */
const MAX_ON_SCREEN = 24;

/**
 * Réactions qui remontent au-dessus de la vidéo.
 *
 * L'ancienne version lançait deux setInterval (500 ms et 10 s) qui appelaient
 * setState en permanence, même sans emoji à l'écran : l'overlay se re-rendait
 * en boucle, d'où le lag quand la section emojis était ouverte. Ici :
 * - aucun timer quand rien n'est affiché ;
 * - un seul setTimeout, calé sur la prochaine expiration ;
 * - l'animation est 100 % CSS en transform/opacity (composée par le GPU).
 */
export default function LiveEmojiOverlay({ reactions }: LiveEmojiOverlayProps) {
  const [items, setItems] = useState<FloatingEmoji[]>([]);
  const seen = useRef<Set<string>>(new Set());

  // Ajoute uniquement les réactions jamais vues.
  useEffect(() => {
    const fresh = reactions.filter((r) => !seen.current.has(r.id));
    if (!fresh.length) return;
    fresh.forEach((r) => seen.current.add(r.id));
    // La liste des ids déjà vus ne doit pas grandir indéfiniment.
    if (seen.current.size > 500) {
      seen.current = new Set(Array.from(seen.current).slice(-200));
    }
    const now = Date.now();
    const add: FloatingEmoji[] = fresh.map((r) => ({
      id: r.id,
      code: CODE_BY_ID[r.emoji_id] || '2764_fe0f',
      x: Math.random() * 76 + 12,
      drift: Math.random() * 60 - 30,
      scale: 0.85 + Math.random() * 0.4,
      startTime: now,
    }));
    setItems((prev) => [...prev, ...add].slice(-MAX_ON_SCREEN));
  }, [reactions]);

  // Purge : un seul timer, déclenché à l'expiration du plus ancien emoji.
  useEffect(() => {
    if (!items.length) return;
    const oldest = Math.min(...items.map((e) => e.startTime));
    const wait = Math.max(0, oldest + LIFE_MS - Date.now()) + 16;
    const t = setTimeout(() => {
      const now = Date.now();
      setItems((prev) => prev.filter((e) => now - e.startTime < LIFE_MS));
    }, wait);
    return () => clearTimeout(t);
  }, [items]);

  if (!items.length) return null;

  return (
    <div className="wp-emoji-overlay" aria-hidden="true">
      {items.map((e) => {
        const style = {
          left: `${e.x}%`,
          '--drift': `${e.drift}px`,
          '--s': e.scale,
        } as CSSProperties;
        return (
          <img
            key={e.id}
            src={stickerUrl(e.code)}
            alt=""
            decoding="async"
            width={44}
            height={44}
            style={style}
          />
        );
      })}
    </div>
  );
}
