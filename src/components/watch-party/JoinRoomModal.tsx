import { useEffect, useState } from 'react';
import { X, LogIn, Loader2 } from 'lucide-react';
import { joinRoom, WatchRoom } from '@/lib/watch-party';
import { NfTimer } from '@/components/ui/netfly-icons';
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
  /** 'expired' quand la salle existe mais son minuteur est écoulé. */
  const [problem, setProblem] = useState<'none' | 'notfound' | 'expired'>('none');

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
    setProblem('none');
    try {
      localStorage.setItem('watch_party_last_session', JSON.stringify({ code: c, name: n }));
      const room = await joinRoom(c, n);
      if (room) onRoomJoined(room);
      else {
        setProblem('notfound');
        toast.error('Aucune salle avec ce code');
      }
    } catch (e) {
      if ((e as { code?: string })?.code === 'expired') {
        setProblem('expired');
        toast.error('Cette salle a expiré');
      } else {
        toast.error('Connexion impossible');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wp-modal" onClick={onClose}>
      <div className="wp-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="mb-5 flex items-center justify-between">
          <h3 className="text-lg font-semibold">Rejoindre une salle</h3>
          <button onClick={onClose} className="wp-tool" aria-label="Fermer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-3">
          <input
            className="wp-input wp-code-input"
            value={code}
            maxLength={8}
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setProblem('none');
            }}
            placeholder="CODE"
            autoFocus
          />
          <input
            className="wp-input !h-12"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void handleJoin()}
            placeholder="Ton pseudo"
          />

          {problem === 'expired' && (
            <div className="wp-join-problem expired">
              <NfTimer size={16} />
              <div>
                <strong>Cette salle a expiré.</strong>
                <span>
                  Son minuteur est écoulé. Demande à l'hôte de prolonger la durée, ou de créer une
                  nouvelle salle.
                </span>
              </div>
            </div>
          )}
          {problem === 'notfound' && (
            <div className="wp-join-problem">
              <div>
                <strong>Aucune salle avec ce code.</strong>
                <span>Vérifie le code, il compte 6 caractères.</span>
              </div>
            </div>
          )}

          <button className="glass-button gold !h-12" disabled={busy} onClick={() => void handleJoin()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
            Rejoindre
          </button>
        </div>
      </div>
    </div>
  );
}
