import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Search, Loader2, Check, Camera, ImagePlus } from 'lucide-react';
import { loadCatalogPfps, buildCategories, NEUTRAL_PFP, type Pfp, type PfpCategory } from '@/lib/pfp-catalog';
import { cachedPfpUrl } from '@/lib/pfp-store';
import { checkPfpUpdate } from '@/lib/pfp-drive';
import { useAccount } from '@/hooks/use-account';
import { useProfile } from '@/hooks/use-profile';
import type { AccountAvatar } from '@/lib/account';
import '@/styles/account.css';

/**
 * QA 2026-12 (freeze ~10 s à l'ouverture) : l'ancienne vignette déclenchait
 * `getIconUrl()` AU MONTAGE pour chacune des ~650 icônes — soit des centaines
 * de transactions IndexedDB et de fetch R2 simultanés dès l'ouverture du
 * dialog, qui gelaient le thread principal. Désormais : le navigateur fait le
 * travail nativement (`loading="lazy"` + décodage async), le blob IndexedDB
 * n'est utilisé que s'il est DÉJÀ en mémoire — zéro requête eager.
 */
function PfpThumb({ p }: { p: Pfp }) {
  const [src, setSrc] = useState(() => cachedPfpUrl(p.id) || p.url);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    setSrc(cachedPfpUrl(p.id) || p.url);
  }, [p.id, p.url]);
  return (
    <img
      src={failed ? NEUTRAL_PFP : src}
      alt={p.name}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

/** Taille finale d'une photo importée : 256 px, JPEG ~15-25 Ko dans le JSONB. */
const CUSTOM_PHOTO_MAX = 256;

async function fileToAvatar(file: File): Promise<AccountAvatar> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, CUSTOM_PHOTO_MAX / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const url = canvas.toDataURL('image/jpeg', 0.72);
  return { kind: 'custom', url, name: 'Ma photo' };
}

interface Props { open:boolean; onOpenChange:(v:boolean)=>void; currentId?:string; onPick?:(avatar:AccountAvatar)=>Promise<unknown>|unknown; }

/**
 * Sélecteur d'icône de profil — grille CSS native (QA 2026-12).
 *
 * L'ancienne version empilait react-window (VariableSizeList) au-dessus d'un
 * relevé de taille par ResizeObserver : quand la mesure tombait à 0, un
 * « fallback » tronqué s'affichait (un seul groupe, 6 vignettes, aucun scroll).
 * La grille CSS rend ce scenario impossible : pas de virtualisation, pas de
 * mesure, le conteneur scrolle nativement, tous les groupes de l'onglet actif
 * sont rendus. Les images restent en loading="lazy" (689 icônes max par onglet).
 *
 * Nouveauté QA 2026-12 : deux boutons d'import en tête de grille —
 * « Depuis la galerie » et « Prendre une photo » (caméra arrière sur mobile).
 * La photo est recadrée en 256 px puis stockée dans le profil (data URL).
 */
export default function PfpPicker({open,onOpenChange,currentId,onPick}:Props){
  const {user,updateAvatar}=useAccount(); const {isKid}=useProfile();
  const [all,setAll]=useState<Pfp[]>([]); const [tab,setTab]=useState(''); const [q,setQ]=useState('');
  const [loading,setLoading]=useState(true); const [saving,setSaving]=useState(''); const [errorState,setErrorState]=useState('');
  const [busyFile,setBusyFile]=useState(false);
  const galleryRef=useRef<HTMLInputElement>(null);
  const cameraRef=useRef<HTMLInputElement>(null);
  const selected=currentId??user?.avatar?.id;
  useEffect(()=>{if(!open)return;let alive=true;setLoading(true);setErrorState('');checkPfpUpdate().catch(()=>undefined);loadCatalogPfps().then(items=>{if(alive){setAll(items);setLoading(false);}}).catch(()=>{if(alive){setLoading(false);setErrorState('Catalogue d\u2019icônes indisponible pour le moment.');}});return()=>{alive=false;};},[open]);
  const cats:PfpCategory[]=useMemo(()=>buildCategories(all,{kidsOnly:isKid}),[all,isKid]);
  useEffect(()=>{if(cats.length&&!cats.some(c=>c.id===tab))setTab(cats[0].id);},[cats,tab]);
  const needle=q.trim().toLowerCase();
  const current=useMemo(()=>cats.find(c=>c.id===tab)||cats[0],[cats,tab]);
  const groups=useMemo(()=>!needle?(current?.groups||[]):cats.flatMap(c=>c.groups).map(g=>({...g,items:g.items.filter(i=>i.name.toLowerCase().includes(needle)||i.show.toLowerCase().includes(needle))})).filter(g=>g.items.length),[cats,current,needle]);
  const total=useMemo(()=>cats.reduce((n,c)=>n+c.groups.reduce((m,g)=>m+g.items.length,0),0),[cats]);
  const shown=useMemo(()=>groups.reduce((n,g)=>n+g.items.length,0),[groups]);
  async function choose(p:Pfp){
    const avatar:AccountAvatar={kind:p.kind,id:p.id,url:p.url,name:p.name,show:p.show};
    setSaving(p.id); setErrorState('');
    try {
      if(onPick) await onPick(avatar);
      else {
        const ok = await updateAvatar(avatar);
        if (!ok) setErrorState('La sauvegarde a échoué — réessaie dans un instant.');
        else onOpenChange(false);
        return;
      }
      onOpenChange(false);
    } catch {
      setErrorState('La sauvegarde a échoué — réessaie dans un instant.');
    } finally { setSaving(''); }
  }
  async function chooseFile(file: File | undefined | null) {
    if (!file) return;
    setBusyFile(true); setErrorState('');
    try {
      const avatar = await fileToAvatar(file);
      if (onPick) await onPick(avatar);
      else {
        const ok = await updateAvatar(avatar);
        if (!ok) throw new Error('save-failed');
      }
      onOpenChange(false);
    } catch {
      setErrorState('Impossible de lire cette image — essaie une autre photo.');
    } finally { setBusyFile(false); }
  }
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="pfp-dialog"><DialogHeader><DialogTitle className="text-lg">{isKid?'Choisis ton personnage':'Icônes de profil'}{total>0&&<span className="pfp-count">{total} disponibles</span>}</DialogTitle></DialogHeader>
    <div className="pfp-custom">
      <button type="button" className="pfp-custom-btn" onClick={()=>galleryRef.current?.click()} disabled={busyFile}>
        {busyFile?<Loader2 className="h-4 w-4 animate-spin"/>:<ImagePlus className="h-4 w-4"/>}
        <span>Depuis la galerie</span>
      </button>
      <button type="button" className="pfp-custom-btn" onClick={()=>cameraRef.current?.click()} disabled={busyFile}>
        <Camera className="h-4 w-4"/>
        <span>Prendre une photo</span>
      </button>
      {/* accept="image/*" : galerie du téléphone sur Android/iOS, explorateur de
          fichiers sur desktop. capture="environment" : caméra arrière, sans
          forcer la bascule selfie. */}
      <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={(e)=>{void chooseFile(e.target.files?.[0]);e.target.value='';}}/>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e)=>{void chooseFile(e.target.files?.[0]);e.target.value='';}}/>
    </div>
    <div className="pfp-search"><Search className="h-4 w-4 text-white/40"/><input className="pfp-search-input" data-testid="pfp-search" value={q} onChange={e=>setQ(e.target.value)} placeholder="Chercher un personnage ou une série"/></div>
    {/* BUG 6 (QA réelle 2026-12) : les pilules Films / Séries / Animes sont
        TOUJOURS rendues dès qu'une catégorie existe — les deux points d'entrée
        (navbar et « Gérer les profils ») partagent ce même composant. La recherche
        active passe en surbrillance au lieu de masquer les pilules. */}
    <div className={`pfp-tabs ${needle?'searching':''}`} data-testid="pfp-tabs">{cats.map(c=><button key={c.id} type="button" data-testid={`pfp-tab-${c.id}`} className={`pfp-tab ${c.id===current?.id?'active':''}`} onClick={()=>{setTab(c.id);setQ('');}}>{c.label}</button>)}</div>
    <div className="pfp-scroll" role="grid" aria-label="Icônes de profil">{loading?<div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]"/></div>:errorState?<p className="pfp-empty-msg">{errorState}</p>:!shown?<p className="pfp-empty-msg">Aucun résultat.</p>:groups.map(g=><div key={g.show} className="pfp-group"><div className="pfp-group-title">{g.show}<span>{g.items.length}</span></div><div className="pfp-grid">{g.items.map(p=><button type="button" key={p.id} className={`pfp-item ${selected===p.id?'active':''}`} onClick={()=>choose(p)} title={`${p.name} · ${p.show}`} role="gridcell"><PfpThumb p={p}/>{saving===p.id&&<span className="pfp-busy"><Loader2 className="h-4 w-4 animate-spin"/></span>}{selected===p.id&&saving!==p.id&&<span className="pfp-check"><Check className="h-3.5 w-3.5"/></span>}<span className="pfp-name">{p.name}</span></button>)}</div></div>)}</div></DialogContent></Dialog>;
}
