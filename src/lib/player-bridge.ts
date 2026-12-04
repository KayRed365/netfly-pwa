/** Contrat PWA <-> Player-netfly. */
export const PLAYER_URL=((import.meta.env.VITE_PLAYER_URL as string|undefined)||'https://netfly-player-production.up.railway.app').replace(/\/+$/,'');
export const PLAYER_ORIGIN=(()=>{try{return new URL(PLAYER_URL).origin}catch{return''}})();
export type BridgeKind='movie'|'episode'|'live'|'trailer'; export interface BridgeSource{url:string;label?:string;lang?:string;quality?:string}
export interface SkipIds{titleToken?:string;imdb?:string;mal?:string|number;anime?:boolean;season?:number;episode?:number;hasNext?:boolean}
export function buildPlayerUrl(p:{src:string;title?:string;sub?:string;t?:number;kind?:BridgeKind}&SkipIds){const q=new URLSearchParams({embed:'player',src:p.src,kind:p.kind==='trailer'?'movie':(p.kind||'movie')});if(p.title)q.set('title',p.title);if(p.sub)q.set('sub',p.sub);if(p.t&&p.t>5)q.set('t',String(Math.floor(p.t)));if(p.titleToken){q.set('skip','1');q.set('subs','1')}if(p.imdb)q.set('imdb',p.imdb);if(p.mal){q.set('mal',String(p.mal));if(p.anime!==false)q.set('anime','1')}if(p.season)q.set('season',String(p.season));if(p.episode)q.set('episode',String(p.episode));if(p.hasNext)q.set('next','1');return `${PLAYER_URL}/?${q}`}
export type PlayerMessage={netfly:string;[key:string]:unknown}; export type HostMessage={netfly:string;[key:string]:unknown};
export function isPlayerMessage(e:MessageEvent):e is MessageEvent<PlayerMessage>{return!!PLAYER_ORIGIN&&e.origin===PLAYER_ORIGIN&&!!e.data&&typeof e.data==='object'&&typeof(e.data as {netfly?:unknown}).netfly==='string'}
export function postToPlayer(frame:HTMLIFrameElement|null,msg:Record<string,unknown>&{netfly:string}){if(frame?.contentWindow&&PLAYER_ORIGIN)frame.contentWindow.postMessage(msg,PLAYER_ORIGIN)}
