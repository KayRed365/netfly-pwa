import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Users, Plus, LogIn, Sparkles, Share2, PlayCircle } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import CreateRoomModal from '@/components/watch-party/CreateRoomModal';
import JoinRoomModal from '@/components/watch-party/JoinRoomModal';
import WatchPartyPlayer from '@/components/watch-party/WatchPartyPlayer';
import ContentSelectorModal from '@/components/watch-party/ContentSelectorModal';
import { WatchRoom } from '@/lib/watch-party';

export default function WatchParty() {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [showContentSelector, setShowContentSelector] = useState(false);
  const [pendingMedia, setPendingMedia] = useState<null | {
    mediaTitle: string;
    mediaUrl: string;
    mediaType: 'movie' | 'series' | 'live';
    coverUrl?: string;
  }>(null);
  const [activeRoom, setActiveRoom] = useState<WatchRoom | null>(null);

  const [resumeCode, setResumeCode] = useState<string | null>(null);
  const [joinPrefillCode, setJoinPrefillCode] = useState('');

  // If code in URL, auto-open join modal
  useEffect(() => {
    if (code) {
      setJoinPrefillCode(code);
      setShowJoinModal(true);
      return;
    }

    // Session persistence (last joined room)
    const saved = localStorage.getItem('watchparty:lastRoomCode');
    if (saved) {
      setResumeCode(saved);
    }
  }, [code]);

  const handleRoomCreated = (room: WatchRoom) => {
    localStorage.setItem('watchparty:lastRoomCode', room.code);
    setResumeCode(room.code);
    setShowCreateModal(false);
    setPendingMedia(null);
    setActiveRoom(room);
  };

  const handleRoomJoined = (room: WatchRoom) => {
    localStorage.setItem('watchparty:lastRoomCode', room.code);
    setResumeCode(room.code);
    setShowJoinModal(false);
    setActiveRoom(room);
    // Update URL without navigation
    window.history.replaceState(null, '', `/watch-party/${room.code}`);
  };

  const handleClosePlayer = () => {
    setActiveRoom(null);
    navigate('/watch-party');
  };

  // If there's an active room, show the player
  if (activeRoom) {
    return <WatchPartyPlayer room={activeRoom} streamUrl={activeRoom.media_url} onClose={handleClosePlayer} />;
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      {resumeCode && (
        <div className="container mx-auto px-4 pt-20 md:px-8">
          <div className="glass-card p-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="text-sm">
              <span className="font-semibold">Vous &eacute;tiez dans une Watch Party.</span>{' '}
              <span className="text-muted-foreground">Code: {resumeCode}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                className="glass-button !py-2 !px-3 text-sm"
                onClick={() => {
                  setJoinPrefillCode(resumeCode);
                  setShowJoinModal(true);
                }}
              >
                Rejoindre
              </button>
              <button
                className="glass-button !py-2 !px-3 text-sm"
                onClick={() => {
                  localStorage.removeItem('watchparty:lastRoomCode');
                  setResumeCode(null);
                }}
              >
                Quitter
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="container mx-auto px-4 pt-24 pb-16 md:px-8">
        {/* Header */}
        <div className="mb-12 text-center">
          <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-primary/20">
            <Users className="h-8 w-8 text-primary" />
          </div>
          <h1 className="mb-3 text-3xl font-bold md:text-4xl">Watch Together</h1>
          <p className="mx-auto max-w-md text-muted-foreground">
            Regardez des films, s&eacute;ries et lives en synchronisation avec vos amis.
          </p>
        </div>

        {/* Actions */}
        <div className="mx-auto max-w-md space-y-4">
          <button
            onClick={() => setShowContentSelector(true)}
            className="glass-card w-full p-6 text-left transition-all hover:bg-glass-hover hover:scale-[1.02] group"
          >
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/20 group-hover:bg-primary/30 transition-colors">
                <Plus className="h-6 w-6 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold text-lg">Cr&eacute;er une Room</h3>
                <p className="text-sm text-muted-foreground">Choisissez un contenu, puis invitez vos amis</p>
              </div>
            </div>
          </button>

          <button
            onClick={() => setShowJoinModal(true)}
            className="glass-card w-full p-6 text-left transition-all hover:bg-glass-hover hover:scale-[1.02] group"
          >
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary/20 group-hover:bg-secondary/30 transition-colors">
                <LogIn className="h-6 w-6 text-secondary-foreground" />
              </div>
              <div>
                <h3 className="font-semibold text-lg">Rejoindre une Room</h3>
                <p className="text-sm text-muted-foreground">Entrez un code pour rejoindre vos amis</p>
              </div>
            </div>
          </button>
        </div>

        {/* How it works */}
        <div className="mx-auto mt-16 max-w-2xl">
          {/* Fix: Unicode escape for 'ça marche' */}
          <h2 className="mb-6 text-center text-xl font-semibold">Comment &ccedil;a marche ?</h2>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="glass-card p-4 text-center">
              <div className="mb-3 flex items-center justify-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/20">
                  <Sparkles className="h-5 w-5 text-primary" />
                </div>
              </div>
              <h4 className="font-medium">Choisissez</h4>
              <p className="text-sm text-muted-foreground">S&eacute;lectionnez un film, une s&eacute;rie ou un live</p>
            </div>
            <div className="glass-card p-4 text-center">
              <div className="mb-3 flex items-center justify-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/20">
                  <Share2 className="h-5 w-5 text-primary" />
                </div>
              </div>
              <h4 className="font-medium">Partagez</h4>
              {/* Fix: HTML Entity for 'à' */}
              <p className="text-sm text-muted-foreground">Envoyez le code &agrave; vos amis</p>
            </div>
            <div className="glass-card p-4 text-center">
              <div className="mb-3 flex items-center justify-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/20">
                  <PlayCircle className="h-5 w-5 text-primary" />
                </div>
              </div>
              <h4 className="font-medium">Regardez</h4>
              <p className="text-sm text-muted-foreground">La lecture est synchronis&eacute;e pour tous</p>
            </div>
          </div>
        </div>
      </div>

      {/* Content selection first */}
      <ContentSelectorModal
        isOpen={showContentSelector}
        onClose={() => setShowContentSelector(false)}
        onSelectContent={(content) => {
          setPendingMedia({
            mediaTitle: content.title,
            mediaUrl: content.mediaUrl,
            mediaType: content.mediaType,
            coverUrl: content.coverUrl,
          });
          setShowContentSelector(false);
          setShowCreateModal(true);
        }}
      />

      {/* Create room with selected media */}
      <CreateRoomModal
        isOpen={showCreateModal}
        onClose={() => {
          setShowCreateModal(false);
          setPendingMedia(null);
        }}
        onRoomCreated={handleRoomCreated}
        // Fix: Unicode escape for 'Sélectionnez' in JS string prop
        mediaTitle={pendingMedia?.mediaTitle || 'S\u00E9lectionnez un contenu'}
        mediaUrl={pendingMedia?.mediaUrl || ''}
        mediaType={pendingMedia?.mediaType || 'movie'}
        coverUrl={pendingMedia?.coverUrl}
      />

      <JoinRoomModal
        isOpen={showJoinModal}
        onClose={() => setShowJoinModal(false)}
        onRoomJoined={handleRoomJoined}
        initialCode={joinPrefillCode}
      />
    </div>
  );
}