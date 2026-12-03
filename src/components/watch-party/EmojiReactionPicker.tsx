import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { stickerUrl } from './stickers';

interface EmojiReactionPickerProps {
  onSelect: (emojiId: string) => void;
  onClose: () => void;
}

/**
 * Réactions live qui flottent au-dessus de la vidéo.
 * `code` est le point de code Noto : la vignette du sélecteur est l'emoji
 * ANIMÉ Noto (même rendu que ce qui s'affichera sur la vidéo), pas l'emoji
 * système plat qui variait d'un appareil à l'autre.
 */
export const LIVE_EMOJIS = [
  { id: 'heart', code: '2764_fe0f', label: 'Cœur' },
  { id: 'fire', code: '1f525', label: 'Feu' },
  { id: 'laugh', code: '1f602', label: 'Rire' },
  { id: 'wow', code: '1f62e', label: 'Wow' },
  { id: 'clap', code: '1f44f', label: 'Bravo' },
  { id: 'thumbsup', code: '1f44d', label: "J'aime" },
  { id: 'sad', code: '1f622', label: 'Triste' },
  { id: 'angry', code: '1f621', label: 'En colère' },
  { id: 'love', code: '1f60d', label: 'Adore' },
  { id: 'skull', code: '1f480', label: 'Mort de rire' },
  { id: 'hundred', code: '1f4af', label: '100' },
  { id: 'eyes', code: '1f440', label: 'Yeux' },
];

export default function EmojiReactionPicker({ onSelect, onClose }: EmojiReactionPickerProps) {
  const ref = useRef<HTMLDivElement>(null);

  // Echap ferme, clic en dehors ferme.
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', key);
    // délai 0 pour ne pas intercepter le clic qui vient d'ouvrir le tray
    const t = setTimeout(() => window.addEventListener('pointerdown', down), 0);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('pointerdown', down);
      clearTimeout(t);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="wp-tray wp-tray-emoji" onClick={(e) => e.stopPropagation()}>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[13px] font-medium text-white/90">Réaction live</span>
        <button onClick={onClose} className="wp-tool !h-7 !w-7" aria-label="Fermer">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <p className="mb-2 text-[11px] text-white/45">Visible par tous sur la vidéo.</p>
      <div className="wp-emoji-grid">
        {LIVE_EMOJIS.map((e) => (
          <button key={e.id} onClick={() => onSelect(e.id)} title={e.label} aria-label={e.label}>
            <img
              src={stickerUrl(e.code)}
              alt=""
              loading="lazy"
              decoding="async"
              width={36}
              height={36}
            />
          </button>
        ))}
      </div>
    </div>
  );
}
