import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Maximize2, Minimize2, CalendarClock, ListVideo, Check, Loader2, PlayCircle, PictureInPicture2, ChevronDown, ChevronUp, Headphones } from 'lucide-react';
import { buildPlayerUrl, isPlayerMessage, postToPlayer, extractDirectStream, isExtractableHoster, proxyMediaUrl, type BridgeKind, type BridgeSource } from '@/lib/player-bridge';
import { launchNativePlayer, isAndroidShell } from '@/lib/native-player-launch';
import { toggleNativePip, requestAndroidPip, setShellFullscreen, nativePipDragStart } from '@/lib/native-fullscreen';
import { getSkipSegments } from '@/lib/skip-segments';
import { getSubtitleTracks, subtitleContentUrl, subtitleLangLabel } from '@/lib/subtitle-tracks';
import { externalAudioFor } from '@/lib/audio-sources';
import { audioTrackCandidates, extractServerAudio, clampOffset, langLabel, type AudioTrackCandidate, type AudioMixState } from '@/lib/audio-mix';
import {
  declaredHeight,
  hosterOf,
  knownAlive,
  isVerifiedDead,
  markAlive,
  markDead,
  markDeadVerified,
  measuredHeight,
  probeAll,
  probeFresh,
  probedHeight,
  probedHeights,
  recordMeasuredHeight,
  snapHeight,
} from '@/lib/source-meta';
import { pipSession, exitPip } from '@/lib/pip-store';
import { seekOnProgress, seekOnSeeked, seekOnSeekStart, seekOnSkipRequested, seekOnError, ttffOnFirstFrame } from '@/lib/seek-metrics';
import '@/styles/player-bridge.css';
import '@/styles/player-live.css';
import { APK_URL } from '@/lib/native-download';
import { prepareTorrentPlay, heartbeatTorrentPlay, stopTorrentPlay, isTorrentUrl } from '@/lib/native-torrent';
import { isNativeShell } from '@/lib/native-shell';
// P5.10 B-1.1 — le flux loopback du moteur torrent (127.0.0.1:<port>/torrents/…)
// est un flux DIRECT. La copie locale d'isDirectStream ne le reconnaissait pas
// (seul native-sources-pure.ts l'avait) : le flux torrent RÉSOLU restait
// compté « 0 directes » avec badge « Lecteur externe » — contradiction
// exacte des captures (« 12 sources (0 directes, 12 externes) · Torrentio ·
// 445 seeders · flux direct »).
import { isLoopbackStream } from '@/lib/native-sources-pure';
// P56 (5.5 réparation) — les sources torrent Stremio du menu Sources étaient
// SILENCIEUSEMENT mortes : l'effect référence resolveImdbId/stremioStreams/
// StremioTorrent/torrentLabel qui n'étaient PAS importés (ReferenceError
// avalée par le .catch). L'import manquant est rétabli.
import { resolveImdbId, stremioStreams, torrentLabel, type StremioTorrent } from '@/lib/stremio';
// P0-REG (mission 19/12) : état SYNCHRONE de la cascade plugin (registre
// module). Lu au rendu : si la recherche est encore en cours, la carte
// « Bientôt disponible » est INTERDITE — c'est elle qui mentait sur Vikings
// (modal dès t+4,8 s alors que Movix livrait 10 sources à t+40 s).
import { liveCascadeState } from '@/lib/plugin-sources';
// P0-1 Fix 1.2 (5.11) — logs in-app + bouton « Copier les logs » de la carte d'échec.
import { copyRecentLogs, logDiag } from '@/lib/telemetry';
import { toast } from 'sonner';

/**
 * Pont unique vers le Netfly Player (service séparé). Utilisé partout :
 * films, épisodes, bande-annonce, Live TV, Watch Party (via frameRef).
 *
 * Skip Intro / Outro, sous-titres et audio externe : si `titleToken` est
 * fourni, le Player demande `skip-need` / `subtitle-need`. `audio-need` est
 * indépendant du catalogue : il utilise les autres sources MP4 du même titre
 * (par exemple la VF Uqload sur une vidéo VO 1080p).
 *
 * Menu Qualité « Par source » : dès le montage, chaque source directe est
 * sondée (master HLS → RESOLUTION, MP4 → boîte tkhd). La liste est renvoyée au
 * Player après chaque lot de 3 sondes : plus de « [?] » à cliquer pour révéler
 * la résolution. La hauteur mesurée en lecture (`source-resolution`) reste
 * prioritaire.
 */
const START_TIMEOUT = 15000;

function stripRelay(url: string): string {
  let out = url;
  for (let i = 0; i < 3; i++) {
    try {
      const u = new URL(out, window.location.href);
      const inner = u.searchParams.get('url');
      if (/\/player\/stream\/?$/i.test(u.pathname) && inner) out = inner;
      // P0-REG : déballer aussi nos relais /vstream et /relay — les badges du
      // menu Sources (hébergeur, type hls/mp4) montrent l'hébergeur RÉEL
      // (Wiflix, Uqload…) jamais « Railway ».
      else if (/^\/vstream$|^\/relay$/i.test(u.pathname) && inner) out = inner;
      else break;
    } catch { break; }
  }
  return out;
}
const REDIRECTORS = /(^|\.)(jmp2\.uk|tinyurl\.com|bit\.ly|is\.gd|rb\.gy|cutt\.ly|shorturl\.at|t\.co)$/i;
function isRedirector(url: string) { try { return REDIRECTORS.test(new URL(url).hostname); } catch { return false; } }
// PHASE 8.2 : les conteneurs MKV/WebM/M4V sont des flux directs (mpv/EXE et
// ExoPlayer/APK lisent H.264/H.265/AV1 + AC3/EAC3/DTS ; le lecteur web lit les
// variantes compatibles). Sans eux, un flux .mkv était routé vers une iframe.
export function isDirectStream(url: string) {
  // P5.10 B-1.1 : un magnet n'est JAMAIS un flux direct — il doit passer par
  // le moteur natif (invoke torrent_add), jamais une iframe ni une URL.
  if (/^magnet:/i.test(String(url || '').trim())) return false;
  // P5.10 B-1.1 : le flux Range 206 loopback du moteur librqbit = direct.
  return isLoopbackStream(url) || /\.m3u8|\.mp4(\?|#|$)|\.mkv(\?|#|$)|\.webm(\?|#|$)|\.m4v(\?|#|$)|mpegurl|\/player\/stream\?|\.ts(\?|$)/i.test(url) || isRedirector(url);
}
// P0-2 (Phase 5.3) — retour utilisateur : « flux direct dupliqué deux fois dans
// le résumé des sources ». Deux URL différentes du MÊME hébergeur/langue/qualité
// affichaient deux lignes identiques (« Uqload · vf360p · Flux direct » × 2).
// Dé-dup sémantique : même hoster + même langue + même qualité déclarée = une
// seule ligne (la première). Des hosts différents restent tous listés.
function expand(list: BridgeSource[]): BridgeSource[] {
  const seen=new Set<string>(),seenSem=new Set<string>(),out:BridgeSource[]=[];
  for(const s of list){
    const url=stripRelay(s.url);
    if(seen.has(url))continue;
    seen.add(url);
    const hoster=(hosterOf(url)||'').toLowerCase();
    const lang=(s.lang||'').toUpperCase();
    const quality=(s as {quality?:string}).quality||'';
    const sem=`${hoster}|${lang}|${quality.toLowerCase()}`;
    if(hoster&&seenSem.has(sem))continue;
    if(hoster)seenSem.add(sem);
    out.push({...s,url});
  }
  return out;
}

function heightOf(s: BridgeSource): number | undefined {
  const quality = (s as { quality?: string }).quality;
  return measuredHeight(s.url) ?? probedHeight(s.url) ?? declaredHeight(quality, s.label);
}
function describe(list: BridgeSource[]) {
  return list.map(s => {
    const quality = (s as { quality?: string }).quality;
    // P0-REG : hébergeur/type calculés sur l'URL RÉELLE (relais déballés).
    const real = stripRelay(s.url);
    return {
      label: s.label,
      lang: s.lang,
      quality,
      type: /\.m3u8|mpegurl/i.test(real) ? 'hls' : /\.mp4/i.test(real) ? 'mp4' : 'embed',
      hoster: hosterOf(real),
      height: heightOf(s),
      heights: probedHeights(s.url),
      ok: knownAlive(s.url),
    };
  });
}

interface Props {
  sources: BridgeSource[]; title: string; sub?: string; kind?: BridgeKind; startAt?: number; description?: string; poster?: string;
  onClose: () => void; onProgress?: (t:number,d:number|null)=>void; onEnded?:()=>void; onWatchParty?:()=>void;
  frameRef?: React.MutableRefObject<HTMLIFrameElement|null>; onMessage?:(m:Record<string,unknown>)=>void; inline?:boolean;
  titleToken?:string; season?:number; episode?:number; hasNext?:boolean; onNextEpisode?:()=>void;
  /** Les sources sont encore en cours de résolution (vrai catalogue lent). */
  loading?:boolean;
  /** Phase 3.3 (Bloc E) — relance demandée par la carte d'échec (Live TV :
  * « Réessayer » re-résout côté BFF sans fermer le lecteur). */
  onRetry?:()=>void;
  /** CHANTIER 1 (QA 2026-12-17) — PiP piloté PAR le PipHost racine : le composant
   * reste le MÊME arbre DOM (classes/style seulement) — l'iframe ne se recharge
   * pas quand on bascule vignette ↔ lecteur complet. */
  pipActive?:boolean;
  pipStyle?:React.CSSProperties;
  pipDrag?:{onPointerDown?:(e:React.PointerEvent)=>void;onPointerMove?:(e:React.PointerEvent)=>void;onPointerUp?:(e:React.PointerEvent)=>void};
  /** Bascule vignette ↔ lecteur complet pilotée par l'hôte (PipHost). */
  onPipToggle?:()=>void;
  /** Web : demande d'ouverture de la session PiP GLOBALE (PipHost à la racine).
   * Retourne true si la session est acceptée — l'appelant ferme alors ce lecteur. */
  onEnterPip?:(t:number)=>boolean;
}
type View='player'|'embed'|'extract'|'probe';

/**
 * QA 2026-12 (clics fantômes) : en mode cinéma la barre fenêtre chevauche la
 * zone des boutons du lecteur distant — le pointeur traverse et les taps
 * visés au lecteur ouvrent nos boutons. Le conteneur devient pointer-transparent,
 * seuls les boutons restent cliquables.
 */

export default function PlayerBridge({sources,title,sub,kind='movie',startAt=0,description,poster,onClose,onProgress,onEnded,onWatchParty,frameRef,onMessage,inline,onRetry,titleToken,season,episode,hasNext,onNextEpisode,loading,pipActive,pipStyle,pipDrag,onPipToggle,onEnterPip}:Props){
  const ownRef=useRef<HTMLIFrameElement|null>(null),ref=frameRef??ownRef;
  const torrentPlayIdRef=useRef<string|null>(null);
  const torrentFileNameRef=useRef<string|null>(null);
  const torrentHeartbeatRef=useRef<number|null>(null);
  useEffect(()=>()=>{
    if(torrentHeartbeatRef.current!==null)window.clearInterval(torrentHeartbeatRef.current);
    const playId=torrentPlayIdRef.current;
    torrentPlayIdRef.current=null;
    torrentFileNameRef.current=null;
    if(playId)void stopTorrentPlay(playId).catch(error=>console.warn('[torrent] arrêt session PLAY échoué',error));
  },[]);
  // CHANTIER 4 (QA 2026-12) : sources issues des plugins .cs3 du profil
  // (profile_repos), exécutées RÉELLEMENT côté serveur (BFF -> résolveur JVM
  // dex2jvm). Append à la FIN de la liste : elles apparaissent dans le menu
  // Sources sans hijacker la lecture en cours. Échec = silencieux.
  // P0-2 (mission régression 19/12) : CASCADE TEMPS RÉEL — chaque source
  // plugin est appéndue DÈS SA LIVRAISON (pluginSourcesForTitleLive) au lieu
  // d'un seul setState après le allSettled des 4 dépôts (3-5 min d'attente à
  // « 1 source (1 directe) »). Compteur live « Sources en cours : X/Y ».
  const [pluginList,setPluginList]=useState<BridgeSource[]>([]);
  // P0-2 : progression live des dépôts (compteur « Sources en cours : X/Y »).
  // Chaque dépôt change d'état (search -> links -> done|fail) : le compteur
  // compte les dépôts ARRIVÉS AU BOUT (done|fail), pas chaque transition.
  const repoStatesRef=useRef<Record<string,string>>({});
  const [pluginProg,setPluginProg]=useState<{total:number;done:number}>({total:0,done:0});
  const pluginDoneRef=useRef<string>('');
  useEffect(()=>{
    const key=`${title}|${kind}|${season||0}x${episode||0}`;
    if(!title||kind==='trailer'||isAndroidShell())return;
    if(pluginDoneRef.current===key)return;
    pluginDoneRef.current=key;
    let alive=true;
    // P0-2 : délai réduit 12 s -> 3 s. Seul le DÉMARRAGE de la lecture passe
    // avant ; les plugins doivent donner des sources en < 30 s (mission).
    const t=window.setTimeout(async()=>{
      try{
        const {loadProfileRepos}=await import('@/lib/native-extensions');
        const enabled=(await loadProfileRepos()).filter(r=>r.enabled).map(r=>r.url);
        if(!enabled.length)return;
        const {pluginSourcesForTitleLive}=await import('@/lib/plugin-sources');
        // Mission 19/12 (PREUVE 1) : TOUS les dépôts activés sont passés — la
        // priorisation (Senpai -> Movix -> Phisher -> autres) et la limite à
        // 4 dépôts vivent dans plugin-sources.
        // P0-REG : le registre module rejoue l'instantané — une réouverture
        // ne repart JAMAIS de zéro (règle « Fermer ne tue pas la recherche »).
        repoStatesRef.current={};
        setPluginProg({total:Math.min(4,enabled.length),done:0});
        let appended=0;
        await pluginSourcesForTitleLive({title,season,episode,repos:enabled},{
          onSource:(p)=>{
            if(!alive)return;
            appended++;
            // P0-REG : le referer exigé par l'hébergeur voyage AVEC la source
            // (routage relais décidé dans la memo `base` ci-dessous).
            const src:BridgeSource={url:p.url,label:`${p.hoster} · plugin${p.direct?'':' · lecteur'}`,lang:p.lang||undefined,quality:p.quality||undefined,referer:p.referer};
            setPluginList(prev=>{
              // Dedup vs plugins déjà appendés : jamais deux lignes identiques
              // dans le menu pendant la cascade (le dedup global vit dans base).
              const seen=new Set(prev.map(x=>x.url));
              if(seen.has(src.url))return prev;
              return [...prev,src];
            });
          },
          onRepoState:(r)=>{
            if(!alive)return;
            repoStatesRef.current[r.repo]=r.state;
            const done=Object.values(repoStatesRef.current).filter(v=>v==='done'||v==='fail').length;
            setPluginProg(p=>({total:Math.max(p.total,4),done}));
            console.log(`[plugin-sources] dépôt ${r.state} (${r.repo.slice(0,60)})`);
          },
        });
        if(alive&&appended)console.log(`[plugin-sources] ${appended} source(s) plugin pour « ${title} »`);
        // P0-REG (règle B) : cascade finie et 0 source plugin — si la liste est
        // TOUJOURS vide, c'est le SEUL moment légal pour la carte d'échec
        // (« Bientôt disponible » après recherche réellement terminée).
        else if(alive&&!listRef.current.length)window.setTimeout(()=>{if(alive&&nextRef.current)nextRef.current();},800);
      }catch{/* échec plugin silencieux */}
    },3_000);
    return()=>{alive=false;window.clearTimeout(t);};
  },[title,kind,season,episode]);
  const base=useMemo(()=>{const seen=new Set<string>();const out:BridgeSource[]=[];for(const s of [...expand(sources.filter(s=>s&&/^https?:\/\//i.test(s.url))),...pluginList]){if(seen.has(s.url))continue;seen.add(s.url);
    // P0-REG (mission 19/12) : routage par source — une source dont l'hébergeur
    // exige un Referer est réécrite vers le relais même-origine (HLS ->
    // /vstream?ref=, MP4 -> /relay?ref= Range pipé). Preuve mesurée : sans lui,
    // 403 / playlist promo / CORS ERR_FAILED — d'où la cascade d'échecs.
    const proxied=proxyMediaUrl(s.url,(s as {referer?:string}).referer);
    out.push(proxied!==s.url?{...s,url:proxied}:s);
  }return out;},[sources,pluginList]);
  // Règle d'or « flux directs par défaut » : chaque source hébergeur (iframe)
  // est résolue côté BFF (/extract -> extracteurs Onyx). Quand un flux direct
  // arrive, elle REMPLACE l'iframe dans la liste — le lecteur d'un site
  // hébergeur ne subsiste que si TOUTES les extractions ont échoué.
  const [extracted,setExtracted]=useState<Record<string,BridgeSource>>({});
  const extractTried=useRef<Set<string>>(new Set());
  // QA 2026-12 : pendant la résolution BFF d'une source hébergeur, on affiche
  // un écran « Extraction du flux direct » — PLUS JAMAIS l'iframe hébergeur en
  // attendant. L'iframe ne peut apparaître qu'après échec de TOUTES les
  // tentatives d'extraction de la source courante (dernier recours documenté).
  // Clé = URL d'ORIGINE (expand() garantit l'unicité) : stable quand la liste
  // est remplacée en plein vol (lot « early » puis liste complète).
  const extractPendingRef=useRef<Set<string>>(new Set());
  const [extractPending,setExtractPending]=useState<Set<string>>(new Set());
  const markPending=(urls:string[])=>{urls.forEach(u=>extractPendingRef.current.add(u));setExtractPending(new Set(extractPendingRef.current));};
  const unmarkPending=(url:string)=>{extractPendingRef.current.delete(url);setExtractPending(new Set(extractPendingRef.current));};
  // QA 2026-12-17 (run 49980352707) — les travaux d'extraction SURVIVENT aux
  // remplacements de liste : TitleDetail pousse le lot « early » puis REMPLACE
  // la liste par le lot complet (nouvelle identité d'objet). L'ancien effet
  // tuait ses workers en cours (alive=false) et extractTried empêchait tout
  // redémarrage : les extractions réussies n'atteignaient jamais le menu
  // Sources (compteur « 2 directes » au lieu de 3) et le 2e lot d'embeds ne
  // partait jamais. Désormais file + promesses vivent dans des refs et les
  // résultats s'appliquent à leur arrivée, liste remplacée ou non.
  const extractJobsRef=useRef<Map<string,Promise<{url:string;label?:string}|null>>>(new Map());
  const extractQueueRef=useRef<{s:BridgeSource}[]>([]);
  const extractRunningRef=useRef(0);
  // QA 2026-12 (crashs APK) — REMPLACÉ par la politique P0-3 (mission régression
  // 19/12) : la lecture reste DANS la WebView ; ExoPlayer uniquement sur opt-in
  // explicite (modal MKV de l'APK). nativeLaunched/nativesBusy ne servent plus
  // qu'à ce chemin opt-in.
  const isApk=isAndroidShell();
  const [nativeLaunched,setNativeLaunched]=useState(false);
  const [nativeBusy,setNativeBusy]=useState(false);
  // P0-3 : modal « Lire dans le lecteur natif ? » (APK, MKV uniquement) —
  // bouton « Continuer dans la PWA » = lecture in-app, jamais d'Activity externe.
  const [nativeAsk,setNativeAsk]=useState<{url:string;label:string}|null>(null);
  const nativeAskRef=useRef<{url:string;label:string}|null>(null);nativeAskRef.current=nativeAsk;
  // Feature C : modal « Utilisez l'app native » pour un torrent cliqué en PWA.
  const [torrentNativeAsk,setTorrentNativeAsk]=useState<string|null>(null);
  // P5.10 B-1.4 — « Le moteur torrent démarre… » : un magnet met 20-30 s
  // (métadonnées + premières pièces) AVANT la première image. L'ancien
  // watchdog de 15 s tirait la carte « Aucune source ne répond » PENDANT que
  // le moteur préparait le flux (captures APK : erreur affichée avant le
  // player + écran noir 0:00/0:00). Overlay honnête + watchdog dédié 45 s.
  const [torrentStarting,setTorrentStarting]=useState(false);
  const [torrentFailureReason,setTorrentFailureReason]=useState('');
  const lastTorrentRef=useRef(false);
  // Feature C (mission Phase 2) : torrents Stremio (Torrentio/MediaFusion/
  // Comet) ajoutés APPEND-ONLY au menu Sources — jamais de doublon d'URL, le
  // badge violet « Torrent » est déjà rendu par le menu (CHANTIER 15).
  const [stremioSources,setStremioSources]=useState<BridgeSource[]>([]);
  const stremioAskedRef=useRef(false);
  const list=useMemo(()=>base.map((s)=>extracted[s.url]?{...s,url:extracted[s.url].url,label:extracted[s.url].label||s.label}:s).concat(stremioSources.length?[...stremioSources]:[]),[base,extracted,stremioSources]);
  // Dernière liste rendue : les relances asynchrones (prévol BUG 4) lisent
  // toujours la liste FRAÎCHE même après un remplacement d'URL re-extraite.
  const listRef=useRef<BridgeSource[]>(list);listRef.current=list;
  // MISSION P10 (QA 2026-12-18) : une source .mkv/.webm n'est PAS décodable
  // par le navigateur web — réservée aux apps natives (mpv EXE, ExoPlayer
  // APK). Hors shell natif : bouton désactivé + badge « MKV — utilisez
  // l'app native » dans le menu Sources ; jamais sélectionnée d'office.
  const isMkvSource=(url:string)=>/\.(mkv|webm|m4v)(\?|#|$)/i.test(String(url||'').split('?')[0]);
  const webCanDecodeMkv=Boolean(typeof window!=='undefined'&&(isNativeShell()||isAndroidShell()));
  const playable=useCallback((url:string)=>kind==='live'||(isDirectStream(url)&&!(isMkvSource(url)&&!webCanDecodeMkv)),[kind,webCanDecodeMkv]);
  const mkvBlocked=(url:string)=>isMkvSource(url)&&!webCanDecodeMkv;
  // CHANTIER 14 (mission 19/12, PREUVE 4) : journal de routage MKV — prouve
  // que la source conteneur MKV est bien vue et routée selon le shell :
  // pwa (badge + modal, jamais décodée dans le navigateur) / exe (mpv) / apk (ExoPlayer).
  const menuState=useState(false);const menu=menuState[0],setMenu=menuState[1];
  const mkvLoggedRef=useRef<Set<string>>(new Set());
  useEffect(()=>{
    for(const s of base){
      if(!isMkvSource(s.url)||mkvLoggedRef.current.has(s.url))continue;
      mkvLoggedRef.current.add(s.url);
      const route=isAndroidShell()?'apk':isNativeShell()?'exe':'pwa';
      console.log(`\u005bmkv] source=${s.url.slice(0,120)} route=${route} decodable=${webCanDecodeMkv?'oui':'non (navigateur)'}`);
    }
  },[base]);
  const [idx,setIdx]=useState(0),idxRef=useRef(0),[view,setView]=useState<View>('player'),viewRef=useRef<View>('player');
  // Feature C : récupération des torrents Stremio UNE fois le lecteur monté —
  // l'effect vit APRÈS la déclaration de `view` (la dep array est évaluée au
  // rendu ; un placement avant la déclaration lèverait un TDZ ReferenceError).
  useEffect(()=>{
    if(kind==='live'||stremioAskedRef.current||!titleToken||!title)return;
    if(view!=='player')return;
    stremioAskedRef.current=true;
    const ctrl=new AbortController();
    (async()=>{
      const kindOuter=kind==='episode'?'series':'movie';
      const imdb=await resolveImdbId(title,{kind:kindOuter});
      if(!imdb||ctrl.signal.aborted)return;
      const streams=await stremioStreams({imdbId:imdb.imdbId,kind:kindOuter,season,episode});
      if(ctrl.signal.aborted||!streams.length)return;
      console.log(`[stremio] ${streams.length} torrent(s) ajoutés au menu Sources (${title})`);
      setStremioSources(streams.slice(0,12).map((s:StremioTorrent)=>({
        url:s.url,
        label:torrentLabel(s),
        lang:s.lang||undefined,
        quality:s.quality||undefined,
        addon:s.addon,
        seeders:s.seeders,
        infoHash:s.infoHash,
      } as BridgeSource)));
    })().catch(()=>{/* silencieux : les sources directes restent prioritaires */});
    return()=>ctrl.abort();
  },[view,kind,titleToken,title,season,episode]);
  const [playerIdx,setPlayerIdx]=useState(0),playerAlive=useRef(false),[failed,setFailed]=useState(false),[cinema,setCinema]=useState(false),[nonce,setNonce]=useState(0),[realHeight,setRealHeight]=useState(0);
  // PHASE 7.1 (QA 2026-12) : sources « client-power » retirées hors app native
  // (extractors.ts émet netfly:native-sources-dropped) — bandeau explicite
  // « nécessite l'application native » + bouton APK, jamais une perte muette.
  const [nativeDropped,setNativeDropped]=useState(0);
  // PHASE E (QA 2026-12) — PiP depuis la barre du lecteur. Trois moteurs par
  // priorité : fenêtre OS (EXE Windows, 480x270 always-on-top), commande shell
  // Android (enterPictureInPictureMode), puis repli web = mini-fenêtre fixe
  // (top 20px / right 20px / 320px) flottant au-dessus de l'app.
  const [pip,setPip]=useState(false);
  const nativePipRef=useRef(false);
  // CHANTIER 1 : ordre des moteurs selon le contexte —
  //   • PipHost (onPipToggle fourni) : bascule vignette ↔ lecteur complet, sans recharger l'iframe ;
  //   • lecteur de page : EXE natif (fenêtre OS 480x270 draggable), puis APK natif
  //     (enterPictureInPictureMode — vignette OS, déplaçable par le système), puis
  //     session PiP GLOBALE (PipHost racine : survit à la navigation SPA), puis
  //     repli interne historique (composants sans hôte).
  const togglePip=useCallback(async()=>{
    if(onPipToggle){onPipToggle();return;}
    const exe=await toggleNativePip().catch(()=>false);
    if(exe){nativePipRef.current=!nativePipRef.current;return;}
    const android=await requestAndroidPip().catch(()=>false);
    if(android)return; // le shell Android affiche la vignette OS lui-même
    if(onEnterPip){const ok=onEnterPip(lastT.current);if(ok){onClose();return;}}
    setPip((v)=>!v);
  },[onPipToggle,onEnterPip,onClose]);
  // CHANTIER 1.3 (EXE) : pendant le PiP natif (fenêtre OS always-on-top), un
  // pointerdown hors bouton lance startDragging() — la fenêtre OS suit le
  // pointeur (déplacement géré par l'OS, contrainte incluse).
  const onNativePipDrag=useCallback((e:React.PointerEvent)=>{
    if(!nativePipRef.current)return;
    if((e.target as HTMLElement).closest('button,a,input,.pb-srcmenu,.pb-veil'))return;
    void nativePipDragStart().catch(()=>{});
  },[]);
  // CHANTIER 1.2 (QA 2026-12-17) — description rétractable de la vignette PiP :
  // bouton ▼/▲, choix conservé en localStorage (netfly_pip_desc_v1), déplié par
  // défaut. Ne concerne que la vignette flottante (pipActive) : le lecteur
  // complet garde son méta-panneau statique. Hook déclaré AVANT tout early
  // return (règle des hooks React).
  const [descOpen,setDescOpen]=useState(()=>{try{return localStorage.getItem('netfly_pip_desc_v1')!=='0';}catch{return true;}});
  // Démontage (fermeture du lecteur) : restaurer la fenêtre EXE si le PiP
  // natif est actif — jamais une app laissée en vignette 480x270.
  useEffect(()=>()=>{if(nativePipRef.current){nativePipRef.current=false;void toggleNativePip().catch(()=>{});}},[]);
  // PHASE F (QA 2026-12) — bouton « Agrandir » : plein écran RÉEL. Shell
  // natif = Window::setFullscreen(true)+setDecorations(false) (barre des
  // tâches disparue, liseré blanc supprimé) ; navigateur web = API standard
  // requestFullscreen() (geste utilisateur du clic). Le mode cinéma reste
  // appliqué même si la demande plein écran est refusée.
  const toggleCinema=useCallback(async()=>{
    const next=!cinemaRef.current;
    setCinema(next);
    // P0-8 (Phase 5.4) : les contrôles OS de la fenêtre (Réduire/Agrandir) se
    // masquent pendant le plein écran média — appuyer « Réduire » ne devait
    // JAMAIS réduire la fenêtre EXE pendant que le média occupe l'écran.
    window.dispatchEvent(new CustomEvent('netfly:cinema',{detail:{on:next}}));
    const native=await setShellFullscreen(next).catch(()=>false);
    if(!native){
      try{
        if(next&&document.fullscreenEnabled)await document.documentElement.requestFullscreen();
        else if(!next&&document.fullscreenElement)await document.exitFullscreen();
      }catch{/* refusé (iframe sans permission, etc.) : le mode cinéma reste */}
    }
  },[]);
  // BUG 7 (QA réelle 2026-12) : l'état cinéma est transmis au lecteur distant
  // (message host-chrome) pour qu'il réserve la zone de la barre hôte UNIQUEMENT
  // en mode cinéma — plus de bouton Qualité décalé au milieu avec un grand vide
  // à droite en mode fenêtre.
  const cinemaRef=useRef(false);
  useEffect(()=>{cinemaRef.current=cinema;postToPlayer(ref.current,{netfly:'host-chrome',top:cinema});},[cinema,ref]);
  const [probeTick,setProbeTick]=useState(0);
  const lastT=useRef(startAt),watchdog=useRef<number|null>(null),playerKind=kind==='trailer'?'movie':kind,skipToken=kind==='live'||kind==='trailer'?undefined:titleToken,pausedRef=useRef(false)
  // MISSION P7 (QA 2026-12-18) — crash double audio : la vignette PiP globale
  // survit à la fermeture du lecteur (CHANTIER 1) ; si l'utilisateur lance un
  // AUTRE titre, la session PiP précédente continuait de jouer son audio en
  // arrière-plan (« j'ai entendu le son d'un autre film »). Un nouveau
  // lecteur D'UN AUTRE titre ferme donc la session PiP existante — même
  // titre : on garde la reprise PiP (comportement CHANTIER 1 conservé).
  useEffect(() => {
    if (pipActive) return;
    const s = pipSession();
    if (!s) return;
    const sameTitle = s.titleToken ? s.titleToken === titleToken : s.title === title;
    if (!sameTitle) {
      console.log(`[double-audio] session PiP « ${s.title} » fermée : lancement de « ${title} »`);
      exitPip();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const keepTime=(t:unknown)=>{const n=Number(t);if(kind!=='live'&&Number.isFinite(n)&&n>1)lastT.current=n;
    // CHANTIER 5 : horloge vidéo pour le mixage audio (progress ~4/s).
    if(Number.isFinite(Number(t)))audioClockRef.current={t:Number(t),at:Date.now()};};
  // === CHANTIER 5 : mixage audio VO (vidéo) + VF (piste externe) ==========
  const [audioPanel,setAudioPanel]=useState(false);
  // CHANTIER 14 (mission MKV) : clic sur une source MKV hors shell natif ->
  // modal explicite « application native requise » + lien APK (jamais muet).
  const mkvModalState=useState(false);const mkvModal=mkvModalState[0],setMkvModal=mkvModalState[1];
  const [audioMix,setAudioMix]=useState<AudioMixState|null>(null);
  const [audioBusy,setAudioBusy]=useState('');
  // P0-5 (mission régression 19/12) : barre de progression réelle — octets
  // reçus du résolveur pendant l'extraction (le son démarre dès les premiers
  // Ko ; l'ancien libellé « (1 à 3 min) » mentait et l'utilisateur repartait).
  const [audioProg,setAudioProg]=useState({pct:0,mb:'0,0'});
  const [audioMsg,setAudioMsg]=useState('');
  const [voVolume,setVoVolume]=useState(1);
  const audioElRef=useRef<HTMLAudioElement|null>(null);
  const audioClockRef=useRef({t:0,at:0});
  // Contrôles appelés depuis le switch de messages (pause/seeked/playing).
  const audioCtlRef=useRef<{resume:()=>void;pause:()=>void;seek:(t?:number)=>void;stop:()=>void}|null>(null);
  audioCtlRef.current={
    resume:()=>{const el=audioElRef.current;if(el&&audioMixRef.current&&!el.paused)return;const a=audioElRef.current;if(a&&audioMixRef.current)void a.play().catch(()=>{});},
    pause:()=>{const a=audioElRef.current;if(a&&!a.paused)a.pause();},
    seek:(t)=>{const a=audioElRef.current;if(!a||!audioMixRef.current)return;const v=t??audioClockRef.current.t;a.currentTime=Math.max(0,v+audioMixRef.current.offset);},
    stop:()=>{const a=audioElRef.current;if(a){a.pause();a.removeAttribute('src');a.load();}setAudioMix(null);},
  };
  const audioMixRef=useRef<AudioMixState|null>(null);audioMixRef.current=audioMix;
  // Boucle de synchronisation : audio.currentTime = horloge vidéo + offset.
  useEffect(()=>{
    if(!audioMix)return;
    const el=audioElRef.current;if(!el)return;
    // CHANTIER 13 : trace d'audit exigée par la mission — active + latence
    // réelle entre l'activation et la première lecture (sync=Xms).
    const t0=performance.now();
    const syncLog=(kind:string)=>{console.info(`[audio-mix] active, sync=${Math.round(performance.now()-t0)}ms, mode=${kind}, offset=${audioMix.offset}s, vo=${Math.round(voVolume*100)}%, vf=${Math.round(audioMix.volume*100)}%`);};
    const onFirstPlay=()=>syncLog(el.duration===Infinity||Number.isNaN(el.duration)?'chunked-live':'buffered');
    el.volume=audioMix.volume;
    // Autoplay audible : démarrage muet (toujours autorisé) puis dé-mute —
    // l'extraction serveur peut intervenir HORS geste utilisateur.
    el.muted=true;
    el.src=audioMix.url;el.load();
    const unmute=()=>{el.muted=false;};
    el.addEventListener('playing',onFirstPlay,{once:true});
    el.addEventListener('playing',unmute,{once:true});
    const unT=window.setTimeout(unmute,1500);
    void el.play().catch(()=>{/* reprise au prochain 'playing' via audioCtl.resume */});
    const id=window.setInterval(()=>{
      const {t,at}=audioClockRef.current;
      const videoT=t+(Date.now()-at)/1000;
      const want=videoT+audioMix.offset;
      if(Number.isFinite(want)&&want>=0&&Math.abs(el.currentTime-want)>0.45){console.info(`[audio-mix] resync drift=${(el.currentTime-want).toFixed(2)}s → ${want.toFixed(2)}s`);el.currentTime=want;}
      el.volume=audioMix.volume;
    },800);
    return()=>{window.clearInterval(id);window.clearTimeout(unT);el.removeEventListener('playing',onFirstPlay);el.removeEventListener('playing',unmute);try{el.pause();el.removeAttribute('src');el.load();}catch{/* démontage */}};
  },[audioMix]);
  // P1-6 (mission Phase 2) : cessation IMMÉDIATE au démontage du lecteur —
  // la piste mixée ne survit jamais à « Fermer » (l'effet [audioMix] couvre
  // déjà le changement/remplacement ; celui-ci couvre la fermeture).
  useEffect(()=>()=>{const a=audioElRef.current;if(a){try{a.pause();a.removeAttribute('src');a.load();}catch{/* déjà détruit */}}console.log('[audio-mix] player fermé — audio stoppé');},[]);
  // Volume VO = volume de la vidéo (pont netfly-embed : case 'volume').
  useEffect(()=>{postToPlayer(ref.current,{netfly:'volume',v:voVolume});},[voVolume,ref]);
  // Choix d'une piste externe : MP4 direct immédiat, sinon extraction serveur.
  // P0-5 : chronométrage du clic au premier son + progression live (octets).
  const audioStartRef=useRef(0);
  const pickAudioTrack=useCallback(async(c:AudioTrackCandidate)=>{
    if(c.kind==='direct-mp4'){setAudioMsg('');setAudioMix({url:c.url,label:c.label,volume:1,offset:0});return;}
    setAudioBusy(c.label);setAudioMsg('');
    setAudioProg({pct:0,mb:'0,0'});
    audioStartRef.current=Date.now();
    // Estimation de taille pour le % (AAC ~128 kb/s ; barre plafonnée à 95 %
    // tant que l'extraction n'est pas terminée — le son, lui, démarre bien avant).
    const estBytes=48_000_000;
    const got=await extractServerAudio(c.url,undefined,210_000,(bytes,done)=>{
      const pct=done?100:Math.min(95,Math.round(100*bytes/estBytes));
      setAudioProg({pct,mb:(bytes/1e6).toFixed(1).replace('.',',')});
    });
    setAudioBusy('');
    if(got){
      setAudioMix({url:got.url,label:`${c.label} · extrait serveur`,volume:1,offset:0});
      console.info(`[audio-mix] start=${((Date.now()-audioStartRef.current)/1000).toFixed(1)}s ready=streaming bytes=${got.bytes} done=${got.done}`);
    }
    else setAudioMsg(`Extraction audio impossible pour ${c.label} (source ou serveur indisponible)`);
  },[]);
  const setViewBoth=(v:View)=>{viewRef.current=v;setView(v);};
  const clearWatchdog=()=>{if(watchdog.current)window.clearTimeout(watchdog.current);watchdog.current=null;};
  // P0-1 (mission régression 19/12) — SRC DE L'IFRAME DÉCOUPLÉE DE LA LISTE.
  // L'ancien useMemo([list,playerIdx,nonce]) recalculait frameSrc à CHAQUE
  // mutation de `list` (extraction en arrière-plan, append plugin cascade) :
  // l'attribut src de l'iframe changeait, React naviguait l'iframe — le
  // lecteur RECHARGAIT L'ANCIENNE source en plein switch (le clic sur la
  // source 2/3 était systématiquement écrasé quelques secondes plus tard).
  // Désormais : frameSrc est un état posé UNIQUEMENT aux démarrages à froid
  // (création/recréation d'iframe). Les switchs à chaud passent par le
  // message `load` (sans recréation) et une liste qui mute ne touche plus à
  // l'iframe : elle ne rafraîchit que le menu Sources (pushSources).
  const [frameSrc,setFrameSrc]=useState('');
  const frameSrcRef=useRef('');frameSrcRef.current=frameSrc;
  // URL du lecteur pour un démarrage À FROID (création de l'iframe). La liste
  // est lue via listRef : toujours fraîche au moment de la pose.
  const computeFrameSrc=(i:number)=>{const s=listRef.current[i];return s&&playable(s.url)?buildPlayerUrl({src:s.url,title,sub:sub||s.label,t:lastT.current,kind,titleToken:skipToken,season:skipToken?season:undefined,episode:skipToken?episode:undefined,hasNext:!!(skipToken&&hasNext&&onNextEpisode)}):'';};
  const pushSources=useCallback(()=>postToPlayer(ref.current,{netfly:'sources',current:idxRef.current,list:describe(list)}),[list,ref]);

  // Sonde des résolutions : une fois par liste, menu rafraîchi après chaque lot.
  const probed=useRef<BridgeSource[]|null>(null);
  const probeThenPush=useCallback(()=>{
    if(kind==='live'||probed.current===list)return;
    probed.current=list;
    void probeAll(
      list.map(s=>({url:s.url,quality:(s as {quality?:string}).quality,label:s.label})),
      ()=>{pushSources();setProbeTick(n=>n+1);},
    );
  },[kind,list,pushSources]);
  // Sonde aussi sans attendre le Player : le menu Sources du mode hébergeur en profite.
  useEffect(()=>{probeThenPush();},[probeThenPush]);

  // PHASE 2.5 (QA réelle 2026-12-17) — RE-RÉSOLUTION PRÉVOL : quand la sonde
  // (cap 6 s) prouve qu'une source directe AFFICHÉE est morte (4xx/410), on
  // tente une URL fraîche via le résolveur sur l'embed d'origine (sources
  // extraites). Succès = l'URL affichée est remplacée (badge inchangé, la
  // source fonctionne au clic). Échec source native = tracé [play-fail] ; le
  // clic la sautera instantanément (preflight-dead-skip).
  const reResolvedRef=useRef<Set<string>>(new Set());
  useEffect(()=>{
    if(kind==='live')return;
    for(const s of list){
      if(!playable(s.url))continue;
      if(!isVerifiedDead(s.url))continue;
      if(reResolvedRef.current.has(s.url))continue;
      reResolvedRef.current.add(s.url);
      const orig=Object.keys(extracted).find((u)=>extracted[u]?.url===s.url);
      if(!orig){
        console.warn(`[play-fail] source=${s.label||'Source'} url=${s.url} status=0 reason=preflight-dead`);
        continue;
      }
      console.warn(`[play-fail] source=${s.label||'Source'} url=${s.url} status=0 reason=preflight-dead re-resolution`);
      void extractDirectStream(orig,title).then((got)=>{
        if(got&&got.url&&got.url!==s.url){
          setExtracted(prev=>({...prev,[orig]:{...s,url:got.url,label:got.label||s.label}}));
          markAlive(got.url);
          console.info(`[play-fail] re-resolution ok source=${got.label||''} url=${got.url}`);
        } else {
          console.warn(`[play-fail] source=${s.label||'Source'} url=${s.url} status=0 reason=re-extract-still-dead`);
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[probeTick,list,kind,playable]);

  // Extraction proactive : remplace les iframes hébergeurs par des flux directs
  // (pool de 6 en parallèle, TOUS les embeds traités, hors Live TV). Une source
  // déjà directe n'est pas touchée. QA 2026-12 : l'ancien `targets.slice(0,6)`
  // abandonnait les embeds au-delà du 6e — jamais extraits, donc jamais de
  // badge vert possible sur les deux dernières sources d'un épisode à 10.
  useEffect(()=>{
    if(kind==='live')return;
    const targets=base
      .map((s)=>({s}))
      .filter(({s})=>!playable(s.url)&&!extractTried.current.has(s.url)&&!extractJobsRef.current.has(s.url));
    if(!targets.length)return;
    targets.forEach(({s})=>extractTried.current.add(s.url));
    markPending(targets.map(({s})=>s.url));
    extractQueueRef.current.push(...targets);
    const startJob=({s}:{s:BridgeSource})=>{
      const url=s.url;
      const job=extractDirectStream(url,title)
        .catch(()=>null)
        .then((got)=>{
          extractJobsRef.current.delete(url);
          unmarkPending(url);
          // Application SANS garde de durée de vie : même si la liste a été
          // remplacée entre-temps (lot complet arrivé), le résultat atteint le
          // menu Sources. React 18 : setState après démontage = no-op.
          if(got)setExtracted(prev=>({...prev,[url]:{...s,url:got.url,label:got.label||s.label}}));
          // Toutes les extractions demandées sont terminées : si la source
          // courante n'est toujours pas directe, DERNIER recours -> iframe.
          if(!extractQueueRef.current.length&&!extractJobsRef.current.size){
            const cur=listRef.current[idxRef.current];
            if(viewRef.current==='extract'&&cur&&!playable(cur.url)&&!extractPendingRef.current.has(cur.url))setViewBoth('embed');
          }
          return got;
        });
      extractJobsRef.current.set(url,job);
      return job;
    };
    const worker=async()=>{for(;;){const next=extractQueueRef.current.shift();if(!next)return;await startJob(next);}};
    while(extractRunningRef.current<6&&extractQueueRef.current.length){
      extractRunningRef.current++;
      void worker().finally(()=>{extractRunningRef.current--;});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[base,kind]);

  // PHASE 2.1 (QA réelle 2026-12) — LANCEMENT EN CASCADE. L'ancienne logique
  // attendait que la source COURANTE (indice 0) soit résolue : si l'extraction
  // n°1 tardait 20 s et que la n°3 répondait en 2 s, l'utilisateur restait
  // devant « Extraction du flux… » alors qu'un flux direct était déjà prêt.
  // Désormais, dès qu'UNE source devient lisible (directe ou extraite), on la
  // joue ; les autres continuent de se résoudre en arrière-plan.
  useEffect(()=>{
    if(viewRef.current!=='extract')return;
    const i=list.findIndex((s)=>playable(s.url)&&!extractPendingRef.current.has(s.url));
    if(i<0)return;
    playerAlive.current=false;
    idxRef.current=i;setIdx(i);
    setPlayerIdx(i);
    setFrameSrc(computeFrameSrc(i));
    setNonce(n=>n+1);
    setViewBoth('player');
    armWatchdog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[extractPending,list]);

  const answerSkip=useCallback((durationMs:number)=>{if(!skipToken)return;getSkipSegments(skipToken,{season:season??1,episode:episode??1,durationMs}).then(seg=>postToPlayer(ref.current,{netfly:'skip-data',intro:seg.intro,outro:seg.outro,sources:seg.sources}));},[skipToken,season,episode,ref]);
  const answerSubtitles=useCallback(()=>{if(!skipToken)return;getSubtitleTracks(skipToken,{season:season??1,episode:episode??1}).then(tracks=>{if(tracks.length)postToPlayer(ref.current,{netfly:'subtitle-tracks',list:tracks.map(t=>({id:t.id,url:subtitleContentUrl(t.id),label:subtitleLangLabel(t),lang:t.lang,score:t.score,provider:t.provider}))});});},[skipToken,season,episode,ref]);
  const answerAudio=useCallback(()=>{const audio=externalAudioFor(list,idxRef.current);postToPlayer(ref.current,{netfly:'audio-tracks',list:audio});},[list,ref]);
  // Phase 2 (QA 2026-12) : réglages sous-titres modifiés DANS le lecteur
  // (décalage −0,5 s/+0,5 s, position X/Y) -> persistés dans les réglages du
  // profil actif (RPC Supabase) pour que PWA/EXE/APK partagent les mêmes
  // réglages. Best-effort : un échec réseau ne casse jamais la lecture.
  // QA 2026-12-17 (run 49983620074) : les écritures sont SÉRIALISÉES. Le
  // lecteur pousse ses prefs d'initialisation (offset +1.5 s) puis chaque
  // réglage utilisateur (+0,5 s → 2.0) ; deux awaits concurrents (imports
  // dynamiques + RPC) peuvent aboutir dans le désordre et l'init 1.5 écrase
  // le 2.0 persisté. La chaîne garantit : le DERNIER prefs reçu gagne.
  const persistChainRef=useRef<Promise<void>>(Promise.resolve());
  const persistSubPrefs=useCallback((p:{offset?:unknown;posX?:unknown;posY?:unknown})=>{
    const run=async()=>{
      try{
        const [{readActive,saveSettings,settingsOf},{setActiveProfile}]=await Promise.all([
          import('@/lib/profiles'),
          import('@/hooks/use-profile'),
        ]);
        const active=readActive();
        if(!active)return;
        const off=Number(p.offset),px=Number(p.posX),py=Number(p.posY);
        const merged={...settingsOf(active),
          ...(Number.isFinite(off)?{subOffset:Math.max(-10,Math.min(10,off))}:{}),
          ...(Number.isFinite(px)?{subPosX:Math.max(0,Math.min(100,px))}:{}),
          ...(Number.isFinite(py)?{subPosY:Math.max(0,Math.min(60,py))}:{})};
        await saveSettings(active.id,merged as never);
        setActiveProfile({...active,settings:merged as never});
      }catch{/* persistance best-effort */}
    };
    persistChainRef.current=persistChainRef.current.then(run,run);
  },[]);
  const nextRef=useRef<()=>void>(()=>{});
  // BUG 4 (QA réelle 2026-12) : jeton de commutation — une prévol lancée pour
  // un clic est annulée si l'utilisateur clique ailleurs entre-temps.
  const goToken=useRef(0);
  const armWatchdog=useCallback(()=>{clearWatchdog();watchdog.current=window.setTimeout(()=>nextRef.current(),kind==='live'?START_TIMEOUT+40000:START_TIMEOUT);},[kind]);
  // Phase 3.4 (Bloc F) — watchdog Live à 55 s (au lieu de 35 s) : les nœuds
  // les plus lents servent des fragments de 6-8 Mo à ~7 s/pièce (La3 réel
  // 24/12) — la première image n'arrive qu'à 35-50 s même avec le préchauffe
  // et le stream-through Phase 3.4. À 35 s le pont affichait la carte
  // d'échec PENDANT que le flux démarrait (6 segments déjà coulés dans le
  // test E2E). Le lecteur interne (45 s) reste le plafond bas : le pont
  // laisse maintenant toujours le lecteur conclure avant lui.
  // P0-3 (mission régression 19/12) : PLUS AUCUN LANCEMENT AUTOMATIQUE
  // d'ExoPlayer sur APK. L'ancien `tryNative` (déclenché pour CHAQUE flux
  // direct) quittait la WebView pour une Activity séparée : menus
  // Sources/Audio/sous-titres contournés, switch de source impossible,
  // retour Netfly = tout perdu. La lecture reste DANS la WebView (lecteur
  // PWA complet). Le lecteur natif n'existe plus que sur DEMANDE EXPLICITE
  // via le modal MKV de l'APK (voir nativeAsk) — opt-in, jamais par défaut.
  const nativeAskOpen=useCallback((s:BridgeSource)=>{setNativeAsk({url:s.url,label:s.label||'Source'});},[]);
  const nativeAskGo=useCallback(()=>{
    const ask=nativeAskRef.current;if(!ask)return;
    setNativeAsk(null);
    setNativeBusy(true);
    void launchNativePlayer({url:ask.url,title}).then(ok=>{
      setNativeBusy(false);
      if(ok){setNativeLaunched(true);console.log(`[native-player] lecture natif demandée par l'utilisateur (opt-in) : ${ask.url.slice(0,80)}`);}
      else console.warn('[native-player] lancement natif refusé — la lecture continue dans la PWA');
    });
  },[title]);
  // Démarre la lecture directe de la source i (après prévol OK). Lit la liste
  // FRAÎCHE via listRef : une URL re-extraite remplace la périmée avant le
  // lancement effectif.
  // P0-1 : switch à chaud = message `load` au lecteur vivant (l'iframe n'est
  // JAMAIS recréée ni naviguée) ; démarrage à froid = pose de frameSrc qui ne
  // bougera plus tant que la liste mute en arrière-plan.
  const startDirect=useCallback((i:number)=>{const cur=listRef.current[i];if(!cur)return;if(viewRef.current==='player'&&playerAlive.current){postToPlayer(ref.current,{netfly:'load',src:cur.url,title,sub:sub||cur.label||'',kind:playerKind,t:lastT.current});postToPlayer(ref.current,{netfly:'sources',current:i,list:describe(listRef.current)});postToPlayer(ref.current,{netfly:'audio-tracks',list:externalAudioFor(listRef.current,i)});setPlayerIdx(i);}else{playerAlive.current=false;setPlayerIdx(i);setFrameSrc(computeFrameSrc(i));setNonce(n=>n+1);setViewBoth('player');}armWatchdog();},[ref,title,sub,playerKind,armWatchdog,computeFrameSrc]);
  // BUG 4 (QA réelle 2026-12) : lancement d'un flux direct avec prévol AU CLIC.
  // Une URL expirée (jeton t=…) ou géobloquée est re-testée fraîchement ; un
  // verdict 4xx/410 déclenche la re-résolution de l'embed d'origine puis la
  // bascule SILENCIEUSE vers la source directe suivante — jamais d'erreur
  // affichée tant qu'une source directe répond.
  const launchDirect=useCallback(async(startI:number)=>{
    const token=++goToken.current;
    const skipped=new Set<number>();
    let i=startI;
    // P5.10 B-1.4 : la nouvelle tentative n'est torrent que si le 1er
    // candidat l'est — l'overlay/messagerie torrent sont réinitialisés d'abord.
    lastTorrentRef.current=false;setTorrentStarting(false);setTorrentFailureReason('');
    // CHANTIER 15 (mission torrents) : une source torrent/magnet en shell natif
    // est résolue PAR LE MOTEUR librqbit AVANT lancement (stream loopback 206
    // Range). Hors natif, les torrents ne sont même pas dans la liste.
    let torrentCandidateIndex=startI;
    let torrentCandidate=listRef.current[torrentCandidateIndex];
    if(torrentCandidate&&isTorrentUrl(torrentCandidate.url)){
      let torrentAttempt=0;
      // Un magnet peut échouer alors qu'un autre résultat Torrentio est sain.
      // Tenter au plus trois magnets distincts avant le fallback vidéo direct.
      while(torrentCandidate&&torrentAttempt<3){
      // P0-1 Fix 1.2 (5.11) : chaque étape du démarrage torrent est journalisée
      // dans le buffer in-app (Paramètres → Logs / carte d'échec → Copier les
      // logs) — diagnostic SANS ADB ni PowerShell.
      logDiag('torrent', 'invoke torrent_prepare → pending', { source: torrentCandidate.url.slice(0, 80), title, season, episode });
      let prepared: Awaited<ReturnType<typeof prepareTorrentPlay>> = null;
      let prepareError = '';
      try { prepared=await prepareTorrentPlay(torrentCandidate.url,title,season,episode); }
      catch(error) {
        prepareError=String(error).replace(/magnet:\?[^\s"]+/g,'[magnet]').slice(0,180);
        logDiag('torrent','torrent_prepare → error',{reason:prepareError});
      }
      if(prepared?.status==='ready'){
        const got={streamUrl:prepared.streamUrl,name:prepared.torrentName||prepared.fileName,torrentId:prepared.torrentId,playId:prepared.playId};
        if(torrentHeartbeatRef.current!==null)window.clearInterval(torrentHeartbeatRef.current);
        if(torrentPlayIdRef.current&&torrentPlayIdRef.current!==got.playId)void stopTorrentPlay(torrentPlayIdRef.current).catch(()=>{});
        torrentPlayIdRef.current=got.playId;
        torrentFileNameRef.current=prepared.fileName;
        void heartbeatTorrentPlay(got.playId).catch(error=>console.warn('[torrent] heartbeat initial échoué',error));
        torrentHeartbeatRef.current=window.setInterval(()=>{void heartbeatTorrentPlay(got.playId).catch(error=>console.warn('[torrent] heartbeat échoué',error));},10_000);
        logDiag('torrent', 'torrent_prepare → ready', { playId: got.playId, torrentId: got.torrentId, file: prepared.fileName, fileIndex: prepared.fileIndex, streamUrl: got.streamUrl.slice(0, 60) });
        // P57 P0-2 (26/12) — LE TORRENT JOUE IMMÉDIATEMENT. L'ancien code se
        // contentait de setExtracted puis retombait dans la boucle while qui
        // relisait listRef.current[i] AVANT le flush React (l'URL y était
        // encore le magnet) : playable(magnet)=false → startDirect posait un
        // frameSrc vide → écran noir, et le repli « extIdx » pouvait finir en
        // iframe magnet = POPUP uTorrent (captures utilisateur 5.7). Désormais
        // le flux loopback est lancé DIRECTEMENT ici, sans dépendre du flush.
        setExtracted(prev=>({...prev,[torrentCandidate.url]:{...torrentCandidate,url:got.streamUrl,label:got.name?`${got.name} · Torrent`:torrentCandidate.label}}));
        markAlive(got.streamUrl);
        skipped.add(startI);
        idxRef.current=startI;setIdx(startI);setFailed(false);setMenu(false);
        clearWatchdog();
        playerAlive.current=false;setPlayerIdx(startI);
        setFrameSrc(buildPlayerUrl({src:got.streamUrl,title,sub:sub||(got.name?`${got.name} · Torrent`:title),kind:playerKind,t:lastT.current,titleToken:skipToken,season:skipToken?season:undefined,episode:skipToken?episode:undefined,hasNext:!!(skipToken&&hasNext&&onNextEpisode)}));
        setNonce(n=>n+1);
        setViewBoth('player');
        // P5.10 B-1.4 : le moteur torrent a le droit à 45 s (métadonnées +
        // premières pièces) avant la carte d'échec — les 15 s standard tuaient
        // la lecture pendant le démarrage réel du moteur librqbit.
        lastTorrentRef.current=true;setTorrentStarting(true);
        watchdog.current=window.setTimeout(()=>{console.warn('[torrent] start-timeout 45 s — première image jamais reçue');nextRef.current();},45_000);
        // Sonde diagnostic : le loopback répond-il DEPUIS la page ? Sur APK,
        // échec ici + écran 0:00/0:00 = cleartext bloqué par l'OS (manifeste
        // sans usesCleartextTraffic) ; sur EXE = moteur arrêté ou pare-feu.
        void (async()=>{try{const r=await fetch(got.streamUrl,{headers:{Range:'bytes=0-1'},signal:AbortSignal.timeout(6000)});console.log(`[torrent] sonde loopback → HTTP ${r.status} (${r.status===206?'Range 206 OK':'sans Range'})`);}catch(err){console.warn('[torrent] sonde loopback INJOIGNABLE depuis la page — cleartext Android bloqué ou moteur arrêté :',String(err));}})();
        console.log(`[torrent] source « ${torrentCandidate.label||'Torrent'} » streamée par le moteur natif → ${got.streamUrl}`);
        return;
      } else if (!isNativeShell()&&!isAndroidShell()) {
        // Feature C : la PWA navigateur n'a PAS de moteur torrent — modal
        // « Utilisez l'app native » (jamais de saut silencieux vers la suivante).
        setTorrentNativeAsk(torrentCandidate.label||'Torrent');
        setViewBoth('player');
        return;
      } else if(prepared) {
        const message=prepared.message;
        logDiag('torrent', 'torrent_prepare → sélection/action requise', { status: prepared.status, message, candidates: prepared.status==='conflict'?undefined:prepared.candidates.length });
        lastTorrentRef.current=false;setTorrentStarting(false);setFailed(true);setViewBoth('player');
        toast.error(message);
        return;
      } else {
        const reason=prepareError||'le moteur natif n’a pas récupéré les métadonnées ou les premières pièces';
        logDiag('torrent', 'torrent_prepare → échec technique', { source: torrentCandidate.url.slice(0, 80), native: isNativeShell(), reason });
        console.warn(`[torrent] torrent_prepare error reason=${reason} source=${torrentCandidate.label||'Torrent'}`);
        lastTorrentRef.current=false;setTorrentStarting(false);
        let nextTorrent=-1;
        for(let j=torrentCandidateIndex+1;j<listRef.current.length;j++){
          if(isTorrentUrl(listRef.current[j].url)){nextTorrent=j;break;}
        }
        if(nextTorrent>=0&&torrentAttempt<2){
          torrentAttempt++;
          torrentCandidateIndex=nextTorrent;
          torrentCandidate=listRef.current[nextTorrent];
          logDiag('torrent','retry magnet alternatif',{attempt:torrentAttempt+1,source:torrentCandidate.url.slice(0,80)});
          continue;
        }
        let j=startI+1;
        while(j<listRef.current.length&&(!playable(listRef.current[j].url)||isTorrentUrl(listRef.current[j].url)))j++;
        if(j<listRef.current.length){i=j;}else{
          setTorrentFailureReason(reason);
          toast.error(`Ce torrent n'a pas pu démarrer (${reason}). Essayez une autre source.`);
          setFailed(true);setViewBoth('player');return;
        }
        break;
      }
      }
    }
    while(i>=0&&i<listRef.current.length&&token===goToken.current){
      const s=listRef.current[i];
      // PHASE 2.5 (QA réelle 2026-12) — SAUT INSTANTANÉ des sources prouvées
      // mortes par la prévol (verdict 4xx/410 ≤ 6 s, log [play-fail]). Le
      // lecteur ne démarre même pas : bascule silencieuse vers la source
      // directe vivante suivante. Si TOUTES les directes sont mortes, on
      // tente quand même la source demandée (dernier recours, verdict levé).
      if(kind!=='live'&&isVerifiedDead(s.url)&&playable(s.url)){
        // Phase 3.3 (Bloc A) — le Live N'EST PAS soumis au saut prévol : le
        // BFF /api/v2/live/stream a déjà sondé le flux (sidecar TLS) ; une
        // sonde navigateur sur l'URL amont Northlive (sans empreinte) répond
        // 403 et tuait la lecture avant l'iframe. VOD : comportement inchangé.
        console.warn(`[play-fail] source=${s.label||`Source ${i+1}`} url=${s.url} status=0 reason=preflight-dead-skip`);
        skipped.add(i);
        let j=i+1;
        while(j<listRef.current.length&&(skipped.has(j)||!playable(listRef.current[j].url)))j++;
        if(j<listRef.current.length&&!skipped.has(j)&&j!==i){i=j;continue;}
        // P57 P0-2 : le repli « dernier lecteur externe » exclut les magnets.
        const extIdx=listRef.current.findIndex((x,xi)=>!skipped.has(xi)&&!playable(x.url)&&!isTorrentUrl(x.url));
        if(extIdx>=0){idxRef.current=extIdx;setIdx(extIdx);setViewBoth('embed');return;}
        markAlive(s.url); // tout est mort : dernier recours, on tente quand même
      }
      skipped.add(i);
      idxRef.current=i;setIdx(i);setFailed(false);setMenu(false);
      clearWatchdog();
      extractPendingRef.current.add(s.url);setExtractPending(new Set(extractPendingRef.current));
      // PHASE 2.1 (QA réelle 2026-12) — LANCEMENT IMMÉDIAT, SANS PRÉVOL BLOQUANT.
      // L'ancien code attendait la sonde fraîche (jusqu'à 6 s) AVANT de créer
      // l'iframe : c'était le « préflight séquentiel » qui poussait Vikings à
      // 25 s. Le lecteur démarre maintenant tout de suite ; la sonde part en
      // parallèle et ne sert qu'à basculer si la source est réellement morte.
      setViewBoth('player');
      startDirect(i);
      const verdict=await probeFresh(s.url).catch(()=>({ok:true}) as import('@/lib/source-meta').Probe);
      if(token!==goToken.current){extractPendingRef.current.delete(s.url);setExtractPending(new Set(extractPendingRef.current));return;}
      extractPendingRef.current.delete(s.url);setExtractPending(new Set(extractPendingRef.current));
      if(verdict.ok!==false)return; // la lecture est déjà partie : rien à corriger
      markDead(s.url);
      const status=(verdict as {status?:number}).status;
      console.warn(`[play-fail] source=${s.label||`Source ${i+1}`} url=${s.url} status=${status??0} reason=probe-4xx`);
      // L'URL directe venait d'une extraction -> re-résolution à la volée de
      // l'embed d'origine (fixe les jetons temporaires expirés).
      const orig=base[i];
      if(orig&&orig.url!==s.url&&isExtractableHoster(orig.url)){
        const got=await extractDirectStream(orig.url,title).catch(()=>null);
        if(token!==goToken.current)return;
        if(got&&got.url&&got.url!==s.url){
          const v2=await probeFresh(got.url).catch(()=>({ok:true}) as import('@/lib/source-meta').Probe);
          if(token!==goToken.current)return;
          if(v2.ok!==false){
            setExtracted(prev=>({...prev,[orig.url]:{...s,url:got.url,label:got.label||s.label}}));
            console.info(`[play-fail] re-resolution ok source=${got.label||''} url=${got.url}`);
            startDirect(i);
            return;
          }
          markDead(got.url);
          console.warn(`[play-fail] source=${got.label||''} url=${got.url} status=0 reason=re-extract-still-dead`);
        }
      }
      // Bascule silencieuse : prochaine source directe pas encore testée.
      let j=i+1;
      while(j<listRef.current.length&&(skipped.has(j)||!playable(listRef.current[j].url)))j++;
      if(j>=listRef.current.length){let k=0;while(k<listRef.current.length&&(skipped.has(k)||!playable(listRef.current[k].url)))k++;j=k;}
      if(j>=0&&j<listRef.current.length&&!skipped.has(j)&&j!==i){i=j;continue;}
      // Toutes les sources directes sont muettes : repli sur le premier lecteur
      // externe restant (dernier recours documenté), puis retour au dernier
      // bon refuge, sinon échec affiché. P57 P0-2 : un magnet n'est JAMAIS un
      // « lecteur externe » — l'iframe magnet était le popup uTorrent réel.
      const extIdx=listRef.current.findIndex((x,xi)=>!skipped.has(xi)&&!playable(x.url)&&!isTorrentUrl(x.url));
      if(extIdx>=0){idxRef.current=extIdx;setIdx(extIdx);setViewBoth('embed');return;}
      const lg=lastGoodIdx.current;
      if(lg!==null&&lg>=0&&lg<listRef.current.length&&lg!==i&&playable(listRef.current[lg].url)){
        console.warn(`[play-fail] exhausted -> retour à la dernière source qui jouait (${lg+1})`);
        setFailed(false);playerAlive.current=false;
        idxRef.current=lg;setIdx(lg);setPlayerIdx(lg);
        setFrameSrc(computeFrameSrc(lg));setNonce(n=>n+1);setViewBoth('player');armWatchdog();
        return;
      }
      // P0-REG (règle B) : même garde dans le prévol au clic — liste vide +
      // cascade en cours = pas de carte d'échec, la recherche continue.
      const casc=liveCascadeState(title,season,episode);
      if(!listRef.current.length&&casc&&casc.running&&casc.total>0){
        console.info("[plugin-search] prévol en attente des résultats de la cascade — aucune carte d'échec affichée");
        return;
      }
      console.warn(`[play-fail] exhausted après ${skipped.size} source(s) testée(s) — aucune ne répond, carte d'échec affichée`);
      setFailed(true);setViewBoth('player');
      return;
    }
  },[base,playable,startDirect,sub,playerKind,skipToken,season,episode,hasNext,onNextEpisode,armWatchdog]);
  // P57 P0-2 — VITALITÉ D'UN LECTEUR EMBED AVANT AFFICHAGE. La capture 8 de
  // la mission (page entière « 503 Service Unavailable ») venait de l'iframe
  // brut pointée vers une source externe morte. Désormais tout embed est
  // sondé (/probe serveur, même-origin) AVANT d'être montré ; une page morte
  // déclenche la source suivante — plus jamais une page d'erreur brute.
  const embedUsable=useCallback(async(url:string)=>{if(isTorrentUrl(url))return false;try{const r=await fetch(`/probe?u=${encodeURIComponent(url)}`,{signal:AbortSignal.timeout(10_000)});if(!r.ok)return false;const j=await r.json().catch(()=>null) as {ok?:boolean}|null;return !!j?.ok;}catch{return false;}},[]);
  const go=useCallback((i:number)=>{const s=list[i];if(!s)return;setFailed(false);setMenu(false);
    // P57 P0-2 : UN CLIC TORRENT = MOTEUR NATIF (jamais une iframe magnet —
    // c'est elle qui faisait ouvrir uTorrent par Windows, capture « popup »).
    if(isTorrentUrl(s.url)){void launchDirect(i);return;}
    if(!playable(s.url)){
      idxRef.current=i;setIdx(i);clearWatchdog();
      if(extractPendingRef.current.has(s.url)){setViewBoth('extract');return;}
      setViewBoth('probe');
      void embedUsable(s.url).then((ok)=>{
        if(ok){setViewBoth('embed');}
        else{markDeadVerified(s.url);console.warn(`[play-fail] source=${s.label||`Source ${i+1}`} url=${s.url} status=503 reason=embed-dead-probe → source suivante`);nextRef.current();}
      });
      return;
    }
    void launchDirect(i);},[list,playable,launchDirect,embedUsable]);
  // P0-REG — DERNIER BON REFUGE : la source qui a réellement joué (message
  // ready/playing). Si l'utilisateur clique une source morte et que TOUTES
  // les suivantes sont mortes aussi, on revient à la dernière qui jouait au
  // lieu d'une carte « Aucune source ne répond » alors qu'une source
  // fonctionnait à l'instant (cascade mesurée sur Vikings : 11/12 sources
  // mortes upstream — sans ce retour, un clic = écran d'échec garanti).
  const lastGoodIdx=useRef<number|null>(null);
  const next=useCallback(()=>{clearWatchdog();const cur=list[idxRef.current];if(cur){markDead(cur.url);console.warn(`[play-fail] source=${cur.label||'Source '+(idxRef.current+1)} url=${cur.url} status=0 reason=next-source`);}
    // Live : aucune autre URL issue de la résolution précédente ne doit être
    // rejouée (elle peut porter le même jeton expiré). Chaque échec repasse
    // obligatoirement par le BFF pour obtenir une résolution fraîche.
    if(kind==='live'){
      if(onRetry&&liveReconnectsRef.current<3){
        liveReconnectsRef.current+=1;
        liveLastActivityRef.current=Date.now();
        setLiveReconnecting(true);setLiveExhausted(false);setFailed(false);
        try{
          sessionStorage.setItem(liveRetryKeyRef.current,String(liveReconnectsRef.current));
          sessionStorage.setItem('netfly_live_reconnecting',String(Date.now()));
        }catch{/* stockage indisponible */}
        console.warn(`[live] reconnexion ${liveReconnectsRef.current}/3 — nouvelle résolution BFF obligatoire`);
        window.setTimeout(()=>onRetry(),1200);
        return;
      }
      setLiveExhausted(true);
      console.warn('[live] 3 résolutions fraîches épuisées — échec final');
      setFailed(true);
      return;
    }
    const i=idxRef.current+1;if(i<list.length){go(i);}else{
    // P0-REG (règle B) : à liste VIDE, la carte d'échec est illégale tant que
    // la cascade plugins n'a pas répondu — le watchdog 15 s tirait « Bientôt
    // disponible » à t+19 s alors que Movix livrait à t+35 s (mesuré réel).
    const casc=liveCascadeState(title,season,episode);
    if(!list.length&&casc&&casc.running&&casc.total>0){
      console.info("[plugin-search] cascade toujours en cours — aucune carte d'échec affichée");
      return;
    }
    const lg=lastGoodIdx.current;
    if(lg!==null&&lg>=0&&lg<list.length&&lg!==idxRef.current&&playable(list[lg].url)){
      console.warn(`[play-fail] exhausted -> retour à la dernière source qui jouait (${lg+1})`);
      setFailed(false);playerAlive.current=false;
      idxRef.current=lg;setIdx(lg);setPlayerIdx(lg);
      setFrameSrc(computeFrameSrc(lg));setNonce(n=>n+1);setViewBoth('player');armWatchdog();
      return;
    }
    console.warn(`[play-fail] exhausted après ${list.length} source(s) — carte d'échec affichée`);setFailed(true);}},[go,list,playable,computeFrameSrc,armWatchdog,kind,onRetry]);
  useEffect(()=>{nextRef.current=next;},[next]);
  // BUG 1 (QA réelle 2026-12) : l'initialisation ne rejoue qu'au CHANGEMENT du
  // set de sources (baseSig). Quand une extraction BFF remplace une iframe en
  // place (même liste, URL remplacée), on NE réinitialise PAS : plus de saut
  // de source ni de lecture interrompue au milieu d'un épisode.
  // Le flux direct est préféré automatiquement : la première source lisible
  // (.m3u8/.mp4) est sélectionnée ; un lecteur externe ne s'ouvre qu'au clic.
  const baseSig=useMemo(()=>base.map(s=>s.url).join('|'),[base]);
  const lastBaseSig=useRef<string|null>(null);
  useEffect(()=>{
    if(baseSig===lastBaseSig.current){
      // Extraction en place : si un démarrage de lecture était en cours, on
      // réarme le chien de garde (le cleanup ci-dessous l'a arrêté).
      if(viewRef.current==='player'&&!playerAlive.current)armWatchdog();
      return;
    }
    // Phase 8.1 (QA 2026-12, chargement en cascade) : des sources hébergeurs
    // se résolvent en arrière-plan PENDANT la lecture (TitleDetail pousse les
    // options au fur et à mesure). Si un flux direct joue déjà et reste dans
    // la nouvelle liste, on rafraîchit le menu Sources SANS toucher à la
    // lecture : pas de re-init, pas de saut, pas de reprise perdue.
    if(playerAlive.current&&viewRef.current==='player'){
      const cur=list[idxRef.current];
      if(cur&&playable(cur.url)){lastBaseSig.current=baseSig;pushSources();return;}
    }
    lastBaseSig.current=baseSig;
    clearWatchdog();setFailed(false);playerAlive.current=false;
    // P57 P0-2 : jamais une liste qui DÉMARRE par un magnet en iframe. Si la
    // 1re source est un torrent → moteur natif (loopback) via launchDirect ;
    // si c'est un embed → extraction d'abord, puis sonde /probe avant iframe.
    const firstNonTorrent=list.findIndex(s=>!isTorrentUrl(s.url));
    const firstPlayable=list.findIndex(s=>playable(s.url)&&!isTorrentUrl(s.url));
    const i0=firstPlayable>=0?firstPlayable:(firstNonTorrent>=0?firstNonTorrent:0);
    idxRef.current=i0;setIdx(i0);
    const first=list[i0];
    if(first&&isTorrentUrl(first.url)){void launchDirect(i0);}
    else if(first&&!playable(first.url)){
      setViewBoth(extractTried.current.has(String(i0))&&!extractPendingRef.current.has(String(i0))?'probe':'extract');
      void embedUsable(first.url).then((ok)=>{
        if(ok){setViewBoth('embed');}
        else{markDeadVerified(first.url);console.warn(`[play-fail] source=${first.label||`Source ${i0+1}`} url=${first.url} reason=embed-dead-probe(init) → suivante`);nextRef.current();}
      });
    }
    else if(first)void launchDirect(i0);
    return clearWatchdog;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[list,baseSig]);
  // PHASE 7.1 : compteur des sources client-power retirées hors app native.
  useEffect(()=>{const onDropped=(e:Event)=>{const d=(e as CustomEvent<{count?:number}>).detail;setNativeDropped(Number(d?.count)||0);};window.addEventListener('netfly:native-sources-dropped',onDropped);return()=>window.removeEventListener('netfly:native-sources-dropped',onDropped);},[]);
  // QA 2026-12-17 — le listener `message` est monté UNE SEULE FOIS pour toute
  // la vie du composant, les callbacks courants sont lus via un ref : les
  // re-enregistrements à chaque changement de `list` laissaient des fenêtres
  // sans listener, et un message `progress` (ou `ready`/`error`) qui tombait
  // dans ce trou était PERDU — avec des lectures courtes, le seul tick ≥ 5 s
  // (seuil saveProgress) pouvait disparaître : « Reprendre <titre> » n'existait
  // jamais (runs 49991058361 / 50000806037).
  const msgDepsRef=useRef({go,list,next,onClose,onEnded,onMessage,onProgress,onWatchParty,pushSources,probeThenPush,answerSkip,answerSubtitles,answerAudio,persistSubPrefs,onNextEpisode,ref});
  msgDepsRef.current={go,list,next,onClose,onEnded,onMessage,onProgress,onWatchParty,pushSources,probeThenPush,answerSkip,answerSubtitles,answerAudio,persistSubPrefs,onNextEpisode,ref};
  useEffect(()=>{const onMsg=(e:MessageEvent)=>{if(!isPlayerMessage(e))return;const m=e.data as unknown as Record<string,unknown>&{netfly:string};const D=msgDepsRef.current;const {go,list,next,onClose,onEnded,onMessage,onProgress,onWatchParty,pushSources,probeThenPush,answerSkip,answerSubtitles,answerAudio,persistSubPrefs,onNextEpisode,ref}=D;onMessage?.(m);switch(m.netfly){case'mounted':case'ui-ready':playerAlive.current=true;pushSources();probeThenPush();postToPlayer(ref.current,{netfly:'host-chrome',top:cinemaRef.current});break;case'ready':case'playing':playerAlive.current=true;clearWatchdog();setTorrentStarting(false);pausedRef.current=false;liveSeenActivity();keepTime(m.t);{const cur=list[idxRef.current];if(cur)markAlive(cur.url);}lastGoodIdx.current=idxRef.current;if(m.netfly==='ready')pushSources();audioCtlRef.current?.resume();break;case'source-resolution':{const mi=Number((m as {i?:unknown}).i);const j=(Number.isFinite(mi)&&mi>=0&&mi<list.length)?mi:idxRef.current;const cur=list[j];const h=Number(m.height);if(cur&&h>0){recordMeasuredHeight(cur.url,h);markAlive(cur.url);setRealHeight(h);
        // PHASE 2.2 (QA réelle 2026-12) — LE LABEL NE DOIT PLUS MENTIR. La
        // résolution annoncée vient du manifeste (RESOLUTION=WxH), qui peut
        // déclarer 1080p pour un flux encodé en 360p. On compare la hauteur
        // RÉELLEMENT décodée (video.videoHeight côté Player) à la hauteur
        // affichée : tout écart significatif est tracé pour le QA.
        const declared=declaredHeight((cur as {quality?:string}).quality,cur.label);
        if(declared&&Math.abs(declared-h)>Math.max(48,Math.round(declared*0.12))){
          console.warn(`[quality-mismatch] source=${cur.label||''} url=${cur.url} label=${declared}p actual=${h}p`);
        }
        pushSources();}break;}case'pick':{const i=Number(m.i);if(Number.isFinite(i)&&i>=0&&i<list.length)go(i);break;}case'skip-need':answerSkip(Number(m.d)||0);seekOnSkipRequested(Number(m.d)||0);break;case'subtitle-need':answerSubtitles();break;case'audio-need':answerAudio();break;case'sub-prefs':persistSubPrefs(m as {offset?:unknown;posX?:unknown;posY?:unknown});break;case'next-episode':onNextEpisode?.();break;case'watchparty':onWatchParty?.();break;case'seek-start':seekOnSeekStart(Number(m.t)||0);break;case'first-frame':ttffOnFirstFrame(Number(m.ms)||0,(m.live?'live':'vod'));break;case'progress':keepTime(m.t);if(kind==='live')liveLastActivityRef.current=Date.now();seekOnProgress(Number(m.t)||0);onProgress?.(Number(m.t)||0,(m.d as number|null)??null);break;case'seeked':case'pause':keepTime(m.t);if(m.netfly!=='pause')seekOnSeeked(Number(m.t)||0);if(m.netfly==='pause'){pausedRef.current=true;audioCtlRef.current?.pause();}else{pausedRef.current=false;audioCtlRef.current?.seek(Number(m.t)||undefined);}break;case'ended':audioCtlRef.current?.stop();onEnded?.();break;case'error':audioCtlRef.current?.pause();keepTime(m.t);if(pausedRef.current){console.warn('[error] ignoré pendant la pause (stall réseau) — le lecteur n\'est pas réinitialisé');break;}{const cur=list[idxRef.current];if(cur){markDeadVerified(cur.url);if(isLoopbackStream(cur.url)){const file=torrentFileNameRef.current||'unknown';const format=String(m.format||file.split('.').pop()||'unknown');const mediaCode=Number(m.detail||0);logDiag('torrent','media_error',{code:String(mediaCode||m.code||''),format,file,message:String(m.message||''),networkState:m.networkState,readyState:m.readyState,videoWidth:m.videoWidth,videoHeight:m.videoHeight,src:String(m.src||'').slice(0,160)});if(isAndroidShell()&&(mediaCode===3||mediaCode===4)){setTorrentStarting(false);setNativeAsk({url:cur.url,label:cur.label||'Torrent'});console.warn(`[torrent] MEDIA_ERROR code=${mediaCode} format=${format} file=${file} — secours ExoPlayer proposé`);break;}}const status=String((m as {code?:string}).code||'');const reason=status==='MEDIA_ERROR'?'player-media-error':status==='SOURCE_DEAD'?'player-source-dead':'player-error';console.warn(`[play-fail] source=${cur.label||'Source '+(idxRef.current+1)} url=${cur.url} status=${status} reason=${reason}`);}}seekOnError();if(viewRef.current==='player')next();break;case'close':onClose();break;}};window.addEventListener('message',onMsg);return()=>window.removeEventListener('message',onMsg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  // CHANTIER 1 : en mode PiP flottant (pipActive), PAS de verrou de scroll ni
  // d'Escape — la page derrière reste scrollable, la vignette ne se ferme que
  // par son bouton « Fermer » ou la fin de la vidéo.
  useEffect(()=>{if(inline||pipActive)return;const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!document.fullscreenElement){if(menu)setMenu(false);else onClose();}};window.addEventListener('keydown',onKey);const prev=document.body.style.overflow;document.body.style.overflow='hidden';
    // P0-7 (Phase 5.3) : « le truc violet en haut qui réapparaît » — le voile
    // fenêtré est translucide, l'en-tête de l'app passait au travers au retour
    // du plein écran. Tant que le lecteur est ouvert, l'en-tête est masqué.
    document.body.classList.add('pb-open');
    return()=>{window.removeEventListener('keydown',onKey);document.body.style.overflow=prev;document.body.classList.remove('pb-open');};},[inline,pipActive,onClose,menu]);
  // P0-REG — ÉTAT DE RECHERCHE RÉEL. cascadeNow lit le registre module des
  // plugins (synchrone, à chaque rendu — les setState des hooks cascade
  // déclenchent les rendus). Tant que running=true, AUCUNE carte « Bientôt
  // disponible » : c'est le mensonge n°1 (modal à t+4,8 s, sources à t+40 s).
  const cascadeNow=(kind==='live'||kind==='trailer')?null:liveCascadeState(title,kind==='episode'?season:undefined,kind==='episode'?episode:undefined);
  const cascadeRunning=Boolean(cascadeNow&&cascadeNow.running&&cascadeNow.total>0);
  const cur=list[idx],windowed=!inline&&!cinema,
    // P57 P0-2 : une source torrent n'est JAMAIS un « lecteur externe » iframe —
    // c'était le chemin qui faisait ouvrir uTorrent par l'OS.
    hosterMode=view==='embed'&&!!cur&&!failed&&!isTorrentUrl(cur.url);
  useEffect(()=>{if(failed||!cur)setMenu(false);},[failed,cur]);
  const retry=()=>{clearWatchdog();setFailed(false);playerAlive.current=false;extractTried.current.clear();extractPendingRef.current.clear();setExtractPending(new Set());setNativeLaunched(false);
    // P57 P0-2 : retry = mêmes gardes que l'init (torrent → natif, embed → sonde).
    const firstNonTorrent=list.findIndex(s=>!isTorrentUrl(s.url));
    const firstPlayable=list.findIndex(s=>playable(s.url)&&!isTorrentUrl(s.url));
    const i0=firstPlayable>=0?firstPlayable:(firstNonTorrent>=0?firstNonTorrent:0);idxRef.current=i0;setIdx(i0);
    const first=list[i0];
    if(first&&isTorrentUrl(first.url))void launchDirect(i0);
    else if(first&&playable(first.url))void launchDirect(i0);
    else if(first){
      setViewBoth('probe');
      void embedUsable(first.url).then((ok)=>{if(ok)setViewBoth('embed');else{markDeadVerified(first.url);nextRef.current();}});
    }
    else setFailed(true);};
  // QA 2026-12 (crashs APK) : en mode natif Android, l'iframe web est masquée
  // tant qu'ExoPlayer est tenté/actif ; elle ne revient qu'en repli (échec).
  // P0-3 (mission régression 19/12) : la WebView est TOUJOURS visible — le
  // lecteur PWA (menus Sources/Audio/sous-titres/qualité) est le chemin par
  // défaut sur toutes les plateformes, y compris l'APK. Plus jamais masquée
  // par une Activity ExoPlayer automatique.
  const iframeVisible=!failed;
  // Phase 3.5 (Bloc 0) — RÉVEIL du service lecteur (plan Free Railway) :
  // l'iframe du player (netfly-player) peut mettre 30-60 s à répondre au
  // démarrage à froid — un cadre vide sans feedback ressemblait à un crash
  // (bloc 2 : « crash / page blanche » réel). Passé 5 s sans événement load,
  // un voile honnête « Réveil du service en cours… » s'affiche par-dessus,
  // retiré dès que l'iframe a chargé. Aucun changement de routage : l'iframe
  // vit dans le MÊME arbre (ses retries naturels du navigateur continuent).
  const [frameWaking,setFrameWaking]=useState(false);
  const frameLoadedRef=useRef(false);
  const frameWakeTimerRef=useRef<number|null>(null);
  useEffect(()=>{
    if(!frameSrc||view!=='player'||!iframeVisible){setFrameWaking(false);return;}
    frameLoadedRef.current=false;
    setFrameWaking(false);
    if(frameWakeTimerRef.current)window.clearTimeout(frameWakeTimerRef.current);
    frameWakeTimerRef.current=window.setTimeout(()=>{if(!frameLoadedRef.current)setFrameWaking(true);},5000);
    return()=>{if(frameWakeTimerRef.current)window.clearTimeout(frameWakeTimerRef.current);};
  },[frameSrc,view,iframeVisible]);
  // ================================================================
  // P0-3 (Phase 5.11) — LIVE : watchdog de STALLE + reconnexion auto.
  // Retour utilisateur : « la chaîne s'arrête après 2-5 min, ça charge
  // comme un problème de connexion, obligé de relancer ». Cause réelle : le
  // jeton du flux amont (tok=, TTL ~300 s) expire PENDANT la lecture — le
  // buffer ne se remplit plus (stalle) SANS événement 'error' : le watchdog
  // initial ne voit rien. Fix : si plus AUCUN tick progress pendant 15 s,
  // re-résoudre le flux (onRetry → BFF → URL fraîche) automatiquement, 3
  // essais max, message « Flux expiré, reconnexion en cours… » pendant la
  // reconnexion, puis carte d'échec finale honnête. Le compteur survit au
  // remount (nonce → nouveau composant) via sessionStorage — sans lui,
  // chaque remount repartait à 0 et la boucle serait infinie.
  // ================================================================
  const [liveReconnecting,setLiveReconnecting]=useState(false);
  const [liveExhausted,setLiveExhausted]=useState(false);
  const liveLastActivityRef=useRef(Date.now());
  const liveReconnectsRef=useRef(0);
  const liveRetryKeyRef=useRef(kind==='live'?`netfly_live_retries::${title}`:'');
  useEffect(()=>{
    if(kind!=='live')return;
    liveLastActivityRef.current=Date.now();
    try{
      const n=Number(sessionStorage.getItem(liveRetryKeyRef.current)||'0');
      liveReconnectsRef.current=Number.isFinite(n)&&n>0?n:0;
      const flag=Number(sessionStorage.getItem('netfly_live_reconnecting')||'0');
      if(flag&&Date.now()-flag<12000)setLiveReconnecting(true);
    }catch{/* stockage indisponible */}
  },[kind]);
  useEffect(()=>{
    if(kind!=='live')return;
    const id=window.setInterval(()=>{
      if(!playerAlive.current)return; // pas encore démarré : le watchdog initial gère
      if(viewRef.current!=='player')return;
      const idleMs=Date.now()-liveLastActivityRef.current;
      if(idleMs<15000)return;
      if(liveReconnectsRef.current>=3||liveExhausted){
        window.clearInterval(id);
        setLiveReconnecting(false);
        setLiveExhausted(true);
        setFailed(true);
        console.warn('[live] 3 reconnexions automatiques échouées — carte d\u2019échec finale');
        return;
      }
      liveReconnectsRef.current+=1;
      // Démarre une nouvelle fenêtre de surveillance : la résolution BFF
      // peut prendre plusieurs secondes. Sans reset, le watchdog relançait
      // onRetry toutes les 5 s avec le même flux encore en cours de résolution.
      liveLastActivityRef.current=Date.now();
      try{
        sessionStorage.setItem(liveRetryKeyRef.current,String(liveReconnectsRef.current));
        sessionStorage.setItem('netfly_live_reconnecting',String(Date.now()));
      }catch{/* ignore */}
      setLiveReconnecting(true);
      console.warn(`[live] flux sans progression ${Math.round(idleMs/1000)} s → reconnexion auto ${liveReconnectsRef.current}/3`);
      onRetry?.();
    },5000);
    return()=>window.clearInterval(id);
  },[kind,onRetry,liveExhausted]);
  const liveSeenActivity=useCallback(()=>{
    if(kind!=='live')return;
    liveLastActivityRef.current=Date.now();
    if(liveReconnectsRef.current>0){liveReconnectsRef.current=0;}
    try{
      if(liveRetryKeyRef.current)sessionStorage.removeItem(liveRetryKeyRef.current);
      sessionStorage.removeItem('netfly_live_reconnecting');
    }catch{/* ignore */}
    setLiveReconnecting(false);
  },[kind]);

  // ================================================================
  // P0-1 Fix 1.1 (Phase 5.11) — UNE machine à états, UN seul overlay.
  // Avant : chaque overlay était un {cond && <div>} indépendant — deux ou
  // trois s'empilaient simultanément (« Aucune source ne répond » PENDANT
  // « Le moteur torrent démarre… » PENDANT « Réveil du service… », des
  // textes sur des textes sur des logos — captures utilisateur). Désormais
  // une priorité unique, UN SEUL overlay rendu :
  //   fail > nativeLaunched > liveReconnecting > torrentStarting > nativeBusy
  //        > probe > extract > loading/cascade > frameWaking
  // ================================================================
  const showFail=failed||(kind!=='live'&&!cur&&!loading&&!cascadeRunning);
  const overlaySingle=showFail?null
    :nativeLaunched?(
      <div className="pb-extract"><PlayCircle className="pb-fail-ico" strokeWidth={1.6}/><h3>Lecture dans le lecteur natif (demandé explicitement)</h3><p>Vous avez choisi d'ouvrir « {title} » avec ExoPlayer. Les menus Sources/Audio de la PWA restent ici — fermez le lecteur natif ou cette fenêtre pour revenir au lecteur intégré.</p><div className="pb-fail-actions"><button className="glass-button" onClick={onClose}>Fermer</button></div></div>
    )
    :liveReconnecting?(
      <div className="pb-extract" data-testid="live-reconnecting"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]"/><h3>Flux expiré, reconnexion en cours…</h3><p>La chaîne est relancée automatiquement avec une URL fraîche (tentative {liveReconnectsRef.current}/3).</p></div>
    )
    :torrentStarting&&view==='player'?(
      <div className="pb-extract" data-testid="torrent-starting"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]"/><h3>Le moteur torrent démarre…</h3><p>Recherche des pairs et des premières pièces — cela peut prendre 20 à 30 secondes. La lecture suivra automatiquement.</p></div>
    )
    :view==='player'&&isApk&&nativeBusy&&!nativeLaunched?(
      <div className="pb-extract"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]"/><p>Lancement du lecteur natif (demande explicite)…</p></div>
    )
    :view==='probe'?(
      <div className="pb-extract"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]"/><h3>Vérification du flux…</h3><p>Le flux direct est testé avant lancement ; une source muette est contournée automatiquement.</p></div>
    )
    :view==='extract'?(
      <div className="pb-extract"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]"/><h3>Extraction du flux direct…</h3><p>Les extracteurs transforment le lien hébergeur en flux .m3u8/.mp4 — aucune iframe hébergeur ne sera chargée si l'extraction réussit.</p></div>
    )
    :((loading&&!list.length)||(!loading&&cascadeRunning&&!list.length&&viewRef.current==='player'))?(
      <div className="pb-extract" data-testid="player-loading"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]"/><h3>Recherche des sources…</h3><p>{loading?'Le catalogue réel résout les liens de cet épisode — la lecture démarre dès la première source disponible.':'Les dépôts de plugins interrogent leurs hébergeurs en parallèle — les sources arrivent au fil de l\u2019eau.'}</p><p data-testid="sources-live-counter" className="pb-live-counter">Recherche en cours… {list.length} source{list.length>1?'s':''} trouvée{list.length>1?'s':''}{cascadeNow?` · dépôts ${cascadeNow.done}/${cascadeNow.total}`:''}</p></div>
    )
    :frameWaking&&view==='player'?(
      <div className="pb-extract" data-testid="player-waking"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]"/><h3>Réveil du service en cours…</h3><p>Le lecteur Netfly démarre après une pause — cela prend quelques secondes, la lecture suit automatiquement.</p></div>
    )
    :null;
  const frame=<>{view==='player'&&frameSrc&&iframeVisible&&<iframe key={`${frameSrc}#${nonce}`} ref={ref} src={frameSrc} title={title} className="pb-frame" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="origin" onLoad={()=>{frameLoadedRef.current=true;setFrameWaking(false);}}/>}{overlaySingle}{hosterMode&&<iframe key={`embed#${idx}`} src={cur.url} title={`${title} · ${cur.label||'lecteur'}`} className="pb-frame" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="no-referrer"/>}{/* Phase 5.1 (P1-2) + P0-1 Fix 1.1 (5.11) — UNE SEULE carte d'échec,
qui ne coexiste JAMAIS avec un autre overlay (machine à états ci-dessus).
Elle porte désormais « Copier les logs » (P0-1 Fix 1.2 : diagnostic sans
ADB, exigé par la mission). */}{showFail&&<div className="pb-fail"><div className="pb-fail-card glass"><CalendarClock className="pb-fail-ico" strokeWidth={1.6}/><h3>{liveExhausted&&kind==='live'?'Impossible de se reconnecter au flux live':cur?((lastTorrentRef.current||torrentFailureReason)?'Torrent indisponible':'Aucune source ne répond'):(kind==='live'?'Aucune source ne répond pour le moment':'Bientôt disponible sur Netfly')}</h3><p>{liveExhausted&&kind==='live'?'3 reconnexions automatiques ont échoué — le jeton du flux est probablement mort. Réessaie (URL fraîche) ou choisis une autre source.':cur?((lastTorrentRef.current||torrentFailureReason)?`Ce torrent n'a pas pu démarrer (${torrentFailureReason||'erreur de lecture du flux'}). Essaie une autre source.`:`Les ${list.length} sources de ce titre ne répondent pas pour l'instant. Réessaie dans un moment.`):(kind==='live'?'Les sources de cette chaîne ne répondent pas pour l\'instant. Le serveur a tout essayé — réessaie dans un moment.':'Ce titre n\u2019a pas encore de source sur Netfly.')}</p><div className="pb-fail-actions">{(cur||kind==='live')&&<button className="glass-button glass-gold" onClick={()=>{if(kind==='live'&&onRetry)onRetry();else retry();}} data-testid="pb-retry">Réessayer</button>}<button className="glass-button" onClick={()=>{void copyRecentLogs(200).then((ok)=>toast[ok?'success':'error'](ok?'Logs copiés — colle-les dans le rapport':'Copie impossible — Paramètres → Logs'));}} data-testid="pb-copy-logs">Copier les logs</button><button className="glass-button" onClick={onClose}>Fermer</button></div></div></div>}</>;
  // BUG 1 (QA réelle 2026-12) : le menu Sources est TOUJOURS accessible (le
  // bouton ne dépend plus du mode hébergeur) — l'utilisateur peut choisir un
  // lecteur externe même quand un flux direct joue.
  const menuOpen=menu&&list.length>1;
  const directCount=list.filter(s=>playable(s.url)).length;
  const externalCount=list.length-directCount;
  // Ordre d'AFFICHAGE uniquement : directs (badge vert) en haut, lecteurs
  // externes (badge gris) en bas. Les indices d'origine sont conservés pour
  // go(i) — la source courante et le lecteur interne ne bougent pas.
  const menuItems=useMemo(()=>list.map((s,i)=>({s,i})).sort((a,b)=>(playable(b.s.url)?1:0)-(playable(a.s.url)?1:0)),[list,playable]);
  // CI 50334993951 (BUG 4 Black Clover, timeout 10 min) : pendant que le menu
  // Sources est OUVERT, les extractions/résolutions d'arrière-plan mutent
  // `list` à chaque résultat : les boutons étaient remontés/re-sortis en
  // continu (« element is not stable » — Playwright ne pouvait plus cliquer).
  // FIX : le menu rend un INSTANTANÉ figé capturé à l'ouverture ; les mises à
  // jour d'extraction s'appliquent à la réouverture du menu. La lecture, le
  // go(i) et le compteur suivent l'état réel — seul le RENDU du menu ouvert
  // est stable. key={i} : identité stable même quand une URL est remplacée.
  const menuItemsRef=useRef(menuItems);
  menuItemsRef.current=menuItems;
  const menuSnapshotState=useState<Array<{s:BridgeSource;i:number}>>([]);
  const menuSnapshot=menuSnapshotState[0],setMenuSnapshot=menuSnapshotState[1];
  useEffect(()=>{if(menuOpen)setMenuSnapshot(menuItemsRef.current);},Array.of(menuOpen));
  const menuItemsShown=menuOpen?menuSnapshot:menuItems;
  const fr=(n:number,singular:string,plural:string)=>`${n} ${n===1?singular:plural}`;
  // P0-2 (mission régression 19/12) : compteur LIVE pendant la cascade —
  // « Sources en cours : X/Y plugins » tant que des dépôts n'ont pas répondu,
  // et « Chargement des sources… » quand aucune source n'est encore arrivée
  // (plus de placeholder « 1 source » qui faisait croire à une liste définitive).
  const pluginsPending=pluginProg.total>0?Math.max(0,pluginProg.total-pluginProg.done):0;
  const counterText=pluginsPending>0
    ?(list.length?`${fr(list.length,'source','sources')} · Sources en cours : ${pluginProg.done}/${pluginProg.total} plugins`
                  :`Chargement des sources… (dépôts interrogés : ${pluginProg.done}/${pluginProg.total})`)
    :(list.length?`${fr(list.length,'source','sources')} (${fr(directCount,'directe','directes')}, ${fr(externalCount,'externe','externes')})`:'');
  // Libellé nettoyé : le statut est porté par le badge, pas par le texte.
  const menuLabel=(s:BridgeSource,fallback:string)=>{const parts=(s.label||fallback).split('·').map(p=>p.trim()).filter(p=>p&&!/^(flux direct|flux extrait|lecteur externe|lecteur)$/i.test(p)&&!/^(\d{3,4})p$/i.test(p));return parts.join(' · ')||fallback;};
  const resLabel=(s:BridgeSource)=>{const h=heightOf(s);return h?`${h}p · `:'';};
  const sourceMenu=menuOpen&&<><div className="pb-veil" aria-hidden="true" onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();setMenu(false);}}/><div className="pb-srcmenu glass" role="menu" data-testid="sources-menu" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}><h4>Sources</h4>{counterText&&<div className="pb-srccount" data-testid="sources-counter">{counterText}</div>}{pluginsPending>0&&<div className="pb-srcprog" data-testid="sources-progress" role="progressbar" aria-label="Chargement des sources" aria-valuemin={0} aria-valuemax={pluginProg.total} aria-valuenow={pluginProg.done}><div className="pb-srcprog-bar" style={{width:`${Math.round(100*pluginProg.done/Math.max(1,pluginProg.total))}%`}}/></div>}{menuItemsShown.map(({s,i})=>{const direct=playable(s.url);const mkvOnly=mkvBlocked(s.url);const isMkv=isMkvSource(s.url);const isTorrent=typeof isTorrentUrl==='function'&&isTorrentUrl(s.url);return <button key={i} type="button" role="menuitem" data-testid="source-item" data-source-kind={mkvOnly||isMkv?'mkv':isTorrent?'torrent':direct?'direct':'external'} aria-disabled={mkvOnly||undefined} className={i===idx?'on':''} onMouseDown={e=>e.preventDefault()} onClick={()=>{if(mkvOnly){setMkvModal(true);}else if(isMkv&&isApk){setMenu(false);nativeAskOpen(s);}else{go(i);}}}><span>{menuLabel(s,`Source ${i+1}`)}<small>{resLabel(s)}<span className={isTorrent?'pb-badge pb-badge-torrent':direct?'pb-badge pb-badge-direct':'pb-badge pb-badge-external'} data-testid="source-badge">{mkvOnly?'MKV — utilisez l\'app native':isMkv?'MKV · lecteur natif (facultatif)':isTorrent?(isApk||isNativeShell()?'Torrent':'Torrent · app native requise'):direct?'Flux direct':'Lecteur externe'}</span></small></span>{i===idx&&<Check className="h-4 w-4" strokeWidth={2.2}/>}</button>;})}</div></>;
  // CHANTIER 14 : modal MKV — format non lisible par le navigateur (H.265/AV1,
  // AC3/EAC3/DTS…), lisible par mpv (EXE) et ExoPlayer (APK).
  const mkvModalEl=mkvModal&&<><div className="pb-veil" aria-hidden="true" onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();setMkvModal(false);}}/><div className="pb-srcmenu glass" role="dialog" aria-modal="true" aria-label="Application native requise" data-testid="mkv-modal" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}><h4>Ce format nécessite l'application native</h4><p className="pb-audio-hint">Cette source est au format MKV/WebM (codecs H.265, AV1, AC3/DTS…) que le navigateur ne décode pas. L'application Netfly (Windows / Android) la lit en HD via mpv ou ExoPlayer.</p><div style={{display:'flex',gap:12,alignItems:'center',marginTop:8}}><a href={APK_URL} download data-testid="mkv-modal-apk" style={{textDecoration:'underline',color:'var(--gold-bright,#e8b64c)'}}>Obtenir l'application (APK)</a><button type="button" data-testid="mkv-modal-close" onClick={()=>setMkvModal(false)}>Fermer</button></div></div></>;
  // P0-3 : modal « Lire dans le lecteur natif ? » — DEMANDE EXPLICITE (opt-in).
  // « Continuer dans la PWA » (Annuler) = la lecture reste dans la WebView.
  const nativeAskEl=nativeAsk&&<><div className="pb-veil" aria-hidden="true" onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();setNativeAsk(null);}}/><div className="pb-srcmenu glass" role="dialog" aria-modal="true" aria-label="Lire dans le lecteur natif ?" data-testid="native-ask-modal" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}><h4>Lire dans le lecteur natif ?</h4><p className="pb-audio-hint">Cette piste MKV/H.265 peut être lue par ExoPlayer hors de la WebView. Par défaut, la lecture reste DANS Netfly (menus Sources, Audio et sous-titres disponibles). Annuler = rester dans le lecteur intégré.</p><div style={{display:'flex',gap:12,alignItems:'center',marginTop:8,flexWrap:'wrap'}}><button type="button" className="glass-button glass-gold" data-testid="native-ask-go" onClick={nativeAskGo}>Ouvrir avec le lecteur natif</button><button type="button" data-testid="native-ask-cancel" onClick={()=>setNativeAsk(null)}>Continuer dans la PWA</button></div></div></>;
  // Feature C : un torrent n'est PAS lisible dans un navigateur (aucun moteur
  // BitTorrent) — modal « Utilisez l'app native », jamais de saut silencieux.
  const torrentAskEl=torrentNativeAsk&&<><div className="pb-veil" aria-hidden="true" onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();setTorrentNativeAsk(null);}}/><div className="pb-srcmenu glass" role="dialog" aria-modal="true" aria-label="Utilisez l'app native" data-testid="torrent-native-modal" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}><h4>Disponible dans l'app Netfly</h4><p className="pb-audio-hint">Lecture en streaming et téléchargement de « {torrentNativeAsk} » sont disponibles dans l'app Netfly.</p><div className="pb-fail-actions"><a className="glass-button glass-gold" href={APK_URL} download data-testid="torrent-native-apk">Obtenir l'app Android</a><button type="button" className="glass-button" data-testid="torrent-native-cancel" onClick={()=>setTorrentNativeAsk(null)}>Fermer</button></div></div></>;
  // CHANTIER 5 (QA 2026-12) : panneau Audio — piste courante, ajout d'une
  // piste externe (VO vidéo + VF mixée), volumes séparés, synchro ±30 s.
  const audioTracks=audioPanel?audioTrackCandidates(list,idxRef.current):[];
  const audioPanelEl=audioPanel&&<><div className="pb-veil" aria-hidden="true" onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();setAudioPanel(false);}}/><div className="pb-srcmenu glass pb-audiomenu" role="dialog" aria-label="Mixage audio" data-testid="audio-panel" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}><h4>Audio</h4><div className="pb-srccount" data-testid="audio-current">Piste courante : {cur?.label||'Source'}{cur?.lang?` · ${langLabel(cur.lang)}`:''}</div>{!audioMix&&<p className="pb-audio-hint">Ajouter une piste externe — la vidéo reste en VO, la piste choisie est mixée par-dessus :</p>}{audioTracks.map((c)=>{const busy=audioBusy===c.label;return <button key={`${c.url}-${c.sourceIndex}`} type="button" role="menuitem" data-testid="audio-track-candidate" className="pb-audio-row" disabled={!!audioBusy} onMouseDown={e=>e.preventDefault()} onClick={()=>void pickAudioTrack(c)}><span>{c.label}<small>{c.kind==='direct-mp4'?'MP4 · lisible tel quel':'piste audio extraite côté serveur (FFmpeg)'}</small></span>{busy?<Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75}/>:<Headphones className="h-4 w-4" strokeWidth={1.75}/>}</button>;})}{audioBusy&&<div className="pb-audio-busy" data-testid="audio-extracting" role="status"><Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75}/> Extraction audio de « {audioBusy} » : <b data-testid="audio-extract-pct">{audioProg.pct}%</b> — le son démarre dès les premières données<div className="pb-audioprog" data-testid="audio-extract-bar"><div className="pb-audioprog-bar" style={{width:`${audioProg.pct}%`}}/></div><small data-testid="audio-extract-bytes">{audioProg.mb} Mo reçus du résolveur (streaming)</small></div>}{audioMsg&&<p className="pb-audio-error" role="alert">{audioMsg}</p>}{audioMix&&<div className="pb-audio-mix" data-testid="audio-mix-box"><div className="pb-audio-track" data-testid="audio-mix-track">Piste mixée : {audioMix.label}</div><label className="pb-audio-slider">Volume VO (vidéo)<input type="range" min={0} max={1} step={0.05} value={voVolume} data-testid="audio-vol-vo" onChange={e=>setVoVolume(Number(e.target.value))}/><span>{Math.round(voVolume*100)}%</span></label><label className="pb-audio-slider">Volume VF (mix)<input type="range" min={0} max={1} step={0.05} value={audioMix.volume} data-testid="audio-vol-vf" onChange={e=>setAudioMix(m=>m?{...m,volume:Number(e.target.value)}:m)}/><span>{Math.round(audioMix.volume*100)}%</span></label><label className="pb-audio-slider">Synchronisation<input type="range" min={-30} max={30} step={0.5} value={audioMix.offset} data-testid="audio-sync" onChange={e=>setAudioMix(m=>m?{...m,offset:clampOffset(Number(e.target.value))}:m)}/><span data-testid="audio-sync-value">{audioMix.offset>0?'+':''}{audioMix.offset.toFixed(1)} s</span></label><button type="button" className="pb-audio-remove" data-testid="audio-mix-remove" onClick={()=>{audioCtlRef.current?.stop();}}>Retirer la piste mixée</button></div>}</div></>;
  if(inline)return <div className="pb-inline" data-no-immersive><div className="pb-shell">{frame}</div></div>;
  // PHASE 2.2 (QA réelle 2026-12) — le badge « Qualité réelle » est PERMANENT :
  // rendu en mode fenêtre (pied) ET en mode cinéma (incrustation sur la scène).
  // Il se met à jour à chaque `source-resolution` du player (changement de
  // niveau HLS compris) — pas juste à un instant T.
  const qualityBadge=<p className={(cinema?'pb-qbadge ':'')+'pb-meta-src'} data-testid="real-quality">Qualité réelle : {snapHeight(realHeight)}p</p>;
  const floatMode=pipActive===true;
  const toggleDesc=()=>{setDescOpen(v=>{try{localStorage.setItem('netfly_pip_desc_v1',v?'0':'1');}catch{/* ignore */}return !v;});};
  const legacyPip=!floatMode&&pip;
  const metaBody=<>{(descOpen||!floatMode)&&sub&&<p className="pb-meta-sub">{sub}</p>}{(descOpen||!floatMode)&&description&&<p className="pb-meta-desc">{description}</p>}{(descOpen||!floatMode)&&list.length>0&&<p className="pb-meta-src" data-testid="sources-counter-meta">{counterText} · {cur?menuLabel(cur,'Source'):'Source'}{hosterMode?' · lecteur externe':(cur?(isTorrentUrl(cur.url)?' · torrent (moteur natif)':playable(cur.url)?' · flux direct':' · lecteur externe'):' · flux direct')}</p>}{(descOpen||!floatMode)&&realHeight>0&&qualityBadge}{(descOpen||!floatMode)&&nativeDropped>0&&<p className="pb-meta-src pb-native-note" data-testid="native-required" style={{color:'var(--gold-bright,#e8b64c)'}}>App native requise : {nativeDropped} source(s) torrent — <a href={APK_URL} download style={{textDecoration:'underline'}}>Obtenir l'application</a></p>}</>;
  return <div className={(cinema?'pb-backdrop pb-cinema':floatMode?'pb-backdrop pb-float-host':legacyPip?'pb-backdrop pb-pip-backdrop':'pb-backdrop pb-windowed')} data-testid="player-bridge" data-no-immersive onPointerDownCapture={onNativePipDrag} onClick={e=>{if(windowed&&e.target===e.currentTarget)onClose();}}><div className={floatMode?'pb-window pb-pip pb-pip-drag':legacyPip?'pb-window pb-pip':'pb-window'} data-testid={floatMode?'pip-float':undefined} style={floatMode?pipStyle:undefined} {...(floatMode&&pipDrag?pipDrag:{})}><div className="pb-stage">{frame}{cinema&&realHeight>0&&qualityBadge}{sourceMenu}{audioPanelEl}{mkvModalEl}{nativeAskEl}{torrentAskEl}<audio ref={audioElRef} data-netfly-audio="mix" data-testid="audio-mix-el" preload="auto" hidden></audio><div className="pb-winbar">{list.length>1&&<button type="button" className="glass-button pb-srcbtn" aria-label="Changer de source" aria-haspopup="menu" aria-expanded={menuOpen} onMouseDown={e=>e.preventDefault()} onClick={e=>{e.stopPropagation();setMenu(v=>!v);}}><ListVideo className="h-4 w-4" strokeWidth={1.75}/><span>Sources</span></button>}{!floatMode&&<button type="button" className="glass-button glass-round" aria-label="Mixage audio VO/VF" aria-haspopup="dialog" aria-expanded={audioPanel} data-testid="audio-btn" onMouseDown={e=>e.preventDefault()} onClick={e=>{e.stopPropagation();setAudioPanel(v=>!v);}}><Headphones className="h-4 w-4" strokeWidth={1.75}/></button>}{!floatMode&&<button type="button" className="glass-button glass-round" aria-label={cinema?'Réduire':'Mode cinéma'} onClick={()=>{void toggleCinema();}}>{cinema?<Minimize2 className="h-4 w-4" strokeWidth={1.75}/>:<Maximize2 className="h-4 w-4" strokeWidth={1.75}/>}</button>}<button type="button" className="glass-button glass-round" aria-label={floatMode?'Agrandir le lecteur':'Mode PiP'} aria-pressed={floatMode||pip} onClick={()=>{void togglePip();}}><PictureInPicture2 className="h-4 w-4" strokeWidth={1.75}/></button><button type="button" className="glass-button glass-round" aria-label="Fermer" onClick={()=>{if(pip)void togglePip();if(document.fullscreenElement){const fs=document as Document&{exitFullscreen?:()=>Promise<void>};void fs.exitFullscreen?.().catch(()=>{});}void setShellFullscreen(false).catch(()=>{});onClose();}}><X className="h-4 w-4" strokeWidth={1.75}/></button></div></div>{windowed&&<div className={'pb-meta'+(floatMode&&!descOpen?' pb-meta-collapsed':'')}>{poster&&<img className="pb-meta-poster" src={poster} alt="" loading="lazy"/>}<div className="pb-meta-txt"><div className="pb-meta-titlerow"><h3>{title}</h3>{floatMode&&<button type="button" className="pb-meta-collapse" data-testid="pip-desc-toggle" aria-expanded={descOpen} aria-label={descOpen?'Replier la description':'Déplier la description'} title={descOpen?'Replier la description':'Déplier la description'} onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();toggleDesc();}}>{descOpen?<ChevronUp className="h-4 w-4" strokeWidth={1.75}/>:<ChevronDown className="h-4 w-4" strokeWidth={1.75}/>}</button>}</div>{metaBody}</div></div>}</div></div>;
}