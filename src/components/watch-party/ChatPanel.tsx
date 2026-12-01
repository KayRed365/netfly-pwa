import { useEffect, useRef, useState, useCallback } from 'react';
import { Send, Smile, Sticker, ImagePlus, X, Loader2, Maximize2, Minimize2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { getParticipantId, type LiveReaction } from '@/lib/watch-party';
import { uploadChatImage } from '@/lib/watch-party-storage';
import EmojiReactionPicker from './EmojiReactionPicker';
import LiveEmojiOverlay from './LiveEmojiOverlay';
import VoiceChat from './VoiceChat';
import { STICKER_PACKS, stickerSrc } from './stickers';

interface ChatPanelProps {
  roomId: string;
  onReaction?: (reaction: LiveReaction) => void;
}

interface Msg {
  id: string;
  participant_id: string;
  participant_name: string;
  content: string | null;
  caption?: string | null;
  message_type: string;
  sticker_id: string | null;
  created_at: string;
}

const WIDTHS = [300, 380, 520];
const WIDTH_KEY = 'netfly_chat_width';

/**
 * Chat de la Watch Party, refait au thème Netfly.
 * - Redimensionnable : poignée à gauche (glisser) + bouton 3 tailles. La largeur
 *   est appliquée au panneau parent et mémorisée.
 * - Image + texte = un seul message (colonne caption).
 * - Stickers animés, réactions live, chat vocal intégré.
 */
export default function ChatPanel({ roomId, onReaction }: ChatPanelProps) {
  const me = getParticipantId();
  const [myName, setMyName] = useState('Moi');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [tray, setTray] = useState<'none' | 'sticker' | 'emoji'>('none');
  const [pack, setPack] = useState(STICKER_PACKS[0].id);
  const [liveReactions, setLiveReactions] = useState<LiveReaction[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [width, setWidth] = useState<number>(() => Number(localStorage.getItem(WIDTH_KEY)) || WIDTHS[0]);

  const rootRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Applique la largeur au panneau qui contient le chat (le parent fixe w-80).
  useEffect(() => {
    const panel = rootRef.current?.parentElement?.parentElement?.parentElement;
    if (panel) {
      panel.style.width = `min(${width}px, 100vw)`;
      panel.style.transition = 'width .28s cubic-bezier(.22,.9,.25,1), transform .3s';
    }
    localStorage.setItem(WIDTH_KEY, String(width));
  }, [width]);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const move = (ev: PointerEvent) => setWidth(Math.max(260, Math.min(720, startW + (startX - ev.clientX))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const cycleWidth = () => {
    const i = WIDTHS.findIndex((w) => w >= width);
    setWidth(WIDTHS[(i + 1) % WIDTHS.length]);
  };

  // Mon pseudo dans la salle
  useEffect(() => {
    supabase
      .from('watch_room_participants')
      .select('participant_name')
      .eq('room_id', roomId)
      .eq('participant_id', me)
      .maybeSingle()
      .then(({ data }) => data?.participant_name && setMyName(data.participant_name));
  }, [roomId, me]);

  // Messages : historique + temps réel
  useEffect(() => {
    let alive = true;
    supabase
      .from('watch_room_messages')
      .select('*')
      .eq('room_id', roomId)
      .order('created_at', { ascending: true })
      .limit(200)
      .then(({ data }) => alive && setMessages((data as Msg[]) || []));

    const ch = supabase
      .channel(`chat-${roomId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'watch_room_messages', filter: `room_id=eq.${roomId}` },
        ({ new: row }) =>
          setMessages((prev) => (prev.some((m) => m.id === (row as Msg).id) ? prev : [...prev, row as Msg]))
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'watch_room_reactions', filter: `room_id=eq.${roomId}` },
        ({ new: row }) => {
          const r = row as unknown as LiveReaction;
          setLiveReactions((p) => [...p, r]);
          onReaction?.(r);
        }
      )
      .subscribe();
    return () => {
      alive = false;
      supabase.removeChannel(ch);
    };
  }, [roomId, onReaction]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const insert = useCallback(
    async (row: Partial<Msg>) => {
      const { error } = await supabase.from('watch_room_messages').insert({
        room_id: roomId,
        participant_id: me,
        participant_name: myName,
        ...row,
      });
      if (error) throw error;
    },
    [roomId, me, myName]
  );

  const pickFile = (f?: File | null) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) return toast.error('Seules les images sont acceptées');
    if (f.size > 5 * 1024 * 1024) return toast.error('Image trop lourde (5 Mo max)');
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  const clearFile = () => {
    if (preview) URL.revokeObjectURL(preview);
    setFile(null);
    setPreview(null);
  };

  const submit = async () => {
    const value = text.trim();
    if (!value && !file) return;
    setSending(true);
    try {
      if (file) {
        const url = await uploadChatImage(roomId, file);
        // Image et légende partent ensemble, dans un seul message.
        await insert({ content: url, caption: value || null, message_type: 'image' });
        clearFile();
      } else {
        await insert({ content: value, message_type: 'text' });
      }
      setText('');
    } catch {
      toast.error("Message non envoyé");
    } finally {
      setSending(false);
    }
  };

  const sendSticker = async (code: string) => {
    setTray('none');
    try {
      await insert({ content: '', message_type: 'sticker', sticker_id: `noto:${code}` });
    } catch {
      toast.error('Sticker non envoyé');
    }
  };

  const sendLiveReaction = async (emojiId: string) => {
    setTray('none');
    await supabase.from('watch_room_reactions').insert({
      room_id: roomId,
      participant_id: me,
      participant_name: myName,
      emoji_id: emojiId,
    });
  };

  const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  return (
    <div ref={rootRef} className="wp-chat relative">
      <div className="wp-resize" onPointerDown={startResize} title="Glisser pour redimensionner" />
      <LiveEmojiOverlay reactions={liveReactions} />

      <VoiceChat roomId={roomId} myName={myName} />

      <div className="flex items-center justify-end px-2 pt-1">
        <button onClick={cycleWidth} className="wp-tool !h-8 !w-8" title="Changer la taille du chat">
          {width >= WIDTHS[2] ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      </div>

      <div className="wp-msgs">
        {messages.length === 0 && (
          <p className="m-auto text-center text-[13px] text-white/40">Aucun message. Lance la discussion.</p>
        )}
        {messages.map((m, i) => {
          const mine = m.participant_id === me;
          const showAuthor = !mine && messages[i - 1]?.participant_id !== m.participant_id;
          if (m.message_type === 'sticker') {
            const src = stickerSrc(m.sticker_id);
            return (
              <div key={m.id} className={`wp-bubble sticker ${mine ? 'me' : 'them'}`}>
                {showAuthor && <div className="wp-author">{m.participant_name}</div>}
                {src ? <img src={src} alt="sticker" loading="lazy" /> : <span>Sticker</span>}
              </div>
            );
          }
          if (m.message_type === 'image') {
            return (
              <div key={m.id} className={`wp-bubble media ${mine ? 'me' : 'them'}`}>
                {showAuthor && <div className="wp-author px-2 pt-1">{m.participant_name}</div>}
                <a href={m.content || '#'} target="_blank" rel="noreferrer">
                  <img src={m.content || ''} alt="" loading="lazy" />
                </a>
                {m.caption && <div className="cap">{m.caption}</div>}
                <div className="wp-time px-2">{time(m.created_at)}</div>
              </div>
            );
          }
          return (
            <div key={m.id} className={`wp-bubble ${mine ? 'me' : 'them'}`}>
              {showAuthor && <div className="wp-author">{m.participant_name}</div>}
              {m.content}
              <div className="wp-time">{time(m.created_at)}</div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {tray === 'sticker' && (
        <div className="wp-tray">
          <div className="mb-2 flex gap-1.5">
            {STICKER_PACKS.map((p) => (
              <button key={p.id} onClick={() => setPack(p.id)} className={`filter-button !py-1 !text-xs ${pack === p.id ? 'active' : ''}`}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="wp-sticker-grid">
            {STICKER_PACKS.find((p) => p.id === pack)!.codes.map((c) => (
              <button key={c} onClick={() => sendSticker(c)}>
                <img src={stickerSrc(`noto:${c}`)!} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        </div>
      )}
      {tray === 'emoji' && (
        <EmojiReactionPicker onSelect={sendLiveReaction} onClose={() => setTray('none')} />
      )}

      <div className="wp-composer">
        {preview && (
          <div className="relative mb-2 inline-block animate-scale-in">
            <img src={preview} alt="" className="h-20 rounded-xl border border-white/10 object-cover" />
            <button onClick={clearFile} className="glass-icon absolute -right-2 -top-2 !h-6 !w-6" aria-label="Retirer l'image">
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
        <div className="flex items-center gap-1">
          <button className={`wp-tool ${tray === 'emoji' ? 'on' : ''}`} onClick={() => setTray(tray === 'emoji' ? 'none' : 'emoji')} title="Réaction live">
            <Smile className="h-[18px] w-[18px]" />
          </button>
          <button className={`wp-tool ${tray === 'sticker' ? 'on' : ''}`} onClick={() => setTray(tray === 'sticker' ? 'none' : 'sticker')} title="Stickers">
            <Sticker className="h-[18px] w-[18px]" />
          </button>
          <button className="wp-tool" onClick={() => fileRef.current?.click()} title="Image">
            <ImagePlus className="h-[18px] w-[18px]" />
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => pickFile(e.target.files?.[0])} />
          <input
            className="wp-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), submit())}
            onPaste={(e) => pickFile(e.clipboardData.files?.[0])}
            placeholder={file ? 'Ajoute une légende...' : 'Message...'}
          />
          <button className="wp-tool wp-send" onClick={submit} disabled={sending} title="Envoyer">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
