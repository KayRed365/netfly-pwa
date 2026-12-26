import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X, Users, Crown, Copy, MessageCircle, Shield, Film, Radio, List, Check, RefreshCcw,
  MessagesSquare, Maximize, Minimize, Hand,
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useWatchParty } from '@/hooks/useWatchParty';
import {
  WatchRoom, RoomParticipant, leaveRoom, canPerformAction, getCurrentParticipant,
  updateRoomMedia, subscribeToKickEvents, isHost as isRoomHost, sendSystemMessage,
} from '@/lib/watch-party';
import { systemMessage } from '@/lib/watch-party-system';
// P56 (P0-4) — la commande « durée de la salle » suit le SECRET d'hôte (pas
// seulement le participant_id scopé par profil) : après un changement de
// profil, l'hôte qui a recréé/rejoint sa salle garde le réglage de durée.
import { hasHostSecret } from '@/lib/watch-party-secrets';
import { recoverHostSecret } from '@/lib/watch-party';
import { readScoped } from '@/lib/profile-storage';
import type { ExpiryMode } from '@/lib/watch-party-expiry';
import { PLAYER_URL, PLAYER_ORIGIN, isPlayerMessage } from '@/lib/player-bridge';
import ChatPanel from './ChatPanel';
import OverlayChat from './OverlayChat';
import PermissionsModal from './PermissionsModal';
import ContentSelectorModal from './ContentSelectorModal';
import RoomTimer from './RoomTimer';
import '@/styles/player-bridge.css';
import '@/styles/watch-party-room-v2.css';
import '@/styles/watch-party-mobile.css';
import '@/styles/watch-party-overlay.css';

const START_TIMEOUT = 18000;
const START_TIMEOUT_LIVE = 30000;
const SWITCH_GRACE = 2000;
const TOAST_DURATION = 3000;
const OVERLAY_KEY = 'netfly_wp_overlay';
const SIZE_KEY = 'netfly_wp_mobile_size';
type MobileSize = 'short' | 'normal' | 'tall';
const SIZES: MobileSize[] = ['normal', 'tall', 'short'];

function stripRelay(url: string): string {
  let out = url;
  for (let i = 0; i < 3; i++) {
    try {
      const u = new URL(out, window.location.href);
      const inner = u.searchParams.get('url');
      if (/\/player\/stream\/?$/i.test(u.pathname) && inner) out = inner;
      else break;
    } catch { break; }
  }
  return out;
}

interface StreamOption { url: string; player: string; version: string; }
interface WatchPartyPlayerProps {
  room: WatchRoom;
  streamUrl: string;
  onClose: () => void;
  streamingOptions?: StreamOption[];
}

function initials(name: string) { return (name || '?').trim().slice(0, 2).toUpperCase(); }

/** Libellé court d'une version de source, aligné sur le menu natif (VF, VL, VO, AD). */
function shortVersion(v: string): string {
  const k = (v || '').toLowerCase();
  if (/^(vf|fr|fra|fre|french|truefrench)$/.test(k)) return 'VF';
  if (/^(vl|lv)$/.test(k)) return 'VL';
  if (/vostfr/.test(k)) return 'VOSTFR';
  if (/^(vo|ov|oc)$/.test(k) || /orig/.test(k)) return 'VO';
  if (/ad|audiodesc/.test(k)) return 'AD';
  return v || '';
}

/**
 * Bandeau discret qui réapparaît à CHAQUE tentative bloquée et s'efface en ~3 s.
 * `trigger` est un compteur monotone ; la clé relance l'animation CSS à chaque fois.
 */
function FadeHint({ children, trigger }: { children: React.ReactNode; trigger: number }) {
  const [visible, setVisible] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => {
    if (!trigger) return;
    setVisible(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setVisible(false), TOAST_DURATION);
    return () => window.clearTimeout(timer.current);
  }, [trigger]);
  if (!visible) return null;
  return <p key={trigger} className="wp-fadehint">{children}</p>;
}


/** P1-2 (Phase 5.5) — badge de rôle en SVG maison, DEVANT le pseudo (jamais à
 *  la place de la photo/PP) : couronne pour l'hôte, écusson pour l'admin. */
function RoleBadge({ role }: { role: string }) {
  if (role === 'host') {
    return (
      <svg className="wp-role-badge host" viewBox="0 0 16 12" width="14" height="11" aria-label="Hôte" role="img">
        <path d="M1.5 9.5 1 3.2l3.6 2.4L8 1.2l3.4 4.4L15 3.2l-.5 6.3z" fill="var(--gold-solid, #d2ae6d)" stroke="rgba(0,0,0,.35)" strokeWidth="0.6" strokeLinejoin="round" />
        <rect x="1.5" y="9.5" width="13" height="1.6" rx="0.8" fill="var(--gold-bright, #f0d28f)" stroke="rgba(0,0,0,.3)" strokeWidth="0.5" />
      </svg>
    );
  }
  if (role === 'admin') {
    return (
      <svg className="wp-role-badge admin" viewBox="0 0 12 14" width="11" height="12" aria-label="Admin" role="img">
        <path d="M6 1 11 3v4c0 3.2-2.1 5.3-5 6-2.9-.7-5-2.8-5-6V3z" fill="rgba(210,174,109,.28)" stroke="var(--gold-solid, #d2ae6d)" strokeWidth="0.9" strokeLinejoin="round" />
        <path d="M4 6.6l1.5 1.6L8.3 5" fill="none" stroke="var(--gold-bright, #f0d28f)" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return null;
}

export default function WatchPartyPlayer({ room, streamUrl, onClose, streamingOptions = [] }: WatchPartyPlayerProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);
  const readyRef = useRef(false);
  const attemptRef = useRef(-1);
  const switchedAtRef = useRef(0);
  const [currentRoom, setCurrentRoom] = useState<WatchRoom>(room);
  const [liveSources, setLiveSources] = useState<StreamOption[]>(streamingOptions);
  const [showChat, setShowChat] = useState(true);
  const [overlayOn, setOverlayOn] = useState(() => localStorage.getItem(OVERLAY_KEY) === '1');
  const [mobileSize, setMobileSize] = useState<MobileSize>(() => (localStorage.getItem(SIZE_KEY) as MobileSize) || 'normal');
  const [stageFs, setStageFs] = useState(false);
  const [showSelector, setShowSelector] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [tryIndex, setTryIndex] = useState(0);
  const [permTarget, setPermTarget] = useState<RoomParticipant | null>(null);
  const [copied, setCopied] = useState(false);
  const [synced, setSynced] = useState(true);
  const [dead, setDead] = useState(false);
  const [lockBump, setLockBump] = useState(0);

  const amHost = isRoomHost(currentRoom);
  // P56 (P0-4) — cause racine « durée toujours pas réparée » : isHost compare
  // room.host_id au participant_id DU PROFIL ACTIF ; après un changement de
  // profil (identité scopée 5.4), l'hôte réel n'était plus reconnu → le menu
  // durée ne s'ouvrait jamais (canConfigure=false). Désormais :
  //  · le secret d'hôte présent (localStorage) suffit à configurer la durée ;
  //  · sinon, une récupération UNIQUE par code (wp_join_room → host_secret)
  //    est tentée en arrière-plan ; si elle réussit, canConfigure passe à true.
  const [hostRecovered, setHostRecovered] = useState(false);
  const recoverTriedRef = useRef<string>('');
  useEffect(() => {
    const rid = currentRoom.id;
    if (!rid || amHost || hasHostSecret(rid)) return;
    if (recoverTriedRef.current === rid) return;
    recoverTriedRef.current = rid;
    void recoverHostSecret(currentRoom.code).then((ok) => { if (ok) setHostRecovered(true); }).catch(() => undefined);
  }, [currentRoom.id, currentRoom.code, amHost]);
  const canConfigureTimer = amHost || hasHostSecret(currentRoom.id) || hostRecovered;
  const isLive = currentRoom.media_type === 'live';

  useEffect(() => { localStorage.setItem(OVERLAY_KEY, overlayOn ? '1' : '0'); }, [overlayOn]);
  useEffect(() => { localStorage.setItem(SIZE_KEY, mobileSize); }, [mobileSize]);

  const onRoomUpdate = useCallback((next: WatchRoom) => {
    setCurrentRoom((prev) => {
      if (prev.media_url !== next.media_url) {
        setSourceIndex(0); setTryIndex(0); setDead(false);
        readyRef.current = false; attemptRef.current = -1; switchedAtRef.current = Date.now();
      }
      return next;
    });
  }, []);

  const post = useCallback((msg: Record<string, unknown>) => {
    const win = frameRef.current?.contentWindow;
    if (!win || !PLAYER_ORIGIN) return;
    try { win.postMessage(msg, PLAYER_ORIGIN); } catch { /* iframe pas prête */ }
  }, []);

  const isLiveRef = useRef(isLive);
  useEffect(() => { isLiveRef.current = isLive; }, [isLive]);

  const applyRemote = useCallback((time: number, action?: string) => {
    if (!readyRef.current) return;
    // Un flux live ne se repositionne jamais : un seek envoyé au Player sur un
    // live faisait décrocher le flux chez le rejoignant (« source ne répond pas »).
    if (!isLiveRef.current && typeof time === 'number' && isFinite(time)) post({ netfly: 'seek', t: time });
    if (action === 'play') post({ netfly: 'play' });
    if (action === 'pause') post({ netfly: 'pause' });
    setSynced(true);
  }, [post]);

  const { participants, playbackState, canControl, participantId, broadcastAction, syncPlayback, requestSync } =
    useWatchParty({ room: currentRoom, onSync: applyRemote, onRoomUpdate });

  const me = getCurrentParticipant(participants);
  const canChangeMedia = amHost || canPerformAction(participants, 'canChangeMedia');
  const sharedControl = !!currentRoom.shared_control;

  const sources = useMemo(
    () => liveSources.filter((o) => !!o.url && !o.player.toLowerCase().includes('premium')),
    [liveSources]
  );
  const activeUrl = stripRelay(sources[sourceIndex]?.url || currentRoom.media_url || streamUrl || '');
  const candidates = useMemo(() => (activeUrl ? [activeUrl] : []), [activeUrl]);
  const safeIndex = Math.min(tryIndex, Math.max(0, candidates.length - 1));
  const tryUrl = candidates[safeIndex] || '';

  useEffect(() => {
    setTryIndex(0); setDead(false); readyRef.current = false;
    attemptRef.current = -1; switchedAtRef.current = Date.now();
  }, [activeUrl]);

  // Verrou initial seulement : changer de rôle ensuite passe par postMessage,
  // sans recharger l'iframe (avant, donner Admin redémarrait le flux).
  const canControlRef = useRef(canControl);
  useEffect(() => { canControlRef.current = canControl; }, [canControl]);

  // Le menu Sources intégré du Player reçoit la liste de la salle : libellés et
  // sélection harmonisés avec le menu wp-sources (côté PWA).
  useEffect(() => {
    if (!readyRef.current) return;
    post({
      netfly: 'sources',
      current: sourceIndex,
      list: sources.map((s) => ({ label: s.player, lang: s.version || undefined })),
    });
  }, [sources, sourceIndex, post]);

  const playerSrc = useMemo(() => {
    if (!tryUrl) return '';
    const q = new URLSearchParams({ embed: 'player', src: tryUrl, kind: isLive ? 'live' : 'movie', title: currentRoom.title || 'Watch Party', room: '1' });
    if (!canControlRef.current) q.set('lock', '1');
    const t = Number(playbackState.playback_time) || 0;
    if (!isLive && t > 5) q.set('t', String(Math.floor(t)));
    return `${PLAYER_URL}/?${q.toString()}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tryUrl, isLive, currentRoom.title]);

  const failover = useCallback((reason: string) => {
    if (Date.now() - switchedAtRef.current < SWITCH_GRACE) return;
    setTryIndex((i) => {
      if (attemptRef.current >= i) return i;
      attemptRef.current = i;
      if (i + 1 < candidates.length) { readyRef.current = false; switchedAtRef.current = Date.now(); return i + 1; }
      setDead(true); return i;
    });
    if (import.meta.env.DEV) console.warn('[watch-party] bascule :', reason);
  }, [candidates.length]);

  useEffect(() => {
    if (!playerSrc || dead) return;
    const limit = isLive ? START_TIMEOUT_LIVE : START_TIMEOUT;
    const id = window.setTimeout(() => { if (!readyRef.current) failover('délai'); }, limit);
    return () => window.clearTimeout(id);
  }, [playerSrc, dead, failover, isLive]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isPlayerMessage(event)) return;
      if (event.source && frameRef.current && event.source !== frameRef.current.contentWindow) return;
      const data = event.data as { netfly: string; t?: number; user?: boolean; detail?: string; i?: number };
      switch (data.netfly) {
        case 'mounted':
          readyRef.current = true;
          post({ netfly: 'lock', on: !canControl });
          post({ netfly: 'sources', current: sourceIndex, list: sources.map((s) => ({ label: s.player, lang: s.version || undefined })) });
          break;
        case 'ui-ready':
          post({ netfly: 'sources', current: sourceIndex, list: sources.map((s) => ({ label: s.player, lang: s.version || undefined })) });
          break;
        case 'ready':
          readyRef.current = true; setDead(false);
          post({ netfly: 'lock', on: !canControl });
          if (!canControl && !isLive && Number(playbackState.playback_time) > 5) {
            post({ netfly: 'seek', t: Number(playbackState.playback_time) });
            if (playbackState.is_playing) post({ netfly: 'play' });
          }
          if (!canControl) requestSync();
          break;
        case 'pick':
          if (typeof data.i === 'number' && data.i !== sourceIndex) { setSourceIndex(data.i); readyRef.current = false; }
          break;
        case 'playing':
          readyRef.current = true; setDead(false);
          if (data.user && canControl) { broadcastAction('play', Number(data.t) || 0); void syncPlayback({ is_playing: true, playback_time: Number(data.t) || 0 }); }
          break;
        case 'pause':
          if (data.user && canControl) { broadcastAction('pause', Number(data.t) || 0); void syncPlayback({ is_playing: false, playback_time: Number(data.t) || 0 }); }
          else if (data.user && !canControl) { post({ netfly: 'play' }); requestSync(); setLockBump((n) => n + 1); }
          break;
        case 'seeked':
          if (isLive) break;
          if (data.user && canControl) { broadcastAction('seek', Number(data.t) || 0); void syncPlayback({ playback_time: Number(data.t) || 0 }); }
          else if (data.user && !canControl) { requestSync(); setLockBump((n) => n + 1); }
          break;
        case 'locked-action':
          if (!canControl) { requestSync(); setLockBump((n) => n + 1); }
          break;
        case 'progress':
          readyRef.current = true;
          if (canControl) void syncPlayback({ playback_time: Number(data.t) || 0 });
          else if (!isLive) { const drift = Math.abs((Number(data.t) || 0) - (Number(playbackState.playback_time) || 0)); setSynced(drift < 2.5); }
          break;
        case 'error': failover(`error${data.detail ? ' · ' + data.detail : ''}`); break;
        default: break;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [canControl, isLive, broadcastAction, syncPlayback, requestSync, playbackState.playback_time, playbackState.is_playing, post, failover, sources, sourceIndex]);

  useEffect(() => { post({ netfly: 'lock', on: !canControl }); }, [canControl, post]);

  useEffect(() => {
    const stop = subscribeToKickEvents(currentRoom.id, () => { toast.error('Vous avez été retiré de la salle'); onClose(); });
    return stop;
  }, [currentRoom.id, onClose]);

  // Si ma ligne participant disparaît (expulsion déjà appliquée en base), je quitte aussi.
  const wasMember = useRef(false);
  useEffect(() => {
    if (me) wasMember.current = true;
    else if (wasMember.current && !amHost && participants.length > 0) { toast.error('Vous avez été retiré de la salle'); onClose(); }
  }, [me, amHost, participants.length, onClose]);

  useEffect(() => {
    const w = window as unknown as { __netflyRoomVolume?: (v: number) => void; __netflyRoomPause?: () => void };
    w.__netflyRoomVolume = (v: number) => post({ netfly: 'volume', v });
    w.__netflyRoomPause = () => { post({ netfly: 'pause' }); if (canControl) broadcastAction('pause', Number(playbackState.playback_time) || 0); };
    return () => { delete w.__netflyRoomVolume; delete w.__netflyRoomPause; };
  }, [post, canControl, broadcastAction, playbackState.playback_time]);

  useEffect(() => {
    const onFs = () => setStageFs(document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  async function quit() { await leaveRoom(currentRoom.id); onClose(); }
  function copyCode() { navigator.clipboard?.writeText(currentRoom.code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }).catch(() => toast.error('Copie impossible')); }
  function retry() { setDead(false); setTryIndex(0); readyRef.current = false; attemptRef.current = -1; switchedAtRef.current = Date.now(); }
  const handleForceSync = () => { requestSync(); toast.success('Synchronisation forcée', { duration: TOAST_DURATION }); };
  const toggleStageFs = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stageRef.current?.requestFullscreen?.().catch(() => toast.error('Plein écran indisponible'));
  };
  const cycleMobileSize = () => setMobileSize((s) => SIZES[(SIZES.indexOf(s) + 1) % SIZES.length]);

  async function toggleSharedControl() {
    const next = !sharedControl;
    const { error } = await supabase.from('watch_rooms').update({ shared_control: next } as never).eq('id', currentRoom.id);
    if (error) { toast.error('Impossible de changer le contrôle'); return; }
    setCurrentRoom((r) => ({ ...r, shared_control: next }));
    const name = readScoped('watch_party_name') || "L'hôte";
    void sendSystemMessage(currentRoom.id, next ? systemMessage('shared', `${name} a partagé le contrôle de la lecture`) : systemMessage('lock', `${name} a repris le contrôle de la lecture`));
  }

  const onExpiryChanged = useCallback((mode: ExpiryMode, expiresAt: string) => {
    setCurrentRoom((r) => ({ ...r, expiry_mode: mode, expires_at: expiresAt }));
  }, []);

  const kindLabel = isLive ? 'En direct' : currentRoom.media_type === 'series' ? 'Série' : 'Film';
  const roleLabel = (p: RoomParticipant) => (p.role === 'host' ? 'Hôte' : p.role === 'admin' ? 'Admin' : 'Spectateur');
  const membersPanel = showMembers && (
    <div className="wp-members glass" role="dialog" aria-label="Participants">
      <h4>Participants <small>{participants.length}</small></h4>
      {amHost && <button className={`glass-button !mb-2 !w-full !justify-center !py-2 !text-[12px] ${sharedControl ? 'glass-gold' : ''}`} onClick={() => void toggleSharedControl()}><Hand className="h-3.5 w-3.5" /> {sharedControl ? 'Contrôle partagé : activé' : 'Contrôle partagé : désactivé'}</button>}
      <ul>{participants.map((p) => {
        const isMe = p.participant_id === participantId;
        return <li key={p.id}>
          {/* P1-2 (Phase 5.5) : la PP (initiales) reste INTACTE — le badge de
             rôle (couronne SVG hôte, écusson admin) se place DEVANT le nom. */}
          <span className="wp-avatar">{initials(p.participant_name)}</span>
          <span className="wp-member-name">
            <RoleBadge role={p.role} />
            {p.participant_name}{isMe ? ' (vous)' : ''}<small>{roleLabel(p)}</small>
          </span>
          {amHost && !isMe && <button className="glass-button !py-1 !text-[11px]" onClick={() => { setShowMembers(false); setPermTarget(p); }}><Shield className="h-3 w-3" /> Gérer</button>}
        </li>;
      })}</ul>
    </div>
  );

  const showResync = !canControl && !!playerSrc && !dead;

  return <div className="fixed inset-0 z-[9000] flex flex-col bg-[#070707]">
    <header className="wp-room-head">
      <button onClick={quit} className="glass-icon" aria-label="Quitter la salle" title="Quitter la salle"><X className="h-5 w-5" strokeWidth={1.9} /></button>
      {currentRoom.cover_url && <img src={currentRoom.cover_url} alt="" className={`wp-room-cover ${isLive ? 'logo' : ''}`} />}
      <div className="min-w-0 flex-1"><p className="truncate text-[var(--fs-body)] font-semibold">{currentRoom.title || 'Aucun contenu'}</p><p className="flex items-center gap-2 text-[11px] text-white/55">{isLive ? <Radio className="h-3 w-3" /> : <Film className="h-3 w-3" />}{kindLabel}{!isLive && <span className={`wp-sync ${synced ? 'ok' : 'off'}`}>{synced ? 'Synchronisé' : 'Resynchronisation…'}</span>}{sharedControl && <span className="wp-sync ok">Contrôle partagé</span>}</p></div>
      <RoomTimer roomId={currentRoom.id} roomCode={currentRoom.code} mode={currentRoom.expiry_mode} expiresAt={currentRoom.expires_at} canConfigure={canConfigureTimer} onChanged={onExpiryChanged} />
      <button onClick={copyCode} className={`glass-button !py-1.5 !text-xs ${copied ? 'glass-gold' : ''}`} title="Copier le code">{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{currentRoom.code}</button>
      <button className="wp-avatars" onClick={() => setShowMembers((v) => !v)} aria-expanded={showMembers} aria-label="Participants">{participants.slice(0, 5).map((p) => <span key={p.id} className="wp-avatar" title={`${p.participant_name} · ${roleLabel(p)}`}>{initials(p.participant_name)}</span>)}{participants.length > 5 && <span className="wp-avatar more">+{participants.length - 5}</span>}</button>
      {sources.length > 1 && <button onClick={() => setShowSources((v) => !v)} className="glass-icon" title="Sources"><List className="h-4 w-4" /></button>}
      {canChangeMedia && <button onClick={() => setShowSelector(true)} className="glass-icon" title="Contenu"><Film className="h-4 w-4" /></button>}
      <button onClick={() => setShowChat((v) => !v)} className={`glass-icon ${showChat ? 'glass-gold' : ''}`} title="Discussion"><MessageCircle className="h-4 w-4" /></button>
    </header>

    {membersPanel}
    {showSources && sources.length > 1 && <div className="wp-sources" role="dialog" aria-label="Sources">
      <h4>Sources <small>{sources.length}</small></h4>
      {sources.map((s, i) => {
        const v = shortVersion(s.version);
        return <button key={`${s.url}-${i}`} onClick={() => { setSourceIndex(i); setShowSources(false); readyRef.current = false; }} className={`wp-src-it ${i === sourceIndex ? 'sel' : ''}`}>
          <span>{s.player}{v ? <small>{v}</small> : null}</span>
          <Check className="ck h-[18px] w-[18px]" strokeWidth={2.4} />
        </button>;
      })}
    </div>}

    <div className={`wp-stack relative flex min-h-0 flex-1 chat-${mobileSize}`}>
      <main ref={stageRef} className="wp-stage relative min-w-0 flex-1 bg-black">
        {playerSrc && !dead ? <iframe key={playerSrc} ref={frameRef} src={playerSrc} title="Netfly Player" className="h-full w-full border-0" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen />
        : dead ? <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center"><span className="glass-icon !h-16 !w-16"><Radio className="h-7 w-7 text-[var(--gold-bright)]" strokeWidth={1.6} /></span><div><p className="text-[var(--fs-body)] font-semibold">Cette source ne répond pas</p><p className="mt-1 text-[var(--fs-meta)] text-white/55">Le flux ne répond pas. Essayez une autre chaîne ou réessayez.</p></div><div className="flex gap-2"><button onClick={retry} className="glass-button glass-gold">Réessayer</button>{canChangeMedia && <button onClick={() => setShowSelector(true)} className="glass-button">Autre contenu</button>}</div></div>
        : <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center"><span className="glass-icon !h-16 !w-16"><Film className="h-7 w-7 text-[var(--gold-bright)]" strokeWidth={1.6} /></span><div><p className="text-[var(--fs-body)] font-semibold">Aucun contenu dans cette salle</p><p className="mt-1 text-[var(--fs-meta)] text-white/55">{canChangeMedia ? 'Choisissez un film, une série ou une chaîne en direct.' : "L'hôte va choisir un contenu."}</p></div>{canChangeMedia && <button onClick={() => setShowSelector(true)} className="glass-button-primary" style={{ padding: '11px 24px' }}><Film className="h-4 w-4" /> Choisir un contenu</button>}</div>}
        {overlayOn && <OverlayChat roomId={currentRoom.id} />}
        {showResync && <button onClick={handleForceSync} className="wp-resync" title="Forcer la synchro" aria-label="Forcer la synchro"><RefreshCcw className="h-3.5 w-3.5" /> Synchro</button>}
        {stageFs && <button onClick={toggleStageFs} className="wp-resync !right-auto !left-3 !top-3 !bottom-auto" aria-label="Quitter le plein écran"><Minimize className="h-3.5 w-3.5" /></button>}
        <FadeHint trigger={lockBump}>Seul l'hôte contrôle la lecture</FadeHint>
      </main>
      {showChat && <div className="wp-grip-v" aria-hidden="true" onPointerDown={(e) => {
        e.preventDefault(); const startY = e.clientY;
        const up = (ev: PointerEvent) => {
          const dy = ev.clientY - startY;
          if (dy > 40) setMobileSize((s) => (s === 'tall' ? 'normal' : 'short'));
          else if (dy < -40) setMobileSize((s) => (s === 'short' ? 'normal' : 'tall'));
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointerup', up);
      }} />}
      {showChat && <aside className="wp-side"><div className="flex h-full flex-col"><div className="flex items-center justify-between gap-2 px-3 py-2">
        <button onClick={() => setShowMembers((v) => !v)} className="flex items-center gap-2 text-[13px] font-semibold"><Users className="h-4 w-4 text-[var(--gold-bright)]" /> {participants.length}</button>
        <div className="flex items-center gap-1">
          <button onClick={() => setOverlayOn((v) => !v)} aria-pressed={overlayOn} className="wp-tool wp-ov-toggle !h-8 !w-8" title={overlayOn ? 'Masquer le chat sur la vidéo' : 'Afficher le chat sur la vidéo'}><MessagesSquare className="h-4 w-4" /></button>
          <button onClick={toggleStageFs} className="wp-tool !h-8 !w-8" title="Plein écran avec le chat sur la vidéo"><Maximize className="h-4 w-4" /></button>
          <button onClick={() => setShowChat(false)} className="wp-tool !h-8 !w-8" aria-label="Fermer la discussion"><X className="h-4 w-4" /></button>
        </div>
      </div><div className="min-h-0 flex-1"><ChatPanel roomId={currentRoom.id} onCycleMobileSize={cycleMobileSize} /></div></div></aside>}
    </div>

    <ContentSelectorModal isOpen={showSelector} onClose={() => setShowSelector(false)} onSelectContent={async (content) => {
      setShowSelector(false); setLiveSources(content.streamingOptions || [{ url: content.mediaUrl, player: 'Direct', version: '' }]);
      setSourceIndex(0); setTryIndex(0); setDead(false); readyRef.current = false; attemptRef.current = -1; switchedAtRef.current = Date.now();
      await updateRoomMedia(currentRoom.id, content.title, content.mediaUrl, content.mediaType, content.coverUrl);
      setCurrentRoom((r) => ({ ...r, title: content.title, media_url: content.mediaUrl, media_type: content.mediaType, cover_url: content.coverUrl || null, playback_time: 0, is_playing: false }));
      void sendSystemMessage(currentRoom.id, systemMessage('clap', `${readScoped('watch_party_name') || 'Quelqu\'un'} a lancé « ${content.title} »`));
    }} />
    {permTarget && <PermissionsModal isOpen onClose={() => setPermTarget(null)} participant={permTarget} roomId={currentRoom.id} isCurrentUserHost={amHost} />}
  </div>;
}
