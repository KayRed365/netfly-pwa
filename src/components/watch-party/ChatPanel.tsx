import { useEffect, useRef, useState, useCallback, useMemo, Fragment } from 'react';
import { Send, Smile, Sticker, ImagePlus, X, Loader2, Maximize2, Minimize2, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { getParticipantId, type LiveReaction } from '@/lib/watch-party';
import { uploadChatImage } from '@/lib/watch-party-storage';
import { fetchPack, TELEGRAM_PACKS, type RemoteSticker } from '@/lib/stickers-api';
import EmojiReactionPicker from './EmojiReactionPicker';
import LiveEmojiOverlay from './LiveEmojiOverlay';
import VoiceChat from './VoiceChat';
import StickerImage from './StickerImage';
import { STICKER_PACKS, stickerSrc, stickerUrl } from './stickers';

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
/** Deux messages du même auteur à moins de 5 min forment un groupe. */
const GROUP_MS = 5 * 60 * 1000;

type TgState = { status: 'idle' | 'loading' | 'ready' | 'empty'; items: RemoteSticker[] };

const URL_RE = /(https?:\/\/[^\s]+)/g;
function linkify(text: string) {
  return text.split(URL_RE).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="wp-link">
        {part}
      </a>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    )
  );
}

function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Aujourd'hui";
  if (d.toDateString() === y.toDateString()) return 'Hier';
  return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
}

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

const initial = (name: string) => (name.trim()[0] || '?').toUpperCase();

/**
 * Chat de la Watch Party, nouvelle DA Netfly (verre sombre + or).
 * - Messages groupés par auteur, séparateurs de jour, liens cliquables.
 * - Défilement intelligent : on ne force le bas que si l'utilisateur y est déjà.
 * - Stickers : packs Noto instantanés + packs Telegram chargés à la demande.
 * - Réactions live, chat vocal, image + légende en un seul message.
 */
export default function ChatPanel({ roomId, onReaction }: ChatPanelProps) {
  const me = getParticipantId();
  const [myName, setMyName] = useState('Moi');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [tray, setTray] = useState<'none' | 'sticker' | 'emoji'>('none');
  const [pack, setPack] = useState<string>(STICKER_PACKS[0].id);
  const [tg, setTg] = useState<Record<string, TgState>>({});
  const [liveReactions, setLiveReactions] = useState<LiveReaction[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [unread, setUnread] = useState(0);
  const [width, setWidth] = useState<number>(() => Number(localStorage.getItem(WIDTH_KEY)) || WIDTHS[0]);

  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const fileRef = useRef<HTMLInputElement>(null);

  // Applique la largeur au panneau qui contient le chat.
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
          // On ne garde que les 40 dernières : l'overlay gère sa propre durée de vie.
          setLiveReactions((p) => [...p.slice(-39), r]);
          onReaction?.(r);
        }
      )
      .subscribe();
    return () => {
      alive = false;
      supabase.removeChannel(ch);
    };
  }, [roomId, onReaction]);

  // Défilement intelligent
  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (atBottom.current && unread) setUnread(0);
  };

  const scrollToEnd = (smooth = true) => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    setUnread(0);
  };

  const lastLen = useRef(0);
  useEffect(() => {
    const added = messages.length - lastLen.current;
    const first = lastLen.current === 0;
    lastLen.current = messages.length;
    if (added <= 0) return;
    const last = messages[messages.length - 1];
    if (first || atBottom.current || last?.participant_id === me) {
      requestAnimationFrame(() => scrollToEnd(!first));
    } else {
      setUnread((u) => u + added);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length]);

  // Echap ferme le tray stickers (le picker emoji gère le sien).
  useEffect(() => {
    if (tray !== 'sticker') return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setTray('none');
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [tray]);

  // Pack Telegram : chargé au premier clic sur son onglet.
  const openPack = (id: string) => {
    setPack(id);
    if (!TELEGRAM_PACKS.some((p) => p.id === id)) return;
    if (tg[id] && tg[id].status !== 'idle') return;
    setTg((s) => ({ ...s, [id]: { status: 'loading', items: [] } }));
    fetchPack(id).then((items) =>
      setTg((s) => ({ ...s, [id]: { status: items.length ? 'ready' : 'empty', items } }))
    );
  };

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
    if (preview) URL.revokeObjectURL(preview);
    setFile(f);
    setPreview(URL.createObjectURL(f));
    if (fileRef.current) fileRef.current.value = '';
  };

  const clearFile = () => {
    if (preview) URL.revokeObjectURL(preview);
    setFile(null);
    setPreview(null);
  };

  const submit = async () => {
    const value = text.trim();
    if ((!value && !file) || sending) return;
    setSending(true);
    try {
      if (file) {
        const url = await uploadChatImage(roomId, file);
        await insert({ content: url, caption: value || null, message_type: 'image' });
        clearFile();
      } else {
        await insert({ content: value, message_type: 'text' });
      }
      setText('');
    } catch {
      toast.error('Message non envoyé');
    } finally {
      setSending(false);
    }
  };

  /** stickerId : "noto:<code>" ou URL Telegram (Cloudinary). */
  const sendSticker = async (stickerId: string) => {
    setTray('none');
    try {
      await insert({ content: '', message_type: 'sticker', sticker_id: stickerId });
    } catch {
      toast.error('Sticker non envoyé');
    }
  };

  const sendLiveReaction = async (emojiId: string) => {
    setTray('none');
    const { error } = await supabase.from('watch_room_reactions').insert({
      room_id: roomId,
      participant_id: me,
      participant_name: myName,
      emoji_id: emojiId,
    });
    if (error) toast.error('Réaction non envoyée');
  };

  // Groupes : nouveau groupe si auteur différent, >5 min d'écart ou nouveau jour.
  const rows = useMemo(
    () =>
      messages.map((m, i) => {
        const prev = messages[i - 1];
        const next = messages[i + 1];
        const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
        const sameAsPrev =
          !!prev && !newDay && prev.participant_id === m.participant_id &&
          +new Date(m.created_at) - +new Date(prev.created_at) < GROUP_MS && prev.message_type !== 'system';
        const sameAsNext =
          !!next && next.participant_id === m.participant_id &&
          new Date(next.created_at).toDateString() === new Date(m.created_at).toDateString() &&
          +new Date(next.created_at) - +new Date(m.created_at) < GROUP_MS && next.message_type !== 'system';
        return { m, newDay, first: !sameAsPrev, last: !sameAsNext };
      }),
    [messages]
  );

  const isTgPack = TELEGRAM_PACKS.some((p) => p.id === pack);
  const notoPack = STICKER_PACKS.find((p) => p.id === pack);
  const tgState = tg[pack];

  return (
    <div ref={rootRef} className="wp-chat relative">
      <div className="wp-resize" onPointerDown={startResize} title="Glisser pour redimensionner" />
      <LiveEmojiOverlay reactions={liveReactions} />

      <VoiceChat roomId={roomId} myName={myName} />

      <div className="wp-chat-head">
        <span>Discussion</span>
        <button onClick={cycleWidth} className="wp-tool !h-8 !w-8" title="Changer la taille du chat">
          {width >= WIDTHS[2] ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      </div>

      <div className="wp-msgs" ref={listRef} onScroll={onScroll}>
        {messages.length === 0 && (
          <div className="wp-empty">
            <img src={stickerUrl('1f37f')} alt="" width={56} height={56} decoding="async" />
            <p>Aucun message. Lance la discussion.</p>
          </div>
        )}

        {rows.map(({ m, newDay, first, last }) => {
          const mine = m.participant_id === me;
          const day = newDay ? <div className="wp-day"><span>{dayLabel(m.created_at)}</span></div> : null;

          if (m.message_type === 'system') {
            return (
              <Fragment key={m.id}>
                {day}
                <div className="wp-system">{m.content}</div>
              </Fragment>
            );
          }

          let body: React.ReactNode;
          let kind = '';
          if (m.message_type === 'sticker') {
            kind = 'sticker';
            // Ancien format : URL Telegram stockée dans content, type dans sticker_id.
            const src = stickerSrc(m.sticker_id) || stickerSrc(m.content);
            body = src ? <StickerImage src={src} size={112} /> : <span className="opacity-60">Sticker</span>;
          } else if (m.message_type === 'image' || m.sticker_id === 'image') {
            kind = 'media';
            body = (
              <>
                <a href={m.content || '#'} target="_blank" rel="noreferrer">
                  <img src={m.content || ''} alt="Image partagée" loading="lazy" decoding="async" />
                </a>
                {m.caption && <div className="cap">{linkify(m.caption)}</div>}
              </>
            );
          } else {
            body = linkify(m.content || '');
          }

          return (
            <Fragment key={m.id}>
              {day}
              <div className={`wp-row ${mine ? 'me' : 'them'} ${first ? 'first' : ''} ${last ? 'last' : ''}`}>
                {!mine && (
                  <div className="wp-av" aria-hidden="true">
                    {last ? initial(m.participant_name) : null}
                  </div>
                )}
                <div className="wp-col">
                  {!mine && first && <div className="wp-author">{m.participant_name}</div>}
                  <div className={`wp-bubble ${mine ? 'me' : 'them'} ${kind}`}>{body}</div>
                  {last && <div className="wp-time">{time(m.created_at)}</div>}
                </div>
              </div>
            </Fragment>
          );
        })}
      </div>

      {unread > 0 && (
        <button className="wp-unread" onClick={() => scrollToEnd()}>
          <ChevronDown className="h-3.5 w-3.5" />
          {unread} nouveau{unread > 1 ? 'x' : ''} message{unread > 1 ? 's' : ''}
        </button>
      )}

      {tray === 'sticker' && (
        <div className="wp-tray">
          <div className="wp-tabs">
            {STICKER_PACKS.map((p) => (
              <button key={p.id} onClick={() => openPack(p.id)} className={pack === p.id ? 'on' : ''}>
                {p.label}
              </button>
            ))}
            {TELEGRAM_PACKS.filter((p) => tg[p.id]?.status !== 'empty').map((p) => (
              <button key={p.id} onClick={() => openPack(p.id)} className={pack === p.id ? 'on' : ''}>
                {p.label}
              </button>
            ))}
          </div>

          {notoPack && (
            <div className="wp-sticker-grid">
              {notoPack.codes.map((c) => (
                <button key={c} onClick={() => sendSticker(`noto:${c}`)}>
                  <StickerImage src={stickerUrl(c)} size={44} />
                </button>
              ))}
            </div>
          )}

          {isTgPack && (!tgState || tgState.status === 'loading') && (
            <div className="wp-tray-state">
              <Loader2 className="h-4 w-4 animate-spin" /> Chargement du pack…
            </div>
          )}
          {isTgPack && tgState?.status === 'empty' && (
            <div className="wp-tray-state">Pack indisponible pour le moment. Réessaie dans une minute.</div>
          )}
          {isTgPack && tgState?.status === 'ready' && (
            <div className="wp-sticker-grid">
              {tgState.items.map((s) => (
                <button key={s.url} onClick={() => sendSticker(s.url)}>
                  <StickerImage src={s.url} size={52} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {tray === 'emoji' && <EmojiReactionPicker onSelect={sendLiveReaction} onClose={() => setTray('none')} />}

      <div className="wp-composer">
        {preview && (
          <div className="wp-preview">
            <img src={preview} alt="" />
            <button onClick={clearFile} className="wp-tool !h-6 !w-6" aria-label="Retirer l'image">
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
        <div className="wp-compose-row">
          <button
            className={`wp-tool ${tray === 'emoji' ? 'on' : ''}`}
            onClick={() => setTray(tray === 'emoji' ? 'none' : 'emoji')}
            title="Réaction live"
          >
            <Smile className="h-[18px] w-[18px]" />
          </button>
          <button
            className={`wp-tool ${tray === 'sticker' ? 'on' : ''}`}
            onClick={() => setTray(tray === 'sticker' ? 'none' : 'sticker')}
            title="Stickers"
          >
            <Sticker className="h-[18px] w-[18px]" />
          </button>
          <button className="wp-tool" onClick={() => fileRef.current?.click()} title="Image">
            <ImagePlus className="h-[18px] w-[18px]" />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp"
            hidden
            onChange={(e) => pickFile(e.target.files?.[0])}
          />
          <input
            className="wp-input"
            value={text}
            maxLength={1000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), submit())}
            onPaste={(e) => pickFile(e.clipboardData.files?.[0])}
            placeholder={file ? 'Ajoute une légende…' : 'Message…'}
          />
          <button
            className="wp-tool wp-send"
            onClick={submit}
            disabled={sending || (!text.trim() && !file)}
            title="Envoyer"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
