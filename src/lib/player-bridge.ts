/** Contrat PWA <-> Player-netfly. */
import { readActive, settingsOf } from '@/lib/profiles';

const PHASE_512_PREVIEW = typeof window !== 'undefined'
  && window.location.hostname === 'deploy-preview-108--netflystreaming517.netlify.app';
export const PLAYER_URL=(PHASE_512_PREVIEW
  ? 'https://deploy-preview-41--netfly-player.netlify.app'
  : ((import.meta.env.VITE_PLAYER_URL as string|undefined)||'https://netfly-player-production.up.railway.app')
).replace(/\/+$/,'');
export const PLAYER_ORIGIN=(()=>{try{return new URL(PLAYER_URL).origin}catch{return''}})();
export type BridgeKind='movie'|'episode'|'live'|'trailer'; export interface BridgeSource{url:string;label?:string;lang?:string;quality?:string;referer?:string;
  /** Feature C — méta torrent Stremio (badge violet, tri, modal natif). */
  addon?:string;seeders?:number;infoHash?:string}
export interface SkipIds{titleToken?:string;imdb?:string;mal?:string|number;anime?:boolean;season?:number;episode?:number;hasNext?:boolean}

/**
 * P0-REG (mission 19/12) — ROUTAGE PAR SOURCE selon le referer exigé.
 *
 * Mesuré réel (curl 19/12, Vikings S01E02) : 11 sources sur 12 refusent le
 * fetch nu du navigateur (403, 302 « taunt/promo », ou CORS ERR_FAILED côté
 * hls.js — le CDN n'envoie pas d'en-têtes CORS). Le résolveur renvoie le
 * Referer à utiliser pour CHAQUE source ; un navigateur ne peut pas le forger
 * (en-tête interdit) -> le flux HLS transite par le relais même-origine
 * /vstream (playlist + segments réécrits, cache conservé). Les MP4 gardent
 * leur URL d'origine : le <video> suit les redirections natives sans CORS et
 * le dood MP4 de Vikings répond 302 -> réel (preuve curl).
 *
 * Sans referer : URL inchangée — le comportement P0 validé (Black Clover)
 * reste bit-à-bit identique.
 */
export function proxyMediaUrl(src: string, referer?: string): string {
  if (!referer || !/^https?:\/\//i.test(referer) || !/^https?:\/\//i.test(src)) return src;
  try {
    if (/\.m3u8(\?|#|$)/i.test(src)) {
      return `${window.location.origin}/vstream?url=${encodeURIComponent(src)}`;
    }
  } catch {/* origine indisponible (SSR/tests) */}
  return src;
}
export function buildPlayerUrl(p:{src:string;title?:string;sub?:string;t?:number;kind?:BridgeKind}&SkipIds){
  // PHASE A v2 (CI 50334993951, faststart 14,3 s > 8 s sur Fast 3G) : les
  // flux HLS directs passent par le proxy même-origine /vstream (cache
  // serveur + préchauffage du master et des premiers segments dès la fiche).
  // La fiche a déjà placé master + segments 0-1 dans le cache serveur via
  // /vstream?warm=1 — au clic, seul le premier segment (~1 Mo) traverse le
  // réseau au lieu de toute la chaîne manifeste. Les MP4 gardent leur URL
  // d'origine (Range natif, moov frontal). Live TV inclus (les playlists
  // media ne sont pas cachées côté serveur : aucun impact live).
  let src=p.src;
  try{
    // Phase 3.3 (Bloc A) — le lecteur vit sur une AUTRE origine (iframe) : une
    // URL relative (« /vstream?url=… » renvoyée par la résolution Live) y serait
    // résolue contre l'origine du PLAYER (qui n'a pas de route /vstream → il
    // répond sa page HTML et hls.js échoue). Toute source relative est donc
    // reconstruite contre l'origine de la PWA AVANT d'être passée à l'iframe.
    if(src.startsWith('/')) src=new URL(src, window.location.origin).toString();
    // Phase 3.3 (Bloc A) — proxyfier aussi les flux NORTHLIVE : leur URL amont
    // (node*.northlive.lol/api/tv_proxy.php?tok=…&pt=…) ne finit PAS par .m3u8
    // mais SERT un manifeste HLS — et refuse toute lecture directe navigateur
    // (empreinte TLS + Referer exigés : testé réel, 403 sans le sidecar BFF).
    const isNorthliveSrc = (() => { try { return /(^|\.)northlive\.lol$/i.test(new URL(src).hostname); } catch { return false; } })();
    if(/^https?:\/\/[^\s]+\.m3u8(\?|#|$)/i.test(src) || isNorthliveSrc){
      // Suffixe .m3u8 : le lecteur Netfly ne charge HLS.js que si l'URL
      // contient « .m3u8 » — sinon il tente le lecteur natif MP4 et reste
      // bloqué sur un manifeste HLS (cause racine « aucune source Northlive
      // ne joue », testé réel 24/12). /vstream.m3u8 = même handler BFF.
      src=`${window.location.origin}/vstream.m3u8?url=${encodeURIComponent(src)}`;
    }
  }catch{/* origine indisponible (SSR/tests) : URL d'origine */}
  const q=new URLSearchParams({embed:'player',src,kind:p.kind==='trailer'?'movie':(p.kind||'movie')});
  if(p.title)q.set('title',p.title);if(p.sub)q.set('sub',p.sub);if(p.t&&p.t>5)q.set('t',String(Math.floor(p.t)));if(p.titleToken){q.set('skip','1');q.set('subs','1')}if(p.imdb)q.set('imdb',p.imdb);if(p.mal){q.set('mal',String(p.mal));if(p.anime!==false)q.set('anime','1')}if(p.season)q.set('season',String(p.season));if(p.episode)q.set('episode',String(p.episode));if(p.hasNext)q.set('next','1');
  // Réglages du profil actif : uniquement des préférences non sensibles dans l'URL.
  const s=settingsOf(readActive());
  // PHASE 4.1 : trois modes. Seul « auto » déclenche la commande autoskip ;
  // « manuel » laisse le bouton au lecteur, « jamais » masque tout.
  if(s.autoSkipIntro||s.skipIntroMode==='auto')q.set('autoskip','1');
  if(s.skipIntroMode==='never')q.set('noskip','1');
  if(s.autoplayNext&&p.hasNext)q.set('autonext','1');
  if(s.defaultQuality!=='auto')q.set('q',s.defaultQuality);
  if(s.dataSaver)q.set('saver','1');
  if(s.audioLang)q.set('alang',s.audioLang);
  if(s.subLang)q.set('slang',s.subLang);
  q.set('ssize',String(Math.max(50,Math.min(200,s.subSize||100))));
  q.set('scolor',String(s.subColor||'#ffffff').replace('#',''));
  q.set('sbg',String(Math.max(0,Math.min(100,s.subBg||0))));
  // Phase 2 (QA 2026-12) : décalage de synchronisation (défaut +1.5 s) et
  // position des sous-titres, persistés PAR PROFIL (Supabase) et appliqués
  // par le lecteur via soffset/sposx/sposy.
  const so=Number(s.subOffset);
  if(Number.isFinite(so))q.set('soffset',String(Math.max(-10,Math.min(10,so))));
  const sx=Number(s.subPosX);
  if(Number.isFinite(sx))q.set('sposx',String(Math.max(0,Math.min(100,sx))));
  const sy=Number(s.subPosY);
  if(Number.isFinite(sy))q.set('sposy',String(Math.max(0,Math.min(60,sy))));
  // PHASE 2.1 : police des sous-titres choisie dans /settings/sous-titres
  // (le lecteur l'applique s'il la connaît, sinon il l'ignore sans erreur).
  if(s.subFont)q.set('sfont',String(s.subFont));
  return `${PLAYER_URL}/?${q}`
}
export type PlayerMessage={netfly:string;[key:string]:unknown}; export type HostMessage={netfly:string;[key:string]:unknown};
export function isPlayerMessage(e:MessageEvent):e is MessageEvent<PlayerMessage>{return!!PLAYER_ORIGIN&&e.origin===PLAYER_ORIGIN&&!!e.data&&typeof e.data==='object'&&typeof(e.data as {netfly?:unknown}).netfly==='string'}
export function postToPlayer(frame:HTMLIFrameElement|null,msg:Record<string,unknown>&{netfly:string}){if(frame?.contentWindow&&PLAYER_ORIGIN)frame.contentWindow.postMessage(msg,PLAYER_ORIGIN)}

/**
 * Règle d'or QA (2026-12, MISSION FINALE) : extracteurs CloudStream JVM partout,
 * iframes hébergeurs en dernier recours. Une URL d'hébergeur connue est éligible
 * à la résolution côté BFF (GET /extract -> résolveur JVM 324 extracteurs ->
 * Onyx complément) -> flux direct .m3u8/.mp4. Le lecteur d'un site hébergeur
 * n'est affiché que si TOUTES les méthodes d'extraction ont échoué.
 * La borne réseau est large (90 s) : la chaîne exhaustive essaye TOUS les
 * extracteurs compatibles avec deux passes de Referer avant de conclure.
 */
// Phase 5.2 (QA 2026-12) : + signature de chemin /e/<id> — les miroirs Voe
// tournants (teresapoliticallearn.com, megankiddifference.com…) gardent ce
// chemin en changeant de domaine ; aligné sur HOSTER_RE du BFF.
const EXTRACTABLE_HOSTER=/(uqload|voe\.|voe-|dood|dsvplay|d0o0d|ds2play|vidzy|vidmoly|filemoon|moonplayer|kerapoxy|ansembed|vidara|smoothpre|trakx|fembed|sibnet|sendvid|streamtape|mixdrop|upstream\.to|multiup|frembed|moviez|streamwish|vidoza|supervideo|multimovies|bigwarp|okru|mail\.ru|\/e\/[a-z0-9]{8,24}(?:\/?$|[\/?#]))/i;
export function isExtractableHoster(url:string){try{return EXTRACTABLE_HOSTER.test(new URL(url).hostname+'/' +new URL(url).pathname);}catch{return false}}

/** Résolution serveur d'un lien hébergeur -> flux direct (BFF /extract). */
export async function extractDirectStream(url:string,title?:string):Promise<{url:string;label?:string}|null>{
  if(!isExtractableHoster(url))return null;
  try{
    // CHANTIER 4 : le titre accompagne chaque appel pour les logs d'audit
    // serveur [extract-attempt] source=… title=….
    const r=await fetch(`/extract?url=${encodeURIComponent(url)}${title?`&title=${encodeURIComponent(title)}`:''}`,{signal:AbortSignal.timeout(90000)});
    if(!r.ok)return null;
    const j=await r.json() as {ok?:boolean;direct?:boolean;url?:string;hoster?:string;type?:string;extractor?:string};
    if(j&&j.ok&&j.direct&&j.url&&/^https?:\/\//i.test(j.url))return{url:j.url,label:j.hoster?`${j.hoster} · flux extrait${j.extractor?` (${j.extractor})`:''}`:undefined};
    return null;
  }catch{return null}
}
