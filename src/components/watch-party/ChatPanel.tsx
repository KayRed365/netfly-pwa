import { useEffect, useRef, useState, useCallback, useMemo, Fragment } from 'react';
import { Send, Smile, Sticker, ImagePlus, X, Loader2, Maximize2, Minimize2, ChevronDown, Download, RefreshCw, ChevronsUpDown, Star } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { getParticipantId, type LiveReaction } from '@/lib/watch-party';
import { uploadChatImage } from '@/lib/watch-party-storage';
import { parseSystemMessage } from '@/lib/watch-party-system';
import { NfIcon } from '@/components/ui/netfly-icons';
import {
  downloadPack, listSavedPackNames, prefetchPreviews,
  listFavoritePacks, setFavoritePack, installPack, packNameFromUrl,
  TELEGRAM_PACKS, CINE_PACKS, type RemoteSticker,
} from '@/lib/stickers-api';
import { startStickerP2P, getPackPreferPeers } from '@/lib/sticker-p2p';
import EmojiReactionPicker from './EmojiReactionPicker';
import LiveEmojiOverlay from './LiveEmojiOverlay';
import VoiceChat from './VoiceChat';
import StickerImage from './StickerImage';
import { STICKER_PACKS, stickerSrc, stickerUrl } from './stickers';
import '@/styles/watch-party-tabs.css';

interface ChatPanelProps {
  roomId: string;
  onReaction?: (reaction: LiveReaction) => void;
  /** Mobile : fait tourner la hauteur du chat (normal → grand → court). */
  onCycleMobileSize?: () => void;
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
const GROUP_MS = 5 * 60 * 1000;
type TgState = { status: 'idle' | 'loading' | 'ready' | 'empty'; items: RemoteSticker[] };

const URL_RE = /(https?:\/\/[^\s]+)/g;
function linkify(text: string) {
  return text.split(URL_RE).map((part, i) =>
    /^https?:\/\//.test(part) ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="wp-link">{part}</a> : <Fragment key={i}>{part}</Fragment>
  );
}
function dayLabel(iso: string) {
  const d = new Date(iso); const today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Aujourd'hui";
  if (d.toDateString() === y.toDateString()) return 'Hier';
  return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
}
const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const initial = (name: string) => (name.trim()[0] || '?').toUpperCase();

export default function ChatPanel({ roomId, onReaction, onCycleMobileSize }: ChatPanelProps) {
  const me = getParticipantId();
  const [myName, setMyName] = useState('Moi');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [tray, setTray] = useState<'none' | 'sticker' | 'emoji'>('none');
  const [pack, setPack] = useState<string>(STICKER_PACKS[0].id);
  const [tg, setTg] = useState<Record<string, TgState>>({});
  const [previews, setPreviews] = useState<Record<string, RemoteSticker | null>>({});
  const [customPacks, setCustomPacks] = useState<string[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [packInput, setPackInput] = useState('');
  const [importingPack, setImportingPack] = useState(false);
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

  // Partage P2P des packs entre participants de la salle (repli API si personne ne l'a).
  useEffect(() => startStickerP2P(roomId, me), [roomId, me]);

  const mergeMessages = useCallback((incoming: Msg[]) => {
    setMessages((prev) => {
      const byId = new Map(prev.map((m) => [m.id, m]));
      incoming.forEach((m) => byId.set(m.id, m));
      return [...byId.values()].sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at)).slice(-300);
    });
  }, []);

  const reloadMessages = useCallback(async () => {
    const { data } = await supabase.from('watch_room_messages').select('*').eq('room_id', roomId).order('created_at', { ascending: true }).limit(300);
    if (data) mergeMessages(data as Msg[]);
  }, [roomId, mergeMessages]);

  useEffect(() => {
    const panel = rootRef.current?.parentElement?.parentElement?.parentElement;
    if (panel) {
      panel.style.width = `min(${width}px, 100vw)`;
      panel.style.transition = 'width .28s cubic-bezier(.22,.9,.25,1), transform .3s';
    }
    localStorage.setItem(WIDTH_KEY, String(width));
  }, [width]);

  const startResize = (e: React.PointerEvent) => {
    if (window.matchMedia('(max-width: 720px)').matches) return;
    e.preventDefault(); const startX = e.clientX; const startW = width;
    const move = (ev: PointerEvent) => setWidth(Math.max(260, Math.min(720, startW + (startX - ev.clientX))));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const cycleWidth = () => { const i = WIDTHS.findIndex((w) => w >= width); setWidth(WIDTHS[(i + 1) % WIDTHS.length]); };

  useEffect(() => {
    supabase.from('watch_room_participants').select('participant_name').eq('room_id', roomId).eq('participant_id', me).maybeSingle()
      .then(({ data }) => data?.participant_name && setMyName(data.participant_name));
  }, [roomId, me]);

  useEffect(() => { listSavedPackNames().then(setCustomPacks); listFavoritePacks().then(setFavorites); }, []);

  useEffect(() => {
    let alive = true;
    void reloadMessages();
    const ch = supabase.channel(`chat-${roomId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'watch_room_messages', filter: `room_id=eq.${roomId}` }, ({ new: row }) => mergeMessages([row as Msg]))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'watch_room_reactions', filter: `room_id=eq.${roomId}` }, ({ new: row }) => {
        const r = row as unknown as LiveReaction; setLiveReactions((p) => [...p.slice(-39), r]); onReaction?.(r);
      })
      .subscribe((status) => { if (alive && status === 'SUBSCRIBED') void reloadMessages(); });

    const reconcile = () => { if (!document.hidden) void reloadMessages(); };
    window.addEventListener('online', reconcile); window.addEventListener('focus', reconcile); document.addEventListener('visibilitychange', reconcile);
    return () => {
      alive = false; window.removeEventListener('online', reconcile); window.removeEventListener('focus', reconcile); document.removeEventListener('visibilitychange', reconcile); supabase.removeChannel(ch);
    };
  }, [roomId, onReaction, reloadMessages, mergeMessages]);

  const onScroll = () => {
    const el = listRef.current; if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (atBottom.current && unread) setUnread(0);
  };
  const scrollToEnd = (smooth = true) => {
    const el = listRef.current; if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); setUnread(0);
  };
  const lastLen = useRef(0);
  useEffect(() => {
    const added = messages.length - lastLen.current; const first = lastLen.current === 0; lastLen.current = messages.length;
    if (added <= 0) return; const last = messages[messages.length - 1];
    if (first || atBottom.current || last?.participant_id === me) requestAnimationFrame(() => scrollToEnd(!first));
    else setUnread((u) => u + added);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length]);

  useEffect(() => {
    if (tray !== 'sticker') return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setTray('none');
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [tray]);

  // Onglets Telegram : favoris d'abord, puis packs maison, Ciné, puis packs importés.
  const telegramPacks = useMemo(() => {
    const base = [...TELEGRAM_PACKS, ...CINE_PACKS];
    const known = base.map((p) => p.id);
    const extra = customPacks.filter((id) => !known.includes(id)).map((id) => ({ id, label: id.replace(/_/g, ' ') }));
    const all = [...base, ...extra];
    const fav = new Set(favorites);
    return [...all.filter((p) => fav.has(p.id)), ...all.filter((p) => !fav.has(p.id))];
  }, [customPacks, favorites]);

  // Previews visuelles des onglets : chargées une fois à la première ouverture du tray.
  const previewsLoaded = useRef(false);
  useEffect(() => {
    if (tray !== 'sticker' || previewsLoaded.current) return;
    previewsLoaded.current = true;
    prefetchPreviews(telegramPacks.map((p) => p.id)).then((map) => setPreviews((prev) => ({ ...prev, ...map })));
  }, [tray, telegramPacks]);

  const openPack = useCallback((id: string, force = false) => {
    setPack(id);
    if (!telegramPacks.some((p) => p.id === id)) return;
    if (!force && tg[id] && tg[id].status !== 'idle' && tg[id].status !== 'empty') return;
    setTg((s) => ({ ...s, [id]: { status: 'loading', items: [] } }));
    // Cache local -> pairs de la salle -> API.
    getPackPreferPeers(id, force).then(({ items, via }) => {
      setTg((s) => ({ ...s, [id]: { status: items.length ? 'ready' : 'empty', items } }));
      if (via === 'p2p' && items.length) toast.success('Pack reçu d’un autre participant');
    });
  }, [telegramPacks, tg]);

  const importPack = async () => {
    if (!packInput.trim() || importingPack) return;
    setImportingPack(true);
    try {
      const result = await downloadPack(packInput);
      setCustomPacks((p) => [result.name, ...p.filter((x) => x !== result.name)]);
      setTg((s) => ({ ...s, [result.name]: { status: 'ready', items: result.items } }));
      setPreviews((p) => ({ ...p, [result.name]: result.items.find((i) => !i.lottie && !i.video) || result.items[0] || null }));
      setPack(result.name); setPackInput('');
      toast.success(result.status === 'cached' ? 'Pack chargé depuis le cache' : 'Pack Telegram téléchargé');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Impossible de télécharger ce pack');
    } finally { setImportingPack(false); }
  };

  const toggleFavorite = async (id: string) => {
    const on = !favorites.includes(id);
    await setFavoritePack(id, on);
    setFavorites(await listFavoritePacks());
    toast.success(on ? 'Pack ajouté aux favoris' : 'Pack retiré des favoris');
  };

  /** Click-to-install : un sticker reçu d'un pack qu'on n'a pas → on propose de l'ajouter. */
  const offerInstall = async (url: string) => {
    const name = packNameFromUrl(url);
    if (!name || favorites.includes(name)) return;
    toast(`Pack « ${name.replace(/_/g, ' ')} »`, {
      action: {
        label: 'Ajouter aux favoris',
        onClick: () => {
          void (async () => {
            try {
              // Pairs de la salle d'abord : le pack vient souvent de celui qui l'a envoyé.
              const peer = await getPackPreferPeers(name);
              const res = peer.items.length ? { name, items: peer.items } : await installPack(name);
              await setFavoritePack(name, true);
              setCustomPacks((p) => [res.name, ...p.filter((x) => x !== res.name)]);
              setTg((s) => ({ ...s, [res.name]: { status: 'ready', items: res.items } }));
              setFavorites(await listFavoritePacks());
              toast.success(peer.via === 'p2p' ? 'Pack ajouté (reçu d’un participant)' : 'Pack ajouté');
            } catch {
              toast.error('Pack indisponible pour le moment');
            }
          })();
        },
      },
    });
  };

  const insert = useCallback(async (row: Partial<Msg>) => {
    const { data, error } = await supabase.from('watch_room_messages').insert({ room_id: roomId, participant_id: me, participant_name: myName, ...row }).select('*').single();
    if (error) throw error;
    if (data) mergeMessages([data as Msg]);
  }, [roomId, me, myName, mergeMessages]);

  const pickFile = (f?: File | null) => {
    if (!f) return; if (!f.type.startsWith('image/')) return toast.error('Seules les images sont acceptées');
    if (f.size > 5 * 1024 * 1024) return toast.error('Image trop lourde (5 Mo max)');
    if (preview) URL.revokeObjectURL(preview); setFile(f); setPreview(URL.createObjectURL(f)); if (fileRef.current) fileRef.current.value = '';
  };
  const clearFile = () => { if (preview) URL.revokeObjectURL(preview); setFile(null); setPreview(null); };
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const submit = async () => {
    const value = text.trim(); if ((!value && !file) || sending) return; setSending(true);
    try {
      if (file) { const url = await uploadChatImage(roomId, file); await insert({ content: url, caption: value || null, message_type: 'image' }); clearFile(); }
      else await insert({ content: value, message_type: 'text' });
      setText('');
    } catch { toast.error('Message non envoyé'); } finally { setSending(false); }
  };
  const sendSticker = async (stickerId: string) => {
    setTray('none'); try { await insert({ content: '', message_type: 'sticker', sticker_id: stickerId }); } catch { toast.error('Sticker non envoyé'); }
  };
  const sendLiveReaction = async (emojiId: string) => {
    setTray('none'); const { error } = await supabase.from('watch_room_reactions').insert({ room_id: roomId, participant_id: me, participant_name: myName, emoji_id: emojiId });
    if (error) toast.error('Réaction non envoyée');
  };

  const rows = useMemo(() => messages.map((m, i) => {
    const prev = messages[i - 1]; const next = messages[i + 1];
    const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
    const sameAsPrev = !!prev && !newDay && prev.participant_id === m.participant_id && +new Date(m.created_at) - +new Date(prev.created_at) < GROUP_MS && prev.message_type !== 'system';
    const sameAsNext = !!next && next.participant_id === m.participant_id && new Date(next.created_at).toDateString() === new Date(m.created_at).toDateString() && +new Date(next.created_at) - +new Date(m.created_at) < GROUP_MS && next.message_type !== 'system';
    return { m, newDay, first: !sameAsPrev, last: !sameAsNext };
  }), [messages]);

  const isTgPack = telegramPacks.some((p) => p.id === pack); const notoPack = STICKER_PACKS.find((p) => p.id === pack); const tgState = tg[pack];

  return <div ref={rootRef} className="wp-chat relative">
    <div className="wp-resize" onPointerDown={startResize} title="Glisser pour redimensionner" />
    <LiveEmojiOverlay reactions={liveReactions} /><VoiceChat roomId={roomId} myName={myName} />
    <div className="wp-chat-head"><span>Discussion</span>
      <button onClick={cycleWidth} className="wp-tool !h-8 !w-8 max-[720px]:hidden" title="Changer la taille du chat">{width >= WIDTHS[2] ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
      {onCycleMobileSize && <button onClick={onCycleMobileSize} className="wp-tool wp-size-mobile !h-8 !w-8" title="Changer la hauteur du chat" aria-label="Changer la hauteur du chat"><ChevronsUpDown className="h-4 w-4" /></button>}
    </div>

    <div className="wp-msgs" ref={listRef} onScroll={onScroll}>
      {messages.length === 0 && <div className="wp-empty"><img src={stickerUrl('1f37f')} alt="" width={56} height={56} decoding="async" /><p>Aucun message. Lance la discussion.</p></div>}
      {rows.map(({ m, newDay, first, last }) => {
        const mine = m.participant_id === me; const day = newDay ? <div className="wp-day"><span>{dayLabel(m.created_at)}</span></div> : null;
        if (m.message_type === 'system') {
          const sys = parseSystemMessage(m.content);
          return <Fragment key={m.id}>{day}<div className="wp-system">{sys.icon && <NfIcon name={sys.icon} size={13} className="wp-system-ico" />}<span>{sys.text}</span></div></Fragment>;
        }
        let body: React.ReactNode; let kind = '';
        if (m.message_type === 'sticker') {
          kind = 'sticker';
          const src = stickerSrc(m.sticker_id) || stickerSrc(m.content);
          body = src
            ? <button type="button" className="wp-sticker-hit" onClick={() => void offerInstall(src)} title="Voir le pack"><StickerImage src={src} size={112} /></button>
            : <span className="opacity-60">Sticker</span>;
        }
        else if (m.message_type === 'image' || m.sticker_id === 'image') { kind = 'media'; body = <><a href={m.content || '#'} target="_blank" rel="noreferrer"><img src={m.content || ''} alt="Image partagée" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.opacity = '.35'; }} /></a>{m.caption && <div className="cap">{linkify(m.caption)}</div>}</>; }
        else body = linkify(m.content || '');
        return <Fragment key={m.id}>{day}<div className={`wp-row ${mine ? 'me' : 'them'} ${first ? 'first' : ''} ${last ? 'last' : ''}`}>
          {!mine && <div className="wp-av" aria-hidden="true">{last ? initial(m.participant_name) : null}</div>}
          <div className="wp-col">{!mine && first && <div className="wp-author">{m.participant_name}</div>}<div className={`wp-bubble ${mine ? 'me' : 'them'} ${kind}`}>{body}</div>{last && <div className="wp-time">{time(m.created_at)}</div>}</div>
        </div></Fragment>;
      })}
    </div>

    {unread > 0 && <button className="wp-unread" onClick={() => scrollToEnd()}><ChevronDown className="h-3.5 w-3.5" />{unread} nouveau{unread > 1 ? 'x' : ''} message{unread > 1 ? 's' : ''}</button>}

    {tray === 'sticker' && <div className="wp-tray">
      <div className="flex gap-2 border-b border-white/10 p-2">
        <input className="wp-input min-w-0 flex-1" value={packInput} onChange={(e) => setPackInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void importPack()} placeholder="Nom ou lien d’un pack Telegram" />
        <button className="wp-tool shrink-0" disabled={importingPack || !packInput.trim()} onClick={() => void importPack()} title="Télécharger le pack">{importingPack ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}</button>
        {isTgPack && <button className={`wp-tool shrink-0 ${favorites.includes(pack) ? 'on' : ''}`} onClick={() => void toggleFavorite(pack)} title={favorites.includes(pack) ? 'Retirer des favoris' : 'Ajouter aux favoris'}><Star className="h-4 w-4" /></button>}
      </div>
      <div className="wp-tabs">
        {STICKER_PACKS.map((p) => <button key={p.id} onClick={() => setPack(p.id)} className={pack === p.id ? 'on' : ''}>{p.label}</button>)}
        {telegramPacks.map((p) => { const pv = previews[p.id]; return <button key={p.id} onClick={() => openPack(p.id)} className={`wp-tab-pv ${pack === p.id ? 'on' : ''}`} title={p.label} aria-label={p.label}>{pv ? <StickerImage src={pv.url} size={26} /> : <span className="wp-tab-label">{p.label}</span>}</button>; })}
      </div>
      {notoPack && <div className="wp-sticker-grid">{notoPack.codes.map((c) => <button key={c} onClick={() => void sendSticker(`noto:${c}`)}><StickerImage src={stickerUrl(c)} size={44} /></button>)}</div>}
      {isTgPack && (!tgState || tgState.status === 'loading') && <div className="wp-tray-state"><Loader2 className="h-4 w-4 animate-spin" /> Chargement du pack…</div>}
      {isTgPack && tgState?.status === 'empty' && <div className="wp-tray-state flex-col gap-2"><span>Pack pas encore en cache côté API.</span><button className="glass-button !py-1.5" onClick={() => void importPack0(pack)}><Download className="h-3.5 w-3.5" /> Télécharger</button><button className="glass-button !py-1.5" onClick={() => openPack(pack, true)}><RefreshCw className="h-3.5 w-3.5" /> Réessayer</button></div>}
      {isTgPack && tgState?.status === 'ready' && <div className="wp-sticker-grid">{tgState.items.map((s) => <button key={s.url} onClick={() => void sendSticker(s.url)}><StickerImage src={s.url} size={52} /></button>)}</div>}
    </div>}
    {tray === 'emoji' && <EmojiReactionPicker onSelect={sendLiveReaction} onClose={() => setTray('none')} />}

    <div className="wp-composer">{preview && <div className="wp-preview"><img src={preview} alt="" /><button onClick={clearFile} className="wp-tool !h-6 !w-6" aria-label="Retirer l'image"><X className="h-3 w-3" /></button></div>}
      <div className="wp-compose-row">
        <button className={`wp-tool ${tray === 'emoji' ? 'on' : ''}`} onClick={() => setTray(tray === 'emoji' ? 'none' : 'emoji')} title="Réaction live"><Smile className="h-[18px] w-[18px]" /></button>
        <button className={`wp-tool ${tray === 'sticker' ? 'on' : ''}`} onClick={() => setTray(tray === 'sticker' ? 'none' : 'sticker')} title="Stickers"><Sticker className="h-[18px] w-[18px]" /></button>
        <button className="wp-tool" onClick={() => fileRef.current?.click()} title="Image"><ImagePlus className="h-[18px] w-[18px]" /></button>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden onChange={(e) => pickFile(e.target.files?.[0])} />
        <input className="wp-input" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), void submit())} onPaste={(e) => pickFile(e.clipboardData.files?.[0])} placeholder={file ? 'Ajoute une légende…' : 'Message…'} />
        <button className="wp-tool wp-send" onClick={() => void submit()} disabled={sending || (!text.trim() && !file)} title="Envoyer">{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}</button>
      </div>
    </div>
  </div>;

  /** Télécharge explicitement un pack connu (onglet vide) via l'API. */
  async function importPack0(id: string) {
    setTg((s) => ({ ...s, [id]: { status: 'loading', items: [] } }));
    try {
      const res = await downloadPack(id);
      setTg((s) => ({ ...s, [id]: { status: 'ready', items: res.items } }));
      setPreviews((p) => ({ ...p, [id]: res.items.find((i) => !i.lottie && !i.video) || res.items[0] || null }));
      setCustomPacks((p) => [res.name, ...p.filter((x) => x !== res.name)]);
      toast.success('Pack téléchargé');
    } catch (e) {
      setTg((s) => ({ ...s, [id]: { status: 'empty', items: [] } }));
      toast.error(e instanceof Error ? e.message : 'Pack indisponible');
    }
  }
}
