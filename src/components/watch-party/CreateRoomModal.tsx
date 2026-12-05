import { useState } from 'react';
import { X, Users, Copy, Check, Loader2, Play, Link2 } from 'lucide-react';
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

const TYPE_LABEL: Record<CreateRoomModalProps['mediaType'], string> = {
  movie: 'Film',
  series: 'Série',
  live: 'Direct',
};

/**
 * Pop-up « Créer une Watch Party ».
 * Disposition reprise de la première version (commit bebb899) : contenu en
 * haut, pseudo en bas, puis UN seul champ de code partageable.
 */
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
  const [copied, setCopied] = useState<'none' | 'code' | 'link'>('none');

  if (!isOpen) return null;

  const close = () => {
    setCreatedRoom(null);
    setCopied('none');
    onClose();
  };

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

  const copy = async (what: 'code' | 'link') => {
    if (!createdRoom) return;
    const value = what === 'code' ? createdRoom.code : `${window.location.origin}/watch-party/${createdRoom.code}`;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      setTimeout(() => setCopied('none'), 1800);
    } catch {
      toast.error('Copie impossible');
    }
  };

  return (
    <div className="wp-modal" onClick={close}>
      <div className="wp-sheet wp-create" onClick={(e) => e.stopPropagation()}>
        <div className="wp-create-head">
          <span className="wp-create-ico"><Users className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <h2>Watch Party</h2>
            <p>{createdRoom ? 'Partage ce code avec tes amis' : 'Regarder ensemble, en même temps'}</p>
          </div>
          <button onClick={close} className="wp-tool" aria-label="Fermer"><X className="h-4 w-4" /></button>
        </div>

        <div className="wp-create-media">
          {coverUrl ? <img src={coverUrl} alt="" /> : <span className="wp-create-media-ph"><Play className="h-5 w-5" /></span>}
          <div className="min-w-0">
            <strong>{mediaTitle || 'Nouvelle salle'}</strong>
            <small>{TYPE_LABEL[mediaType]}</small>
          </div>
        </div>

        {!createdRoom ? (
          <div className="wp-create-form">
            <label htmlFor="wp-host-name">Ton pseudo</label>
            <input
              id="wp-host-name"
              autoFocus
              className="wp-input"
              value={hostName}
              maxLength={24}
              onChange={(e) => setHostName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleCreate()}
              placeholder="Ex. Ming"
            />
            <button onClick={() => void handleCreate()} disabled={isCreating || !hostName.trim()} className="glass-button-primary wp-create-cta">
              {isCreating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}
              Créer la salle
            </button>
          </div>
        ) : (
          <div className="wp-create-form animate-scale-in">
            <label>Code de la salle</label>
            <button type="button" className="wp-input wp-code-input readonly" onClick={() => void copy('code')} title="Copier le code">
              {createdRoom.code}
            </button>
            <div className="wp-create-row">
              <button className="glass-button" onClick={() => void copy('code')}>
                {copied === 'code' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied === 'code' ? 'Copié' : 'Copier le code'}
              </button>
              <button className="glass-button" onClick={() => void copy('link')}>
                {copied === 'link' ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
                {copied === 'link' ? 'Lien copié' : "Lien d'invitation"}
              </button>
            </div>
            <button onClick={() => onRoomCreated(createdRoom)} className="glass-button-primary wp-create-cta">
              <Play className="h-4 w-4 fill-current" /> Entrer dans la salle
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
