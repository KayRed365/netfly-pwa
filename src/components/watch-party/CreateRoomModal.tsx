import { useState } from 'react';
import { X, Users, Copy, Check } from 'lucide-react';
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
  const [hostName, setHostName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createdRoom, setCreatedRoom] = useState<WatchRoom | null>(null);
  const [copied, setCopied] = useState(false);

  const handleCreate = async () => {
    if (!hostName.trim()) {
      toast.error('Veuillez entrer votre pseudo');
      return;
    }

    setIsCreating(true);
    const room = await createRoom(
      hostName.trim(),
      mediaTitle,
      mediaUrl,
      mediaType,
      coverUrl
    );

    if (room) {
      setCreatedRoom(room);
      toast.success('Room créée !');
    } else {
      toast.error('Erreur lors de la création');
    }
    setIsCreating(false);
  };

  const handleCopyCode = async () => {
    if (!createdRoom) return;
    
    await navigator.clipboard.writeText(createdRoom.code);
    setCopied(true);
    toast.success('Code copié !');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCopyLink = async () => {
    if (!createdRoom) return;
    
    const link = `${window.location.origin}/watch-party/${createdRoom.code}`;
    await navigator.clipboard.writeText(link);
    toast.success('Lien copié !');
  };

  const handleStart = () => {
    if (createdRoom) {
      onRoomCreated(createdRoom);
    }
  };

  const handleClose = () => {
    setCreatedRoom(null);
    setHostName('');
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
            <h2 className="text-xl font-bold">Watch Together</h2>
            <p className="text-sm text-muted-foreground">
              {createdRoom ? 'Partagez ce code' : 'Créer une room'}
            </p>
          </div>
        </div>

        {!createdRoom ? (
          <>
            <div className="mb-4">
              <label className="mb-2 block text-sm font-medium">
                Contenu à regarder
              </label>
              <div className="glass-card !p-3 flex items-center gap-3">
                {coverUrl && (
                  <img
                    src={coverUrl}
                    alt={mediaTitle}
                    className="h-16 w-12 rounded object-cover"
                  />
                )}
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{mediaTitle}</p>
                  <p className="text-xs text-muted-foreground capitalize">
                    {mediaType === 'series' ? 'Série' : mediaType === 'movie' ? 'Film' : 'Live'}
                  </p>
                </div>
              </div>
            </div>

            <div className="mb-6">
              <label className="mb-2 block text-sm font-medium">
                Votre pseudo
              </label>
              <input
                type="text"
                value={hostName}
                onChange={(e) => setHostName(e.target.value)}
                placeholder="Ex: MovieFan42"
                className="search-input w-full"
                maxLength={20}
              />
            </div>

            <button
              onClick={handleCreate}
              disabled={isCreating || !hostName.trim()}
              className="glass-button w-full justify-center bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {isCreating ? 'Création...' : 'Créer la Room'}
            </button>
          </>
        ) : (
          <>
            <div className="mb-6 text-center">
              <p className="mb-3 text-sm text-muted-foreground">
                Code de la room
              </p>
              <div className="flex items-center justify-center gap-2">
                <span className="text-4xl font-bold tracking-[0.5em] text-primary">
                  {createdRoom.code}
                </span>
                <button
                  onClick={handleCopyCode}
                  className="glass-button !p-2"
                  title="Copier le code"
                >
                  {copied ? (
                    <Check className="h-5 w-5 text-green-500" />
                  ) : (
                    <Copy className="h-5 w-5" />
                  )}
                </button>
              </div>
            </div>

            <div className="mb-6 space-y-3">
              <button
                onClick={handleCopyLink}
                className="glass-button w-full justify-center"
              >
                <Copy className="mr-2 h-4 w-4" />
                Copier le lien d'invitation
              </button>
            </div>

            <button
              onClick={handleStart}
              className="glass-button w-full justify-center bg-primary text-primary-foreground hover:bg-primary/90"
            >
              Lancer le visionnage
            </button>
          </>
        )}
      </div>
    </div>
  );
}
