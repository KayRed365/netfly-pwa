import { useEffect, useMemo, useRef, useState } from 'react';
import { VariableSizeList, type ListChildComponentProps } from 'react-window';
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
  const [src, setSrc] = useState(() => cachedPfpUrl(p.id) || p.url || NEUTRAL_PFP);
  useEffect(() => {
    let alive = true;
    setSrc(cachedPfpUrl(p.id) || p.url || NEUTRAL_PFP);
    getIconUrl(p.id, p.url).then((u) => { if (alive && u) setSrc(u); }).catch(() => undefined);
    return () => { alive = false; };
  }, [p.id, p.url]);
  return <img src={src} alt={p.name} loading="lazy" decoding="async" onError={() => { if (src !== p.url && p.url) setSrc(p.url); else setSrc(NEUTRAL_PFP); }} />;
}

type VirtualRow = { kind: 'header'; key: string; show: string } | { kind: 'items'; key: string; items: Pfp[] };
type RowData = { rows: VirtualRow[]; cols: number; selected: string; onSelect: (p: Pfp) => void };
function Row({ index, style, data }: ListChildComponentProps<RowData>) {
  const row = data.rows[index];
  if (row.kind === 'header') return <div style={style} className="pfp-row-head">{row.show}</div>;
  return <div style={{ ...style, gridTemplateColumns: `repeat(${data.cols},minmax(0,1fr))` }} className="pfp-grid pfp-grid-virtual">{row.items.map((p) => <button key={p.id} type="button" className={`pfp-item${data.selected === p.id ? ' on' : ''}`} onClick={() => data.onSelect(p)}><span className="pfp-img"><PfpThumb p={p} />{data.selected === p.id && <i><Check className="h-3.5 w-3.5" /></i>}</span><small>{p.show}</small></button>)}</div>;
}

export default function PfpPicker({ open, onOpenChange, value, onSelect, forKid = false }: { open: boolean; onOpenChange: (v: boolean) => void; value?: string; onSelect: (a: AccountAvatar) => void; forKid?: boolean }) {
  const { user } = useAccount(); const { active } = useProfile();
  const [all, setAll] = useState<Pfp[]>([]), [loading, setLoading] = useState(true), [query, setQuery] = useState(''), [tab, setTab] = useState('Tous');
  const box = useRef<HTMLDivElement>(null); const list = useRef<VariableSizeList>(null); const [width, setWidth] = useState(600);
  useEffect(() => { if (!open) return; setLoading(true); checkPfpUpdate(user?.username || '', active?.id || '').catch(() => undefined).finally(() => loadCatalogPfps().then(setAll).finally(() => setLoading(false))); }, [open, user?.username, active?.id]);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, e.contentRect.width))); ro.observe(el); return () => ro.disconnect(); }, [open]);
  const cols = width < 430 ? 3 : width < 680 ? 5 : 6;
  const cats = useMemo(() => buildCategories(all, forKid), [all, forKid]);
  const rows = useMemo(() => { const q = query.trim().toLowerCase(); const chosen: PfpCategory[] = tab === 'Tous' ? cats : cats.filter((c) => c.show === tab); const out: VirtualRow[] = []; for (const c of chosen) { const items = c.items.filter((p) => !q || `${p.name} ${p.show}`.toLowerCase().includes(q)); if (!items.length) continue; out.push({ kind: 'header', key: `h-${c.show}`, show: c.show }); for (let i = 0; i < items.length; i += cols) out.push({ kind: 'items', key: `${c.show}-${i}`, items: items.slice(i, i + cols) }); } return out; }, [cats, tab, query, cols]);
  useEffect(() => list.current?.resetAfterIndex(0, true), [cols, rows.length]);
  const pick = (p: Pfp) => { onSelect({ type: 'catalog', id: p.id, url: p.url }); onOpenChange(false); };
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="pfp-dialog"><DialogHeader><DialogTitle>Choisir une icône</DialogTitle></DialogHeader><div className="pfp-search"><Search className="h-4 w-4" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher un personnage ou une série" /></div><div className="pfp-tabs"><button className={tab === 'Tous' ? 'on' : ''} onClick={() => setTab('Tous')}>Tous</button>{cats.map((c) => <button key={c.show} className={tab === c.show ? 'on' : ''} onClick={() => setTab(c.show)}>{c.show}</button>)}</div><div ref={box} className="pfp-listbox">{loading ? <div className="pfp-loading"><Loader2 className="h-5 w-5 animate-spin" /> Chargement…</div> : <VariableSizeList ref={list} width={width} height={Math.min(520, window.innerHeight * .56)} itemCount={rows.length} itemSize={(i) => rows[i].kind === 'header' ? 38 : 118} itemData={{ rows, cols, selected: value || '', onSelect: pick }} overscanCount={3}>{Row}</VariableSizeList>}</div></DialogContent></Dialog>;
}
