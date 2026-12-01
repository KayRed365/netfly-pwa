import { useEffect, useState } from 'react';
import { X, LogIn, Loader2 } from 'lucide-react';
import { joinRoom, WatchRoom } from '@/lib/watch-party';
import { toast } from 'sonner';

interface JoinRoomModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRoomJoined: (room: WatchRoom) => void;
  initialCode?: string;
}

export default function JoinRoomModal({ isOpen, onClose, onRoomJoined, initialCode = '' }: JoinRoomModalProps) {
  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      const last = JSON.parse(localStorage.getItem('watch_party_last_session') || '{}');
      if (last.name) setName((n) => n || last.name);
      if (last.code && !initialCode) setCode((c) => c || last.code);
    } catch {
      // ignore
    }
  }, [initialCode]);

  if (!isOpen) return null;

  const handleJoin = async () => {
    const c = code.trim().toUpperCase();
    const n = name.trim();
    if (c.length < 4) return toast.error('Entre le code de la salle');
    if (!n) return toast.error('Choisis un pseudo');
    setBusy(true);
    try {
      localStorage.setItem('watch_party_last_session', JSON.stringify({ code: c, name: n }));
      const room = await joinRoom(c, n);
      if (room) onRoomJoined(room);
      else toast.error('Salle introuvable ou expirée');
    } catch {
      toast.error('Impossible de rejoindre la salle');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wp-modal" onClick={onClose}>
      <div className="wp-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 pt-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-[var(--gold-bright)]">Watch Party</p>
            <h2 className="text-lg font-bold">Rejoindre une salle</h2>
          </div>
          <button onClick={onClose} className="glass-icon !h-9 !w-9" aria-label="Fermer">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-4 p-5">
          <input
            autoFocus
            className="wp-field wp-code"
            value={code}
            maxLength={6}
            onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase())}
            placeholder="CODE"
            aria-label="Code de la salle"
          />
          <label className="block text-[13px] text-white/60">
            Ton pseudo
            <input
              className="wp-field mt-1.5"
              value={name}
              maxLength={24}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleJoin()}
              placeholder="Ex. Ming"
            />
          </label>
          <button onClick={handleJoin} disabled={busy} className="glass-button-primary h-12 w-full">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
            Rejoindre
          </button>
        </div>
      </div>
    </div>
  );
}
