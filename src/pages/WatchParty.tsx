import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Users, Plus, LogIn, Sparkles, Share2, PlayCircle, RotateCcw, X } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import CreateRoomModal from '@/components/watch-party/CreateRoomModal';
import JoinRoomModal from '@/components/watch-party/JoinRoomModal';
import WatchPartyPlayer from '@/components/watch-party/WatchPartyPlayer';
import ContentSelectorModal from '@/components/watch-party/ContentSelectorModal';
import { WatchRoom } from '@/lib/watch-party';

const STEPS = [
  { icon: Sparkles, title: 'Choisissez', text: 'Un film ou une chaîne live' },
  { icon: Share2, title: 'Partagez', text: 'Envoyez le code à vos amis' },
  { icon: PlayCircle, title: 'Regardez', text: 'La lecture est synchronisée pour tous' },
];

export default function WatchParty() {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [showSelector, setShowSelector] = useState(false);
  const [pending, setPending] = useState<null | {
    mediaTitle: string;
    mediaUrl: string;
    mediaType: 'movie' | 'series' | 'live';
    coverUrl?: string;
  }>(null);
  const [activeRoom, setActiveRoom] = useState<WatchRoom | null>(null);
  const [resumeCode, setResumeCode] = useState<string | null>(null);
  const [prefill, setPrefill] = useState('');

  useEffect(() => {
    if (code) {
      setPrefill(code);
      setShowJoin(true);
      return;
    }
    const saved = localStorage.getItem('watchparty:lastRoomCode');
    if (saved) setResumeCode(saved);
  }, [code]);

  const onCreated = (room: WatchRoom) => {
    localStorage.setItem('watchparty:lastRoomCode', room.code);
    setResumeCode(room.code);
    setShowCreate(false);
    setPending(null);
    setActiveRoom(room);
  };

  const onJoined = (room: WatchRoom) => {
    localStorage.setItem('watchparty:lastRoomCode', room.code);
    setResumeCode(room.code);
    setShowJoin(false);
    setActiveRoom(room);
    window.history.replaceState(null, '', `/watch-party/${room.code}`);
  };

  if (activeRoom) {
    return (
      <WatchPartyPlayer
        room={activeRoom}
        streamUrl={activeRoom.media_url}
        onClose={() => {
          setActiveRoom(null);
          navigate('/watch-party');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <div className="pad-safe-top pb-20">
        {resumeCode && (
          <div className="page-x pt-6">
            <div className="glass mx-auto flex max-w-2xl flex-col gap-3 rounded-[18px] p-4 sm:flex-row sm:items-center sm:justify-between animate-fade-in-up">
              <p className="text-[var(--fs-body)]">
                <span className="font-semibold">Vous étiez dans une Watch Party</span>
                <span className="ml-2 glass-badge glass-gold">{resumeCode}</span>
              </p>
              <div className="flex gap-2">
                <button
                  className="glass-button !py-2 !text-sm"
                  onClick={() => {
                    setPrefill(resumeCode);
                    setShowJoin(true);
                  }}
                >
                  <RotateCcw className="h-4 w-4" strokeWidth={1.75} /> Reprendre
                </button>
                <button
                  className="glass-icon"
                  aria-label="Oublier cette salle"
                  onClick={() => {
                    localStorage.removeItem('watchparty:lastRoomCode');
                    setResumeCode(null);
                  }}
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="page-x pt-12 text-center">
          <span className="glass-icon mx-auto mb-5 !h-16 !w-16">
            <Users className="h-7 w-7 text-[var(--gold-bright)]" strokeWidth={1.6} />
          </span>
          <h1 className="hero-title animate-fade-in-up">Watch Party</h1>
          <p className="mx-auto mt-3 max-w-md text-[var(--fs-body)] text-white/65 animate-fade-in-up stagger-1">
            Regardez un film ou une chaîne live en même temps que vos amis, avec le chat et les réactions.
          </p>

          <div className="mt-8 flex flex-wrap justify-center gap-3 animate-fade-in-up stagger-2">
            <button onClick={() => setShowSelector(true)} className="glass-button-primary" style={{ padding: '12px 26px' }}>
              <Plus className="h-4 w-4" strokeWidth={2} /> Créer une salle
            </button>
            <button onClick={() => setShowJoin(true)} className="glass-button" style={{ padding: '12px 24px' }}>
              <LogIn className="h-4 w-4" strokeWidth={1.75} /> Rejoindre avec un code
            </button>
          </div>
        </div>

        <div className="page-x mx-auto mt-16 grid max-w-3xl gap-3 sm:grid-cols-3">
          {STEPS.map((step, i) => (
            <div
              key={step.title}
              className={`rounded-[18px] border border-white/[.08] bg-[#121212] p-5 text-center animate-fade-in-up stagger-${i + 1}`}
            >
              <span className="glass-icon mx-auto mb-3">
                <step.icon className="h-5 w-5 text-[var(--gold-bright)]" strokeWidth={1.7} />
              </span>
              <h4 className="font-semibold">{step.title}</h4>
              <p className="mt-1 text-[var(--fs-meta)] text-muted-foreground">{step.text}</p>
            </div>
          ))}
        </div>
      </div>

      <ContentSelectorModal
        isOpen={showSelector}
        onClose={() => setShowSelector(false)}
        onSelectContent={(content) => {
          setPending({
            mediaTitle: content.title,
            mediaUrl: content.mediaUrl,
            mediaType: content.mediaType,
            coverUrl: content.coverUrl,
          });
          setShowSelector(false);
          setShowCreate(true);
        }}
      />

      <CreateRoomModal
        isOpen={showCreate}
        onClose={() => {
          setShowCreate(false);
          setPending(null);
        }}
        onRoomCreated={onCreated}
        mediaTitle={pending?.mediaTitle || 'Sélectionnez un contenu'}
        mediaUrl={pending?.mediaUrl || ''}
        mediaType={pending?.mediaType || 'movie'}
        coverUrl={pending?.coverUrl}
      />

      <JoinRoomModal isOpen={showJoin} onClose={() => setShowJoin(false)} onRoomJoined={onJoined} initialCode={prefill} />
    </div>
  );
}
