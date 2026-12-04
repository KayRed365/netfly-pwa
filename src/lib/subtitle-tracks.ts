const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
export interface SubtitleTrack { id:string; label:string; lang:string; provider:string; format:string; score:number; hearing_impaired?:boolean; downloads?:number; }
export async function getSubtitleTracks(token:string, opts:{season?:number;episode?:number;languages?:string[]}={}):Promise<SubtitleTrack[]> {
  if(!token)return[]; const q=new URLSearchParams({season:String(opts.season??1),episode:String(opts.episode??1),languages:(opts.languages||['fr','en']).join(',')});
  try{const c=new AbortController(),timer=window.setTimeout(()=>c.abort(),9000),r=await fetch(`${API_BASE}/v2/title/${encodeURIComponent(token)}/subtitles?${q}`,{signal:c.signal});window.clearTimeout(timer);if(!r.ok)return[];const d=await r.json();return Array.isArray(d.tracks)?d.tracks.slice(0,20):[];}catch{return[];}
}
export function subtitleContentUrl(id:string){return `${API_BASE}/v2/subtitles/content/${encodeURIComponent(id)}`;}
