import { useState } from 'react';
import { X, Users, Copy, Check, Loader2, Play } from 'lucide-react';
import { createRoom, WatchRoom } from '@/lib/watch-party';
import { toast } from 'sonner';

interface CreateRoomModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRoomCreated: (room: WatchRoom) => void;
  mediaTitle: string;
  mediaUrl: string;
  mediaType: 'movie' | 'series' | 'live';
  coverUrl?: string;
}

export default function CreateRoomModal({
  isOpen,
  onClose,
  onRoomCreated,
  mediaTitle,
  mediaUrl,
  mediaType,
  coverUrl,
}: CreateRoomModalProps) {
  const [hostName, setHostName] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('watch_party_last_session') || '{}').name || '';
    } catch {
      return '';
    }
  });
  const [isCreating, setIsCreating] = useState(false);
  const [createdRoom, setCreatedRoom] = useState<WatchRoom | null>(null);
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleCreate = async () => {
    const name = hostName.trim();
    if (!name) return toast.error('Choisis un pseudo');
    setIsCreating(true);
    const room = await createRoom(name, mediaTitle, mediaUrl, mediaType, coverUrl);
    setIsCreating(false);
    if (!room) return toast.error('Impossible de créer la salle');
    localStorage.setItem('watch_party_last_session', JSON.stringify({ code: room.code, name }));
    setCreatedRoom(room);
  };

  const copy = async () => {
    if (!createdRoom) return;
    await navigator.clipboard.writeText(createdRoom.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="wp-modal" onClick={onClose}>
      <div className="wp-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="relative h-28 overflow-hidden">
          {coverUrl && <img src={coverUrl} alt="" className="h-full w-full object-cover opacity-50 blur-[2px] scale-110" />}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0c0c0c] to-transparent" />
          <button onClick={onClose} className="glass-icon absolute right-3 top-3 !h-9 !w-9" aria-label="Fermer">
            <X className="h-4 w-4" />
          </button>
          <div className="absolute bottom-3 left-5 right-5">
            <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-[var(--gold-bright)]">Watch Party</p>
            <h2 className="line-clamp-1 text-lg font-bold">{mediaTitle || 'Nouvelle salle'}</h2>
          </div>
        </div>

        <div className="space-y-4 p-5">
          {!createdRoom ? (
            <>
              <label className="block text-[13px] text-white/60">
                Ton pseudo
                <input
                  autoFocus
                  className="wp-field mt-1.5"
                  value={hostName}
                  maxLength={24}
                  onChange={(e) => setHostName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
                  placeholder="Ex. Ming"
                />
              </label>
              <button onClick={handleCreate} disabled={isCreating} className="glass-button-primary h-12 w-full">
                {isCreating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}
                Créer la salle
              </button>
            </>
          ) : (
            <div className="animate-scale-in space-y-4 text-center">
              <p className="text-[13px] text-white/60">Partage ce code avec tes amis</p>
              <button onClick={copy} className="glass w-full rounded-2xl py-4 transition-transform active:scale-[.98]">
                <span className="text-gold-gradient block text-3xl font-bold tracking-[.35em]" style={{ background: 'var(--gradient-gold)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
                  {createdRoom.code}
                </span>
                <span className="mt-1 inline-flex items-center gap-1.5 text-xs text-white/50">
                  {copied ? <Check className="h-3.5 w-3.5 text-[var(--live-green)]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copié' : 'Appuie pour copier'}
                </span>
              </button>
              <button onClick={() => onRoomCreated(createdRoom)} className="glass-button-primary h-12 w-full">
                <Play className="h-4 w-4 fill-current" /> Entrer dans la salle
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
