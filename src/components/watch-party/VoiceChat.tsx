import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff, Headphones } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { getParticipantId } from '@/lib/watch-party';

/**
 * Chat vocal de la Watch Party.
 *
 * - Audio pair-à-pair WebRTC (aucun flux audio ne passe par nos serveurs).
 * - Signalisation via Supabase Realtime (canal voice-<roomId>).
 * - Le film tourne dans l'iframe du Netfly Player : on ne touche jamais à une
 *   balise <video> de la page, on pilote le Player par messages via les
 *   fonctions exposées par la salle (window.__netflyRoomVolume / __netflyRoomPause).
 *     duck  : le son du film baisse à 20 % pendant qu'on parle, puis remonte ;
 *     keep  : on ne touche pas au film ;
 *     pause : la première voix détectée met le film en pause pour tout le monde.
 * Limite : en mesh, au-delà de ~6 personnes la qualité baisse.
 */

type Mode = 'duck' | 'keep' | 'pause';
type Signal =
  | { kind: 'hello'; from: string; name: string }
  | { kind: 'offer' | 'answer'; from: string; to: string; sdp: RTCSessionDescriptionInit; name?: string }
  | { kind: 'ice'; from: string; to: string; candidate: RTCIceCandidateInit }
  | { kind: 'bye'; from: string }
  | { kind: 'voice-pause'; from: string; name: string };

const ICE: RTCConfiguration = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
};
const MODE_KEY = 'netfly_voice_mode';
const THRESHOLD = 0.045; // niveau RMS considéré comme de la voix
const HOLD_MS = 900;
const DUCK_LEVEL = 0.2;

type RoomBridge = { __netflyRoomVolume?: (v: number) => void; __netflyRoomPause?: () => void };

function roomBridge(): RoomBridge {
  return window as unknown as RoomBridge;
}

/** Envoie un volume (0..1) au Player de la salle. */
function setFilmVolume(v: number) {
  roomBridge().__netflyRoomVolume?.(Math.max(0, Math.min(1, v)));
}

/** Met le film en pause pour toute la salle (si on en a le droit). */
function pauseFilm() {
  roomBridge().__netflyRoomPause?.();
}

function rms(analyser: AnalyserNode, buf: Float32Array) {
  analyser.getFloatTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

export default function VoiceChat({ roomId, myName }: { roomId: string; myName: string }) {
  const me = getParticipantId();
  const [joined, setJoined] = useState(false);
  const [muted, setMuted] = useState(false);
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) as Mode) || 'duck');
  const [peers, setPeers] = useState<Record<string, { name: string; talking: boolean }>>({});
  const [meTalking, setMeTalking] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const pcs = useRef(new Map<string, RTCPeerConnection>());
  const names = useRef(new Map<string, string>());
  const chanRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const analysers = useRef(new Map<string, AnalyserNode>());
  const lastVoice = useRef(0);
  // Volume du film suivi en mémoire (on ne peut pas le lire dans l'iframe).
  const filmVolume = useRef(1);
  const lastSent = useRef(1);
  const modeRef = useRef(mode);
  const pausedByVoice = useRef(0);

  useEffect(() => {
    modeRef.current = mode;
    localStorage.setItem(MODE_KEY, mode);
    if (mode !== 'duck' && filmVolume.current !== 1) {
      filmVolume.current = 1;
      lastSent.current = 1;
      setFilmVolume(1);
    }
  }, [mode]);

  const send = useCallback((payload: Signal) => {
    chanRef.current?.send({ type: 'broadcast', event: 'voice', payload });
  }, []);

  const attachAnalyser = useCallback((id: string, stream: MediaStream) => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    analysers.current.set(id, an);
  }, []);

  const dropPeer = useCallback((id: string) => {
    pcs.current.get(id)?.close();
    pcs.current.delete(id);
    analysers.current.delete(id);
    document.querySelectorAll(`audio[data-peer="${id}"]`).forEach((a) => a.remove());
    setPeers((p) => {
      const n = { ...p };
      delete n[id];
      return n;
    });
  }, []);

  const makePeer = useCallback(
    (id: string) => {
      let pc = pcs.current.get(id);
      if (pc) return pc;
      pc = new RTCPeerConnection(ICE);
      pcs.current.set(id, pc);
      streamRef.current?.getTracks().forEach((t) => pc!.addTrack(t, streamRef.current!));
      pc.onicecandidate = (e) => {
        if (e.candidate) send({ kind: 'ice', from: me, to: id, candidate: e.candidate.toJSON() });
      };
      pc.ontrack = (e) => {
        const stream = e.streams[0];
        const audio = new Audio();
        audio.srcObject = stream;
        audio.autoplay = true;
        audio.dataset.peer = id;
        audio.play().catch(() => undefined);
        attachAnalyser(id, stream);
        setPeers((p) => ({ ...p, [id]: { name: names.current.get(id) || '?', talking: false } }));
      };
      pc.onconnectionstatechange = () => {
        if (['failed', 'closed', 'disconnected'].includes(pc!.connectionState)) dropPeer(id);
      };
      return pc;
    },
    [me, send, attachAnalyser, dropPeer]
  );

  const leave = useCallback(() => {
    send({ kind: 'bye', from: me });
    pcs.current.forEach((pc) => pc.close());
    pcs.current.clear();
    analysers.current.clear();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (chanRef.current) supabase.removeChannel(chanRef.current);
    chanRef.current = null;
    ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
    if (filmVolume.current !== 1) setFilmVolume(1);
    filmVolume.current = 1;
    lastSent.current = 1;
    setPeers({});
    setJoined(false);
  }, [me, send]);

  const join = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      ctxRef.current = new AudioContext();
      attachAnalyser(me, stream);

      const ch = supabase.channel(`voice-${roomId}`, { config: { broadcast: { self: false } } });
      ch.on('broadcast', { event: 'voice' }, async ({ payload }) => {
        const msg = payload as Signal;
        if (msg.from === me) return;
        if (msg.kind === 'hello') {
          names.current.set(msg.from, msg.name);
          const pc = makePeer(msg.from);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          send({ kind: 'offer', from: me, to: msg.from, sdp: offer, name: myName });
        } else if (msg.kind === 'offer' && msg.to === me) {
          if (msg.name) names.current.set(msg.from, msg.name);
          const pc = makePeer(msg.from);
          await pc.setRemoteDescription(msg.sdp);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          send({ kind: 'answer', from: me, to: msg.from, sdp: answer });
        } else if (msg.kind === 'answer' && msg.to === me) {
          await pcs.current.get(msg.from)?.setRemoteDescription(msg.sdp);
        } else if (msg.kind === 'ice' && msg.to === me) {
          await pcs.current.get(msg.from)?.addIceCandidate(msg.candidate).catch(() => undefined);
        } else if (msg.kind === 'bye') {
          dropPeer(msg.from);
        } else if (msg.kind === 'voice-pause') {
          pauseFilm();
          toast.info(`${msg.name} parle : film en pause`);
        }
      });
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') send({ kind: 'hello', from: me, name: myName });
      });
      chanRef.current = ch;
      setJoined(true);
    } catch {
      toast.error("Micro refusé : autorise l'accès au micro dans ton navigateur.");
    }
  };

  // Boucle de détection de voix + pilotage du film
  useEffect(() => {
    if (!joined) return;
    const buf = new Float32Array(512);
    let raf = 0;
    const tick = () => {
      const now = performance.now();
      let anyone = false;
      const talking: Record<string, boolean> = {};
      analysers.current.forEach((an, id) => {
        const on = !(id === me && muted) && rms(an, buf) > THRESHOLD;
        talking[id] = on;
        if (on) anyone = true;
      });
      setMeTalking(!!talking[me]);
      setPeers((p) => {
        let changed = false;
        const n = { ...p };
        Object.keys(n).forEach((id) => {
          if (n[id].talking !== !!talking[id]) {
            n[id] = { ...n[id], talking: !!talking[id] };
            changed = true;
          }
        });
        return changed ? n : p;
      });

      if (anyone) lastVoice.current = now;
      const active = now - lastVoice.current < HOLD_MS;
      const m = modeRef.current;

      if (m === 'duck') {
        const target = active ? DUCK_LEVEL : 1;
        filmVolume.current += (target - filmVolume.current) * 0.15; // fondu doux
        // On n'envoie un message que si le volume a vraiment bougé.
        if (Math.abs(filmVolume.current - lastSent.current) > 0.02) {
          lastSent.current = filmVolume.current;
          setFilmVolume(filmVolume.current);
        }
      }

      if (m === 'pause' && talking[me] && now - pausedByVoice.current > 4000) {
        pausedByVoice.current = now;
        pauseFilm();
        send({ kind: 'voice-pause', from: me, name: myName });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [joined, muted, me, myName, send]);

  useEffect(() => {
    streamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  }, [muted]);

  useEffect(() => () => leave(), [leave]);

  if (!joined) {
    return (
      <div className="wp-voice">
        <button onClick={join} className="glass-button !py-1.5 !px-3 text-xs">
          <Headphones className="h-3.5 w-3.5" /> Rejoindre le vocal
        </button>
      </div>
    );
  }

  return (
    <div className="wp-voice">
      <button
        onClick={() => setMuted((m) => !m)}
        className={`wp-tool ${muted ? '' : 'on'}`}
        title={muted ? 'Activer le micro' : 'Couper le micro'}
      >
        {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
      </button>
      <span className={`wp-voice-peer ${meTalking ? 'talking' : ''}`} title="Toi">
        {myName.charAt(0).toUpperCase()}
      </span>
      {Object.entries(peers).map(([id, p]) => (
        <span key={id} className={`wp-voice-peer ${p.talking ? 'talking' : ''}`} title={p.name}>
          {p.name.charAt(0).toUpperCase()}
        </span>
      ))}
      <div className="wp-seg ml-auto" role="radiogroup" aria-label="Quand quelqu'un parle">
        <button className={mode === 'duck' ? 'on' : ''} onClick={() => setMode('duck')} title="Baisser le son du film quand quelqu'un parle">
          Atténuer
        </button>
        <button className={mode === 'keep' ? 'on' : ''} onClick={() => setMode('keep')} title="Ne pas toucher au film">
          Normal
        </button>
        <button className={mode === 'pause' ? 'on' : ''} onClick={() => setMode('pause')} title="Mettre le film en pause pour tout le monde quand tu parles">
          Pause
        </button>
      </div>
      <button onClick={leave} className="wp-tool" title="Quitter le vocal">
        <PhoneOff className="h-4 w-4 text-[#ff6b68]" />
      </button>
    </div>
  );
}
