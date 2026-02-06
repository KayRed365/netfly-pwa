import { useState, useEffect } from 'react';
import { X, Users, LogIn } from 'lucide-react';
import { joinRoom, WatchRoom } from '@/lib/watch-party';
import { toast } from 'sonner';

interface JoinRoomModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRoomJoined: (room: WatchRoom) => void;
  initialCode?: string;
}

export default function JoinRoomModal({
  isOpen,
  onClose,
  onRoomJoined,
  initialCode = '',
}: JoinRoomModalProps) {
  const [code, setCode] = useState(initialCode);
  const [participantName, setParticipantName] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  useEffect(() => {
    // Auto-fill from last session if available
    const lastSession = localStorage.getItem('watch_party_last_session');
    if (lastSession) {
      try {
        const { code: lastCode, name: lastName } = JSON.parse(lastSession);
        if (lastCode && !code) setCode(lastCode);
        if (lastName && !participantName) setParticipantName(lastName);
      } catch {
        // ignore
      }
    }
  }, []);

  const handleJoin = async () => {
    const cleanCode = code.trim();
    const cleanName = participantName.trim();

    if (!cleanCode) {
      toast.error('Veuillez entrer le code de la room');
      return;
    }
    if (!cleanName) {
      toast.error('Veuillez entrer votre pseudo');
      return;
    }

    setIsJoining(true);
    try {
      // Save session for next time - Auto-Rejoin feature
      localStorage.setItem('watch_party_last_session', JSON.stringify({
        code: cleanCode,
        name: cleanName
      }));

      const room = await joinRoom(cleanCode, cleanName);

      if (room) {
        toast.success('Vous avez rejoint la room !');
        onRoomJoined(room);
      } else {
        toast.error('Room introuvable. Vérifiez le code.');
      }
    } catch (error) {
      console.error('Join error:', error);
      toast.error('Erreur lors de la connexion. Vérifiez votre réseau.');
    } finally {
      setIsJoining(false);
    }
  };

  const handleCodeChange = (value: string) => {
    // Only allow alphanumeric, uppercase
    const cleaned = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    setCode(cleaned);
  };

  const handleClose = () => {
    // Don't clear state so easy to reopen and try again
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="glass-card relative mx-4 w-full max-w-md p-6 animate-scale-in">
        <button
          onClick={handleClose}
          className="absolute right-4 top-4 rounded-full p-2 text-muted-foreground hover:bg-glass-hover hover:text-foreground transition-colors"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/20">
            <Users className="h-6 w-6 text-primary" />
          </div>
          <div>
            <h2 className="text-xl font-bold">Rejoindre une Room</h2>
            <p className="text-sm text-muted-foreground">
              Entrez le code pour regarder ensemble
            </p>
          </div>
        </div>

        <div className="mb-4">
          <label className="mb-2 block text-sm font-medium">
            Code de la room
          </label>
          <input
            type="text"
            value={code}
            onChange={(e) => handleCodeChange(e.target.value)}
            placeholder="Ex: ABC123"
            className="search-input w-full text-center text-2xl tracking-[0.3em] font-bold"
            maxLength={6}
          />
        </div>

        <div className="mb-6">
          <label className="mb-2 block text-sm font-medium">
            Votre pseudo
          </label>
          <input
            type="text"
            value={participantName}
            onChange={(e) => setParticipantName(e.target.value)}
            placeholder="Ex: CinéFan"
            className="search-input w-full"
            maxLength={20}
          />
        </div>

        <button
          onClick={handleJoin}
          disabled={isJoining || !code.trim() || !participantName.trim()}
          className="glass-button w-full justify-center bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {isJoining ? (
            'Connexion...'
          ) : (
            <>
              <LogIn className="mr-2 h-4 w-4" />
              Rejoindre
            </>
          )}
        </button>
      </div>
    </div>
  );
}
