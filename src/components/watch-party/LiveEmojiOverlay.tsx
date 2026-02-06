import { useEffect, useState, useRef } from 'react';
import { LiveReaction } from '@/lib/watch-party';

interface LiveEmojiOverlayProps {
  reactions: LiveReaction[];
}

const EMOJI_MAP: Record<string, string> = {
  heart: '❤️',
  fire: '🔥',
  laugh: '😂',
  wow: '😮',
  clap: '👏',
  thumbsup: '👍',
  sad: '😢',
  angry: '😡',
  love: '😍',
  skull: '💀',
  hundred: '💯',
  eyes: '👀',
};

interface FloatingEmoji {
  id: string;
  emoji: string;
  x: number;
  startTime: number;
}

export default function LiveEmojiOverlay({ reactions }: LiveEmojiOverlayProps) {
  const [floatingEmojis, setFloatingEmojis] = useState<FloatingEmoji[]>([]);
  // Track which reaction IDs we've already processed to avoid duplicates
  const processedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    // Only process NEW reactions that haven't been seen before
    const newReactions = reactions.filter(r => !processedIdsRef.current.has(r.id));
    
    if (newReactions.length === 0) return;

    // Mark these reactions as processed
    newReactions.forEach(r => processedIdsRef.current.add(r.id));

    // Add only the new reactions as floating emojis
    const newEmojis: FloatingEmoji[] = newReactions.map((reaction) => ({
      id: reaction.id,
      emoji: EMOJI_MAP[reaction.emoji_id] || '❤️',
      x: Math.random() * 80 + 10, // Random position 10-90%
      startTime: Date.now(),
    }));

    setFloatingEmojis((prev) => [...prev, ...newEmojis]);
  }, [reactions]);

  // Clean up old emojis and processed IDs
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      setFloatingEmojis((prev) => {
        const stillVisible = prev.filter((e) => now - e.startTime < 3000);
        
        // Clean up processed IDs for emojis that are no longer visible
        const visibleIds = new Set(stillVisible.map(e => e.id));
        processedIdsRef.current.forEach(id => {
          if (!visibleIds.has(id)) {
            // Keep ID in processed for a bit longer to prevent re-adding
          }
        });
        
        return stillVisible;
      });
    }, 500);

    return () => clearInterval(interval);
  }, []);

  // Periodically clean up very old processed IDs (older than 10 seconds)
  useEffect(() => {
    const cleanup = setInterval(() => {
      // Reset processed IDs periodically to prevent memory buildup
      // Only keep IDs that are still in floating emojis
      const currentIds = new Set(floatingEmojis.map(e => e.id));
      processedIdsRef.current = currentIds;
    }, 10000);

    return () => clearInterval(cleanup);
  }, [floatingEmojis]);

  if (floatingEmojis.length === 0) return null;

  return (
    <div className="fixed inset-0 pointer-events-none z-[100] overflow-hidden">
      {floatingEmojis.map((fe) => (
        <div
          key={fe.id}
          className="absolute animate-float-up"
          style={{
            left: `${fe.x}%`,
            bottom: '20%',
            fontSize: '3rem',
            animation: 'floatUp 3s ease-out forwards',
          }}
        >
          {fe.emoji}
        </div>
      ))}

      <style>{`
        @keyframes floatUp {
          0% {
            transform: translateY(0) scale(1);
            opacity: 1;
          }
          50% {
            transform: translateY(-30vh) scale(1.2);
            opacity: 1;
          }
          100% {
            transform: translateY(-60vh) scale(0.8);
            opacity: 0;
          }
        }
      `}</style>
    </div>
  );
}
