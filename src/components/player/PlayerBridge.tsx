import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Maximize2, Minimize2, CalendarClock, ListVideo, Check } from 'lucide-react';
import { buildPlayerUrl, isPlayerMessage, postToPlayer, extractDirectStream, type BridgeKind, type BridgeSource } from '@/lib/player-bridge';
import { getSkipSegments } from '@/lib/skip-segments';
import { getSubtitleTracks, subtitleContentUrl } from '@/lib/subtitle-tracks';
import { externalAudioFor } from '@/lib/audio-sources';
import {
  declaredHeight,
  hosterOf,
  knownAlive,
  markAlive,
  markDead,
  measuredHeight,
  probeAll,
  probedHeight,
  probedHeights,
  recordMeasuredHeight,
} from '@/lib/source-meta';
import '@/styles/player-bridge.css';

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
      else break;
    } catch { break; }
  }
  return out;
}
const REDIRECTORS = /(^|\.)(jmp2\.uk|tinyurl\.com|bit\.ly|is\.gd|rb\.gy|cutt\.ly|shorturl\.at|t\.co)$/i;
function isRedirector(url: string) { try { return REDIRECTORS.test(new URL(url).hostname); } catch { return false; } }
export function isDirectStream(url: string) { return /\.m3u8|\.mp4(\?|#|$)|mpegurl|\/player\/stream\?|\.ts(\?|$)/i.test(url) || isRedirector(url); }
function expand(list: BridgeSource[]): BridgeSource[] { const seen=new Set<string>(),out:BridgeSource[]=[];for(const s of list){const url=stripRelay(s.url);if(seen.has(url))continue;seen.add(url);out.push({...s,url});}return out; }

function heightOf(s: BridgeSource): number | undefined {
  const quality = (s as { quality?: string }).quality;
  return measuredHeight(s.url) ?? probedHeight(s.url) ?? declaredHeight(quality, s.label);
}
function describe(list: BridgeSource[]) {
  return list.map(s => {
    const quality = (s as { quality?: string }).quality;
    return {
      label: s.label,
      lang: s.lang,
      quality,
      type: /\.m3u8|mpegurl/i.test(s.url) ? 'hls' : /\.mp4/i.test(s.url) ? 'mp4' : 'embed',
      hoster: hosterOf(s.url),
      height: heightOf(s),
      heights: probedHeights(s.url),
      ok: knownAlive(s.url),
    };
  });
}
function hosterName(url: string) { return hosterOf(url); }

interface Props {
  sources: BridgeSource[]; title: string; sub?: string; kind?: BridgeKind; startAt?: number; description?: string; poster?: string;
  onClose: () => void; onProgress?: (t:number,d:number|null)=>void; onEnded?:()=>void; onWatchParty?:()=>void;
  frameRef?: React.MutableRefObject<HTMLIFrameElement|null>; onMessage?:(m:Record<string,unknown>)=>void; inline?:boolean;
  titleToken?:string; season?:number; episode?:number; hasNext?:boolean; onNextEpisode?:()=>void;
}
type View='player'|'embed';

export default function PlayerBridge({sources,title,sub,kind='movie',startAt=0,description,poster,onClose,onProgress,onEnded,onWatchParty,frameRef,onMessage,inline,titleToken,season,episode,hasNext,onNextEpisode}:Props){
  const ownRef=useRef<HTMLIFrameElement|null>(null),ref=frameRef??ownRef;
  const base=useMemo(()=>expand(sources.filter(s=>s&&/^https?:\/\//i.test(s.url))),[sources]);
  // Règle d'or « flux directs par défaut » : chaque source hébergeur (iframe)
  // est résolue côté BFF (/extract -> extracteurs Onyx). Quand un flux direct
  // arrive, elle REMPLACE l'iframe dans la liste — le lecteur d'un site
  // hébergeur ne subsiste que si TOUTES les extractions ont échoué.
  const [extracted,setExtracted]=useState<Record<number,BridgeSource>>({});
  const extractTried=useRef<Set<number>>(new Set());
  const list=useMemo(()=>base.map((s,i)=>extracted[i]?{...s,url:extracted[i].url,label:extracted[i].label||s.label}:s),[base,extracted]);
  const playable=useCallback((url:string)=>kind==='live'||isDirectStream(url),[kind]);
  const [idx,setIdx]=useState(0),idxRef=useRef(0),[view,setView]=useState<View>('player'),viewRef=useRef<View>('player');
  const [playerIdx,setPlayerIdx]=useState(0),playerAlive=useRef(false),[failed,setFailed]=useState(false),[cinema,setCinema]=useState(false),[menu,setMenu]=useState(false),[nonce,setNonce]=useState(0);
  const [, setProbeTick]=useState(0);
  const lastT=useRef(startAt),watchdog=useRef<number|null>(null),playerKind=kind==='trailer'?'movie':kind,skipToken=kind==='live'||kind==='trailer'?undefined:titleToken;
  const keepTime=(t:unknown)=>{const n=Number(t);if(kind!=='live'&&Number.isFinite(n)&&n>1)lastT.current=n;};
  const setViewBoth=(v:View)=>{viewRef.current=v;setView(v);};
  const clearWatchdog=()=>{if(watchdog.current)window.clearTimeout(watchdog.current);watchdog.current=null;};
  const frameSrc=useMemo(()=>{const s=list[playerIdx];return s&&playable(s.url)?buildPlayerUrl({src:s.url,title,sub:sub||s.label,t:lastT.current,kind,titleToken:skipToken,season:skipToken?season:undefined,episode:skipToken?episode:undefined,hasNext:!!(skipToken&&hasNext&&onNextEpisode)}):'';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[list,playerIdx,nonce]);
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

  // Extraction proactive : remplace les iframes hébergeurs par des flux directs
  // (max 6 en parallèle, hors Live TV). Une source déjà directe n'est pas touchée.
  useEffect(()=>{
    if(kind==='live')return;
    let alive=true;
    const targets=base
      .map((s,i)=>({s,i}))
      .filter(({s,i})=>!playable(s.url)&&!extractTried.current.has(i));
    if(!targets.length)return;
    targets.forEach(({i})=>extractTried.current.add(i));
    const queue=targets.slice(0,6);
    (async()=>{
      await Promise.all(queue.map(async({s,i})=>{
        const got=await extractDirectStream(s.url);
        if(alive&&got)setExtracted(prev=>({...prev,[i]:{...s,url:got.url,label:got.label||s.label}}));
      }));
    })();
    return()=>{alive=false;};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[base,kind]);

  const answerSkip=useCallback((durationMs:number)=>{if(!skipToken)return;getSkipSegments(skipToken,{season:season??1,episode:episode??1,durationMs}).then(seg=>postToPlayer(ref.current,{netfly:'skip-data',intro:seg.intro,outro:seg.outro,sources:seg.sources}));},[skipToken,season,episode,ref]);
  const answerSubtitles=useCallback(()=>{if(!skipToken)return;getSubtitleTracks(skipToken,{season:season??1,episode:episode??1}).then(tracks=>{if(tracks.length)postToPlayer(ref.current,{netfly:'subtitle-tracks',list:tracks.map(t=>({id:t.id,url:subtitleContentUrl(t.id),label:t.label,lang:t.lang,score:t.score,provider:t.provider}))});});},[skipToken,season,episode,ref]);
  const answerAudio=useCallback(()=>{const audio=externalAudioFor(list,idxRef.current);postToPlayer(ref.current,{netfly:'audio-tracks',list:audio});},[list,ref]);
  const nextRef=useRef<()=>void>(()=>{});
  const armWatchdog=useCallback(()=>{clearWatchdog();watchdog.current=window.setTimeout(()=>nextRef.current(),kind==='live'?START_TIMEOUT+10000:START_TIMEOUT);},[kind]);
  const go=useCallback((i:number)=>{const s=list[i];if(!s)return;idxRef.current=i;setIdx(i);setFailed(false);setMenu(false);if(!playable(s.url)){clearWatchdog();setViewBoth('embed');return;}if(viewRef.current==='player'&&playerAlive.current){postToPlayer(ref.current,{netfly:'load',src:s.url,title,sub:sub||s.label||'',kind:playerKind,t:lastT.current});postToPlayer(ref.current,{netfly:'sources',current:i,list:describe(list)});postToPlayer(ref.current,{netfly:'audio-tracks',list:externalAudioFor(list,i)});}else{playerAlive.current=false;setPlayerIdx(i);setNonce(n=>n+1);setViewBoth('player');}armWatchdog();},[list,ref,title,sub,playerKind,armWatchdog,playable]);
  const next=useCallback(()=>{clearWatchdog();const cur=list[idxRef.current];if(cur)markDead(cur.url);const i=idxRef.current+1;i<list.length?go(i):setFailed(true);},[go,list]);
  useEffect(()=>{nextRef.current=next;},[next]);
  useEffect(()=>{clearWatchdog();idxRef.current=0;setIdx(0);setFailed(false);playerAlive.current=false;const first=list[0];if(first&&!playable(first.url))setViewBoth('embed');else{setPlayerIdx(0);setViewBoth('player');if(first)armWatchdog();}return clearWatchdog;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[list]);
  useEffect(()=>{const onMsg=(e:MessageEvent)=>{if(!isPlayerMessage(e))return;const m=e.data as unknown as Record<string,unknown>&{netfly:string};onMessage?.(m);switch(m.netfly){case'mounted':case'ui-ready':playerAlive.current=true;pushSources();probeThenPush();break;case'ready':case'playing':playerAlive.current=true;clearWatchdog();keepTime(m.t);{const cur=list[idxRef.current];if(cur)markAlive(cur.url);}if(m.netfly==='ready')pushSources();break;case'source-resolution':{const cur=list[idxRef.current];const h=Number(m.height);if(cur&&h>0){recordMeasuredHeight(cur.url,h);markAlive(cur.url);pushSources();}break;}case'pick':{const i=Number(m.i);if(Number.isFinite(i)&&i>=0&&i<list.length)go(i);break;}case'skip-need':answerSkip(Number(m.d)||0);break;case'subtitle-need':answerSubtitles();break;case'audio-need':answerAudio();break;case'next-episode':onNextEpisode?.();break;case'watchparty':onWatchParty?.();break;case'progress':keepTime(m.t);onProgress?.(Number(m.t)||0,(m.d as number|null)??null);break;case'seeked':case'pause':keepTime(m.t);break;case'ended':onEnded?.();break;case'error':keepTime(m.t);if(viewRef.current==='player')next();break;case'close':onClose();break;}};window.addEventListener('message',onMsg);return()=>window.removeEventListener('message',onMsg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[go,list,next,onClose,onEnded,onMessage,onProgress,onWatchParty,pushSources,probeThenPush,answerSkip,answerSubtitles,answerAudio,onNextEpisode]);
  useEffect(()=>{if(inline)return;const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!document.fullscreenElement){if(menu)setMenu(false);else onClose();}};window.addEventListener('keydown',onKey);const prev=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{window.removeEventListener('keydown',onKey);document.body.style.overflow=prev;};},[inline,onClose,menu]);
  const cur=list[idx],windowed=!inline&&!cinema,hosterMode=view==='embed'&&!!cur&&!failed;
  useEffect(()=>{if(!hosterMode)setMenu(false);},[hosterMode]);
  const retry=()=>{clearWatchdog();idxRef.current=0;setIdx(0);setFailed(false);playerAlive.current=false;const first=list[0];if(first&&!playable(first.url))setViewBoth('embed');else{setPlayerIdx(0);setNonce(n=>n+1);setViewBoth('player');armWatchdog();}};
  const frame=<>{view==='player'&&frameSrc&&!failed&&<iframe key={`${frameSrc}#${nonce}`} ref={ref} src={frameSrc} title={title} className="pb-frame" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="origin"/>}{hosterMode&&<iframe key={`embed#${idx}`} src={cur.url} title={`${title} · ${cur.label||'lecteur'}`} className="pb-frame" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="no-referrer"/>}{(failed||!cur)&&<div className="pb-fail"><div className="pb-fail-card glass"><CalendarClock className="pb-fail-ico" strokeWidth={1.6}/><h3>{cur?'Aucune source ne répond':'Bientôt disponible sur Netfly'}</h3><p>{cur?`Les ${list.length} sources de ce titre ne répondent pas pour l'instant. Réessaie dans un moment.`:'Ce titre n’a pas encore de source sur Netfly.'}</p><div className="pb-fail-actions">{cur&&<button className="glass-button glass-gold" onClick={retry}>Réessayer</button>}<button className="glass-button" onClick={onClose}>Fermer</button></div></div></div>}</>;
  const menuOpen=menu&&hosterMode&&list.length>1;
  const resLabel=(s:BridgeSource)=>{const h=heightOf(s);return h?`${h}p · `:'';};
  const sourceMenu=menuOpen&&<><div className="pb-veil" aria-hidden="true" onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();setMenu(false);}}/><div className="pb-srcmenu glass" role="menu" onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}><h4>Sources <small>{list.length}</small></h4>{list.map((s,i)=><button key={`${s.url}-${i}`} type="button" role="menuitem" className={i===idx?'on':''} onMouseDown={e=>e.preventDefault()} onClick={()=>go(i)}><span>{s.label||`Source ${i+1}`}<small>{resLabel(s)}{playable(s.url)?'Flux direct':`Lecteur ${hosterName(s.url)}`}</small></span>{i===idx&&<Check className="h-4 w-4" strokeWidth={2.2}/>}</button>)}</div></>;
  if(inline)return <div className="pb-inline" data-no-immersive><div className="pb-shell">{frame}</div></div>;
  return <div className={cinema?'pb-backdrop pb-cinema':'pb-backdrop pb-windowed'} data-no-immersive onClick={e=>{if(windowed&&e.target===e.currentTarget)onClose();}}><div className="pb-window"><div className="pb-stage">{frame}{sourceMenu}<div className="pb-winbar">{hosterMode&&list.length>1&&<button type="button" className="glass-button pb-srcbtn" aria-label="Changer de source" aria-haspopup="menu" aria-expanded={menuOpen} onMouseDown={e=>e.preventDefault()} onClick={e=>{e.stopPropagation();setMenu(v=>!v);}}><ListVideo className="h-4 w-4" strokeWidth={1.75}/><span>Sources</span></button>}<button type="button" className="glass-button glass-round" aria-label={cinema?'Réduire':'Mode cinéma'} onClick={()=>setCinema(v=>!v)}>{cinema?<Minimize2 className="h-4 w-4" strokeWidth={1.75}/>:<Maximize2 className="h-4 w-4" strokeWidth={1.75}/>}</button><button type="button" className="glass-button glass-round" aria-label="Fermer" onClick={onClose}><X className="h-4 w-4" strokeWidth={1.75}/></button></div></div>{windowed&&<div className="pb-meta">{poster&&<img className="pb-meta-poster" src={poster} alt="" loading="lazy"/>}<div className="pb-meta-txt"><h3>{title}</h3>{sub&&<p className="pb-meta-sub">{sub}</p>}{description&&<p className="pb-meta-desc">{description}</p>}{list.length>0&&<p className="pb-meta-src">{list.length} source{list.length>1?'s':''} · {cur?.label||'Source'}{hosterMode?` · lecteur ${hosterName(cur.url)}`:' · flux direct'}</p>}</div></div>}</div></div>;
}
