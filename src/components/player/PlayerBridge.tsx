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
import { resolveTorrentStream, isTorrentUrl } from '@/lib/native-torrent';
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
  const mkvLoggedRef=useRef<Set<string>>(new Set());
  useEffect(()=>{
    for(const s of base){
      if(!isMkvSource(s.url)||mkvLoggedRef.current.has(s.url))continue;
      mkvLoggedRef.current.add(s.url);
      const route=isAndroidShell()?'apk':isNativeShell()?'exe':'pwa';
      console.log(`[mkv] source=${s.url.slice(0,120)} route=${route} decodable=${webCanDecodeMkv?'oui':'non (navigateur)'}`);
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
  const [playerIdx,setPlayerIdx]=useState(0),playerAlive=useRef(false),[failed,setFailed]=useState(false),[cinema,setCinema]=useState(false),[menu,setMenu]=useState(false),[nonce,setNonce]=useState(0),[realHeight,setRealHeight]=useState(0);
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
  // survit à la fermeture du lecteur (CHANTIER 1) ; si l'utilisateur lance
  // un AUTRE titre, la session PiP précédente continuait de jouer son audio en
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
    if(Number.isFinite(Number(t)))audioClockRef.current={t:Number(t),at:Date.now();};
  // === CHANTIER 5 : mixage audio VO (vidéo) + VF (piste externe) ==========
  const [audioPanel,setAudioPanel]=useState(false);
  // CHANTIER 14 (mission MKV) : clic sur une source MKV hors shell natif ->
  // modal explicite « application native requise » + lien APK (jamais muet).
  const [mkvModal,setMkvModal]=useState(false);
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
  //__PB_SPLIT__
PLACEHOLDER_MARKER_END
