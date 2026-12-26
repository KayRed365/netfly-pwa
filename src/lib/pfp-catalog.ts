import { cachedPfpUrl } from './pfp-store';

export type PfpKind = 'catalog';
export interface Pfp { id: string; kind: PfpKind; name: string; show: string; url: string }
export interface PfpCategory { id: string; label: string; groups: { show: string; items: Pfp[] }[] }

/** Base R2 d'origine — utilisée hors shell natif (fonctionne déjà au web). */
export const PFP_BASE: string = ((import.meta.env.VITE_PFP_BASE as string | undefined) || 'https://pub-3ba022b187ce417b91ce25d44f6798fd.r2.dev').replace(/\/$/, '');

/**
 * Shell natif (WebView Tauri Android) : le bucket R2 n'autorise pas l'origine
 * du WebView dans sa politique CORS, et les icônes de profil restaient
 * invisibles (ticket test Android #4). On passe alors par le proxy `/pfp/*`
 * du BFF, en même origine : plus de CORS, icônes identiques. Le navigateur
 * classique garde le bucket en direct.
 */
function pfpBase(): string {
  if (
    typeof window !== 'undefined' &&
    !!(window as { __TAURI__?: unknown }).__TAURI__ &&
    window.location.origin.startsWith('http')
  ) {
    return `${window.location.origin}/pfp`;
  }
  return PFP_BASE;
}

const CATALOG_URL = `${pfpBase()}/catalog.json`;
const LS_KEY = 'nf_pfp_hayafin_catalog_v1';
const LS_TTL = 24 * 3600 * 1000;
/**
 * BUG 6 (QA réelle 2026-12) : un catalogue partiel renvoyé par l'amont (R2
 * dégradé, tronqué) ne doit JAMais écraser un cache local complet — sinon le
 * picker restait réduit (une seule pilule, un seul groupe) pendant 24 h, y
 * compris depuis la navbar. Sous ce seuil, la réponse est jugée malsaine :
 * on garde le cache existant (ou on n'accepte que s'il n'y en a pas).
 */
const MIN_HEALTHY_CATALOG = 20;

export function pfpUrl(uuid: string): string { return `${pfpBase()}/icons/${uuid}.png`; }
export const NEUTRAL_PFP = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#1a1306"/><circle cx="32" cy="25" r="11" fill="#C9993F"/><path d="M12 56c2-11 10-17 20-17s18 6 20 17z" fill="#C9993F"/></svg>');

/** P57 P1-4 (26/12) — PLACEHOLDER INITIALES : si l'avatar ne charge pas
 *  (purge de cache, R2 indisponible), l'initiale du profil s'affiche au lieu
 *  d'une vignette générique — l'utilisateur reconnaît son profil immédiatement. */
export function initialsAvatar(name?: string | null): string {
  const letter = (String(name || '?').trim().charAt(0) || '?').toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#1a1306"/><text x="32" y="40" font-family="Arial, sans-serif" font-size="28" font-weight="700" fill="#C9993F" text-anchor="middle">${letter}</text></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

const ANIME = ['aggretsuko','alice in borderland','arcane','beastars','castlevania','cowboy bebop','cyberpunk','devilman','dragon prince','kakegurui','one piece','pokémon','pokemon','sakamoto','she-ra','ultraman','yasuke'];
/** BUG 6 (QA réelle 2026-12) : la liste ne couvrait que les succès « mots-clés »
 *  — dans le VRAI catalogue, « Films » ne contenait qu'un seul show (Rebel
 *  Moon, 14 icônes) et la pilule semblait vide/cassée. Étendue aux films
 *  réellement présents dans le catalogue (suffixes « (Film) » compris). */
const FILMS = ['army of the dead','bird box','bright','damsel','don\'t look up','enola','extraction','glass onion','gray man','irishman','klaus','marriage story','nimona','old guard','pinocchio','rebel moon','red notice','roma','sea beast','over the moon','vivo','frankenstein','the classics'];
const LABELS: Record<string,string> = { films:'Films', series:'Séries', animes:'Animes', autres:'Autres' };
function category(show:string){const s=show.toLowerCase();if(ANIME.some(x=>s.includes(x)))return'animes';if(FILMS.some(x=>s.includes(x)))return'films';if(/blackpink|ariana|stand-up|comedy special/.test(s))return'autres';return'series';}

/**
 * Shows adaptes aux enfants : dessins animes et animations tout public. Le mode
 * Enfant ne propose QUE des icones de ces univers (pas de personnages matures).
 */
const KID_SHOWS = ['arcane','she-ra','dragon prince','klaus','nimona','sea beast','pinocchio','pokémon','pokemon','my little pony','trolls','gabby','cocomelon',' bluey','spirit','over the moon','the willoughbys','wish dragon','back to the outback','vivo','karma\'s world','ada twist','ridley jones','kid cosmos','sonic','mighty','super monsters','word party','true and the rainbow','chico bon bon','captain underpants','boss baby','jurassic world camp','kung fu panda','madagascar','croods','dreamworks','gracie','ultraman','deepa','dogs in space','transformers','ninjago','lego'];
export function isKidShow(show:string){const s=show.toLowerCase();return KID_SHOWS.some(x=>s.includes(x.trim()));}

interface HayafinItem { uuid:string; name:string; show:string; key?:string }
async function loadItems(): Promise<HayafinItem[]> {
  try { const c=JSON.parse(localStorage.getItem(LS_KEY)||'null') as {t:number;d:HayafinItem[]}|null; if(c&&Date.now()-c.t<LS_TTL&&c.d?.length)return c.d; } catch {}
  try { const r=await fetch(CATALOG_URL,{cache:'no-cache'}); if(!r.ok)throw new Error(String(r.status)); const j=await r.json() as {items?:HayafinItem[]}; const d=(j.items||[]).filter(x=>x.uuid&&x.name&&x.show);
    // BUG 6 : garde-fou anti-catalogue partiel (voir MIN_HEALTHY_CATALOG).
    let prevLen=0; try { prevLen=(JSON.parse(localStorage.getItem(LS_KEY)||'null') as {d?:HayafinItem[]}|null)?.d?.length||0; } catch {}
    if(d.length>=MIN_HEALTHY_CATALOG||d.length>=prevLen){ if(d.length)localStorage.setItem(LS_KEY,JSON.stringify({t:Date.now(),d})); return d; }
    console.warn(`[pfp-catalog] catalogue amont suspect (${d.length} items < ${MIN_HEALTHY_CATALOG}) — cache local de ${prevLen} items conservé`);
    return prevLen>0?(JSON.parse(localStorage.getItem(LS_KEY)||'null') as {d:HayafinItem[]}|null)?.d||[]:d;
  }
  catch { try { return (JSON.parse(localStorage.getItem(LS_KEY)||'null') as {d?:HayafinItem[]}|null)?.d||[]; } catch { return []; } }
}
export async function loadCatalogPfps():Promise<Pfp[]>{return(await loadItems()).map(i=>({id:i.uuid,kind:'catalog',name:i.name,show:i.show,url:pfpUrl(i.uuid)}));}
export const loadNetflixPfps=loadCatalogPfps;
export function buildCategories(items:Pfp[],opts?:{kidsOnly?:boolean}):PfpCategory[]{
  const src = opts?.kidsOnly ? items.filter(p=>isKidShow(p.show)) : items;
  const m=new Map<string,Map<string,Pfp[]>>();
  for(const p of src){const c=category(p.show);if(!m.has(c))m.set(c,new Map());const g=m.get(c)!;if(!g.has(p.show))g.set(p.show,[]);g.get(p.show)!.push(p);}
  return['films','series','animes','autres'].filter(c=>m.has(c)).map(c=>({id:c,label:LABELS[c],groups:[...m.get(c)!.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([show,list])=>({show,items:list}))}));
}
/**
 * Résout l'URL d'affichage d'un avatar :
 * - photo PERSONNALISÉE (galerie/appareil, stockée en data:image dans le JSONB
 *   du profil — QA 2026-12) : renvoyée telle quelle ;
 * - icône du catalogue (uuid 36) : blob IndexedDB si déjà en cache, sinon l'URL
 *   du bucket (ou du proxy /pfp même origine dans le shell natif) ;
 * - URL hébergée connue : renvoyée telle quelle ;
 * - sinon : icône neutre.
 */
export function avatarUrlOf(avatar:{kind?:string;id?:string;url?:string}|null|undefined,seed?:string):string{
  if(!avatar){
    // P57 P1-4 : pas d'avatar défini → initiales du profil (jamais vide).
    return seed ? initialsAvatar(seed) : NEUTRAL_PFP;
  }
  if(typeof avatar.url==='string'&&avatar.url.startsWith('data:image/'))return avatar.url;
  if(avatar.id&&/^[0-9a-f-]{36}$/i.test(avatar.id))return cachedPfpUrl(avatar.id)||pfpUrl(avatar.id);
  if(typeof avatar.url==='string'&&(avatar.url.startsWith(PFP_BASE)||avatar.url.startsWith('/pfp/')))return avatar.url;
  return seed ? initialsAvatar(seed) : NEUTRAL_PFP;
}

/**
 * P57 P1-4 (26/12) — PRÉCHARGEMENT DES AVATARS AU BOOT. Après une purge de
 * cache (cas utilisateur 5.7 : 6 Go vidés dans AppData → IndexedDB avatars
 * supprimés), les photos de profil ne revenaient QU'après navigation vers la
 * page de photos. Désormais, dès le boot (idle) :
 *  1. checkPfpUpdate() re-synchronise le catalogue (no-op si à jour ≤ 1/jour) ;
 *  2. l'avatar du profil ACTIF est préchargé (Image()) → HTTP cache réamorcé ;
 *  3. les 12 premières icônes du catalogue aussi — l'écran « Qui regarde »
 *     est prêt SANS navigation préalable.
 * Fire-and-forget : jamais bloquant, jamais d'erreur visible.
 */
export function preloadAvatarsAtBoot(): void {
  try {
    void (async () => {
      const { checkPfpUpdate } = await import('./pfp-drive');
      void checkPfpUpdate().catch(() => undefined);
      const { readActive } = await import('./profiles');
      const active = readActive();
      const urls: string[] = [];
      const a = active?.avatar ? avatarUrlOf(active.avatar, active.name) : null;
      if (a && /^(https?:|blob:)/.test(a)) urls.push(a);
      const items = await loadCatalogPfps();
      for (const p of items.slice(0, 12)) urls.push(p.url);
      for (const u of urls.slice(0, 14)) {
        const img = new Image();
        img.src = u;
      }
      console.log(`[pfp] préchargement boot : ${urls.length} avatar(s) (actif + catalogue)`);
    })().catch(() => undefined);
  } catch { /* environnement sans DOM : ignoré */ }
}
