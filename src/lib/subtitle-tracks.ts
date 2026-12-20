const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
export interface SubtitleTrack { id:string; label:string; lang:string; provider:string; format:string; score:number; hearing_impaired?:boolean; downloads?:number; }
/** P1-7/P2-15 (mission Phase 2) : libellé EXPLICITE de langue pour les
 * sous-titres — « Français », « English », « Español »… quand l'API n'envoie
 * qu'un code brut (« fr », « en ») ou un label technique. */
const SUB_LANG_NAMES: Record<string, string> = {
  fr: 'Français', fra: 'Français', fre: 'Français',
  en: 'English', eng: 'English',
  es: 'Español', esp: 'Español',
  de: 'Deutsch', deu: 'Deutsch', ger: 'Deutsch',
  it: 'Italiano', ita: 'Italiano',
  pt: 'Português', por: 'Português',
  ru: 'Русский', rus: 'Русский',
  ja: '日本語', jpn: '日本語',
  zh: '中文', zho: '中文',
  ko: '한국어', kor: '한국어',
  ar: 'العربية', ara: 'العربية',
  nl: 'Nederlands', nld: 'Nederlands', dut: 'Nederlands',
  pl: 'Polski', pol: 'Polski',
  tr: 'Türkçe', tur: 'Türkçe',
  sv: 'Svenska', swe: 'Svenska',
  da: 'Dansk', dan: 'Dansk',
  no: 'Norsk', nob: 'Norsk',
  fi: 'Suomi', fin: 'Suomi',
};
export function subtitleLangLabel(track:{label?:string;lang?:string}):string {
  const label=String(track.label||'').trim();
  const lang=String(track.lang||'').trim();
  const technical=/^(fr|en|es|de|it|pt|ru|ja|zh|ko|ar|nl|pl|tr|sv|da|no|fi|und|none)$/i;
  if(label&&!technical.test(label)&&label.toLowerCase()!==lang.toLowerCase())return label;
  if(lang){const k=lang.toLowerCase().split(/[-_]/)[0];if(SUB_LANG_NAMES[k])return SUB_LANG_NAMES[k];}
  if(label&&!technical.test(label))return label;
  return lang?lang.toUpperCase():'Sous-titres';
}
export async function getSubtitleTracks(token:string, opts:{season?:number;episode?:number;languages?:string[]}={}):Promise<SubtitleTrack[]> {
  if(!token)return[]; const q=new URLSearchParams({season:String(opts.season??1),episode:String(opts.episode??1),languages:(opts.languages||['fr','en']).join(',')});
  try{const c=new AbortController(),timer=window.setTimeout(()=>c.abort(),9000),r=await fetch(`${API_BASE}/v2/title/${encodeURIComponent(token)}/subtitles?${q}`,{signal:c.signal});window.clearTimeout(timer);if(!r.ok)return[];const d=await r.json();return Array.isArray(d.tracks)?d.tracks.slice(0,20):[];}catch{return[];}
}
export function subtitleContentUrl(id:string){
  /* BUG 2 (QA 2026-12) : URL ABSOLUE — le Player vit sur un AUTRE domaine
   * (netfly-player-production…) ; un chemin relatif `/api/v2/...` y résolvait
   * en 404 et les cues ne chargeaient jamais. Le BFF pose CORS sur ce chemin. */
  return `${window.location.origin}${API_BASE}/v2/subtitles/content/${encodeURIComponent(id)}`;
}
