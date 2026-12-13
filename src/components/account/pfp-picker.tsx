import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Search, Loader2, Check } from 'lucide-react';
import { loadCatalogPfps, buildCategories, NEUTRAL_PFP, type Pfp, type PfpCategory } from '@/lib/pfp-catalog';
import { getIconUrl, cachedPfpUrl } from '@/lib/pfp-store';
import { checkPfpUpdate } from '@/lib/pfp-drive';
import { useAccount } from '@/hooks/use-account';
import { useProfile } from '@/hooks/use-profile';
import type { AccountAvatar } from '@/lib/account';
import '@/styles/account.css';

function PfpThumb({ p }: { p: Pfp }) {
  const [src, setSrc] = useState(() => cachedPfpUrl(p.id) || p.url);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false); setSrc(cachedPfpUrl(p.id) || p.url);
    let alive = true;
    getIconUrl(p.id, p.url).then((u) => { if (alive && u) setSrc(u); }).catch(() => undefined);
    return () => { alive = false; };
  }, [p.id, p.url]);
  return <img src={failed ? NEUTRAL_PFP : src} alt={p.name} loading="lazy" decoding="async" onError={() => { if (!failed && src !== p.url) setSrc(p.url); else setFailed(true); }} />;
}

interface Props { open:boolean; onOpenChange:(v:boolean)=>void; currentId?:string; onPick?:(avatar:AccountAvatar)=>Promise<unknown>|unknown; }

/**
 * Sélecteur d'icône de profil — grille CSS native (QA 2026-12).
 *
 * L'ancienne version empilait react-window (VariableSizeList) au-dessus d'un
 * relevé de taille par ResizeObserver : quand la mesure tombait à 0, un
 * « fallback » tronqué s'affichait (un seul groupe, 6 vignettes, aucun scroll —
 * ticket QA « une seule catégorie, impossible de scroller »). La grille CSS
 * rend ce scenario impossible : pas de virtualisation, pas de mesure, le
 * conteneur scrolle nativement, tous les groupes de l'onglet actif sont rendus.
 * Les images restent en loading="lazy" (689 icônes max par onglet).
 */
export default function PfpPicker({open,onOpenChange,currentId,onPick}:Props){
  const {user,updateAvatar}=useAccount(); const {isKid}=useProfile();
  const [all,setAll]=useState<Pfp[]>([]); const [tab,setTab]=useState(''); const [q,setQ]=useState('');
  const [loading,setLoading]=useState(true); const [saving,setSaving]=useState(''); const [error,setError]=useState('');
  const selected=currentId??user?.avatar?.id;
  useEffect(()=>{if(!open)return;let alive=true;setLoading(true);setError('');checkPfpUpdate().catch(()=>undefined);loadCatalogPfps().then(items=>{if(alive){setAll(items);setLoading(false);}}).catch(()=>{if(alive){setLoading(false);setError('Catalogue d\u2019icônes indisponible pour le moment.');}});return()=>{alive=false;};},[open]);
  const cats:PfpCategory[]=useMemo(()=>buildCategories(all,{kidsOnly:isKid}),[all,isKid]);
  useEffect(()=>{if(cats.length&&!cats.some(c=>c.id===tab))setTab(cats[0].id);},[cats,tab]);
  const needle=q.trim().toLowerCase();
  const current=useMemo(()=>cats.find(c=>c.id===tab)||cats[0],[cats,tab]);
  const groups=useMemo(()=>!needle?(current?.groups||[]):cats.flatMap(c=>c.groups).map(g=>({...g,items:g.items.filter(i=>i.name.toLowerCase().includes(needle)||i.show.toLowerCase().includes(needle))})).filter(g=>g.items.length),[cats,current,needle]);
  const total=useMemo(()=>cats.reduce((n,c)=>n+c.groups.reduce((m,g)=>m+g.items.length,0),0),[cats]);
  const shown=useMemo(()=>groups.reduce((n,g)=>n+g.items.length,0),[groups]);
  async function choose(p:Pfp){
    const avatar:AccountAvatar={kind:p.kind,id:p.id,url:p.url,name:p.name,show:p.show};
    setSaving(p.id); setError('');
    try {
      if(onPick) await onPick(avatar);
      else {
        const ok = await updateAvatar(avatar);
        if (!ok) setError('La sauvegarde a échoué — réessaie dans un instant.');
        else onOpenChange(false);
        return;
      }
      onOpenChange(false);
    } catch {
      setError('La sauvegarde a échoué — réessaie dans un instant.');
    } finally { setSaving(''); }
  }
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="pfp-dialog"><DialogHeader><DialogTitle className="text-lg">{isKid?'Choisis ton personnage':'Icônes de profil'}{total>0&&<span className="pfp-count">{total} disponibles</span>}</DialogTitle></DialogHeader><div className="pfp-search"><Search className="h-4 w-4 text-white/40"/><input className="pfp-search-input" value={q} onChange={e=>setQ(e.target.value)} placeholder="Chercher un personnage ou une série"/></div>{!needle&&<div className="pfp-tabs">{cats.map(c=><button key={c.id} type="button" className={`pfp-tab ${c.id===current?.id?'active':''}`} onClick={()=>setTab(c.id)}>{c.label}</button>)}</div>}<div className="pfp-scroll" role="grid" aria-label="Icônes de profil">{loading?<div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]"/></div>:error?<p className="pfp-empty-msg">{error}</p>:!shown?<p className="pfp-empty-msg">Aucun résultat.</p>:groups.map(g=><div key={g.show} className="pfp-group"><div className="pfp-group-title">{g.show}<span>{g.items.length}</span></div><div className="pfp-grid">{g.items.map(p=><button type="button" key={p.id} className={`pfp-item ${selected===p.id?'active':''}`} onClick={()=>choose(p)} title={`${p.name} · ${p.show}`} role="gridcell"><PfpThumb p={p}/>{saving===p.id&&<span className="pfp-busy"><Loader2 className="h-4 w-4 animate-spin"/></span>}{selected===p.id&&saving!==p.id&&<span className="pfp-check"><Check className="h-3.5 w-3.5"/></span>}<span className="pfp-name">{p.name}</span></button>)}</div></div>)}</div></DialogContent></Dialog>;
}
