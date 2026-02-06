import { X } from 'lucide-react';

interface EmojiReactionPickerProps {
  onSelect: (emojiId: string) => void;
  onClose: () => void;
}

// Live emoji reactions that float over the video
const LIVE_EMOJIS = [
  { id: 'heart', emoji: '❤️', label: 'Heart' },
  { id: 'fire', emoji: '🔥', label: 'Fire' },
  { id: 'laugh', emoji: '😂', label: 'Laugh' },
  { id: 'wow', emoji: '😮', label: 'Wow' },
  { id: 'clap', emoji: '👏', label: 'Clap' },
  { id: 'thumbsup', emoji: '👍', label: 'Like' },
  { id: 'sad', emoji: '😢', label: 'Sad' },
  { id: 'angry', emoji: '😡', label: 'Angry' },
  { id: 'love', emoji: '😍', label: 'Love' },
  { id: 'skull', emoji: '💀', label: 'Dead' },
  { id: 'hundred', emoji: '💯', label: '100' },
  { id: 'eyes', emoji: '👀', label: 'Eyes' },
];

export default function EmojiReactionPicker({ onSelect, onClose }: EmojiReactionPickerProps) {
  return (
    <div 
      className="absolute bottom-16 left-0 right-0 mx-3 rounded-xl overflow-hidden animate-scale-in z-[9999]"
      style={{
        background: 'rgba(28,28,30,0.95)',
        backdropFilter: 'blur(20px)',
        border: '1px solid rgba(255,255,255,0.1)',
        pointerEvents: 'auto',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-white/10">
        <span className="text-sm font-medium">Réaction Live</span>
        <button 
          onClick={onClose}
          className="p-1 rounded-full hover:bg-glass-hover transition-colors"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Info */}
      <div className="px-3 py-2 text-[10px] text-muted-foreground">
        Ces emojis s'affichent sur la vidéo pour tous les participants !
      </div>

      {/* Emojis Grid */}
      <div className="grid grid-cols-6 gap-2 p-3">
        {LIVE_EMOJIS.map((emoji) => (
          <button
            key={emoji.id}
            onClick={() => onSelect(emoji.id)}
            className="flex items-center justify-center p-2 rounded-lg hover:bg-glass-hover transition-all hover:scale-125 active:scale-90"
            title={emoji.label}
          >
            <span className="text-2xl">{emoji.emoji}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
