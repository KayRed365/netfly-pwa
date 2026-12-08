import { useEffect, useMemo, useRef, useState } from 'react';
import { VariableSizeList, type ListChildComponentProps } from 'react-window';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Search, Loader2, Check } from 'lucide-react';
import { loadCatalogPfps, buildCategories, NEUTRAL_PFP, type Pfp, type PfpCategory } from '@/lib/pfp-catalog';
import { getIconUrl } from '@/lib/pfp-store';
import { checkPfpUpdate } from '@/lib/pfp-drive';
import { useAccount } from '@/hooks/use-account';
import { useProfile } from '@/hooks/use-profile';
import type { AccountAvatar } from '@/lib/account';
import '@/styles/account.css';

/**
 * Sélecteur « Icônes de profil ».
 *
 * La liste entière est virtualisée avec react-window. Seules les lignes visibles
 * (plus un petit overscan) sont montées : même avec 641 icônes, le DOM reste
 * borné à quelques dizaines de boutons et le mobile ne chauffe plus.
 */

function PfpThumb({ p }: { p: Pfp }) {
  const [src, setSrc] = useState<string>(NEUTRAL_PFP);
  useEffect(() => {
    let alive = true;
    getIconUrl(p.id, p.url).then((u) => { if (alive && u) setSrc(u); });
    return () => { alive = false; };
  }, [p.id, p.url]);
  return <img src={src} alt={p.name} loading="lazy" decoding="async" onError={() => setSrc(NEUTRAL_PFP)} />;
}

type VirtualRow =
  | { kind: 'header'; key: string; show: string }
  | { kind: 'items'; key: string; items: Pfp[] };

function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, size };
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  currentId?: string;
  onPick?: (avatar: AccountAvatar) => Promise<unknown> | unknown;
}

export default function PfpPicker({ open, onOpenChange, currentId, onPick }: Props) {
  const { user, updateAvatar } = useAccount();
  const { isKid } = useProfile();
  const [all, setAll] = useState<Pfp[]>([]);
  const [tab, setTab] = useState('');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const listRef = useRef<VariableSizeList>(null);
  const box = useBoxSize<HTMLDivElement>();
  const selected = currentId ?? user?.avatar?.id;

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    checkPfpUpdate().catch(() => undefined);
    loadCatalogPfps().then((items) => {
      if (!alive) return;
      setAll(items);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [open]);

  const cats: PfpCategory[] = useMemo(() => buildCategories(all, { kidsOnly: isKid }), [all, isKid]);
  useEffect(() => { if (cats.length && !cats.some((c) => c.id === tab)) setTab(cats[0].id); }, [cats, tab]);

  const needle = q.trim().toLowerCase();
  const current = useMemo(() => cats.find((c) => c.id === tab) || cats[0], [cats, tab]);
  const groups = useMemo(() => {
    if (!needle) return current?.groups || [];
    return cats
      .flatMap((c) => c.groups)
      .map((g) => ({ show: g.show, items: g.items.filter((i) => i.name.toLowerCase().includes(needle) || i.show.toLowerCase().includes(needle)) }))
      .filter((g) => g.items.length);
  }, [cats, current, needle]);
  const total = useMemo(() => cats.reduce((n, c) => n + c.groups.reduce((m, g) => m + g.items.length, 0), 0), [cats]);
  const cols = box.size.width > 0 && box.size.width <= 520 ? 3 : box.size.width <= 680 ? 5 : 6;
  const rows = useMemo<VirtualRow[]>(() => groups.flatMap((g) => {
    const out: VirtualRow[] = [{ kind: 'header', key: `h:${g.show}`, show: g.show }];
    for (let i = 0; i < g.items.length; i += cols) out.push({ kind: 'items', key: `r:${g.show}:${i}`, items: g.items.slice(i, i + cols) });
    return out;
  }), [groups, cols]);

  useEffect(() => { listRef.current?.resetAfterIndex(0, true); listRef.current?.scrollTo(0); }, [rows]);

  async function choose(p: Pfp) {
    const avatar: AccountAvatar = { kind: p.kind, id: p.id, url: p.url, name: p.name, show: p.show };
    setSaving(p.id);
    onOpenChange(false);
    try {
      if (onPick) await onPick(avatar);
      else await updateAvatar(avatar);
    } finally { setSaving(''); }
  }

  const Row = ({ index, style }: ListChildComponentProps) => {
    const row = rows[index];
    if (row.kind === 'header') return <div style={style} className="pfp-virtual-header">{row.show}</div>;
    return (
      <div style={style} className="pfp-virtual-row" role="row">
        {row.items.map((p) => (
          <button key={p.id} type="button" className={`pfp-item ${selected === p.id ? 'active' : ''}`} onClick={() => choose(p)} title={`${p.name} · ${p.show}`} role="gridcell">
            <PfpThumb p={p} />
            {saving === p.id && <span className="pfp-busy"><Loader2 className="h-4 w-4 animate-spin" /></span>}
            {selected === p.id && saving !== p.id && <span className="pfp-check"><Check className="h-3.5 w-3.5" /></span>}
            <span className="pfp-name">{p.name}</span>
          </button>
        ))}
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="pfp-dialog">
        <DialogHeader><DialogTitle className="text-lg">{isKid ? 'Choisis ton personnage' : 'Icônes de profil'}{total > 0 && <span className="pfp-count">{total} disponibles</span>}</DialogTitle></DialogHeader>
        <div className="pfp-search"><Search className="h-4 w-4 text-white/40" /><input className="pfp-search-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un personnage ou une série" /></div>
        {!needle && <div className="pfp-tabs">{cats.map((c) => <button key={c.id} type="button" className={`pfp-tab ${c.id === current?.id ? 'active' : ''}`} onClick={() => { setTab(c.id); listRef.current?.scrollTo(0); }}>{c.label}</button>)}</div>}
        <div className="pfp-virtual-host" ref={box.ref}>
          {loading ? <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]" /></div>
            : !rows.length ? <p className="py-10 text-center text-sm text-white/50">Aucun résultat.</p>
              : box.size.height > 0 && box.size.width > 0 && <VariableSizeList ref={listRef} height={box.size.height} width={box.size.width} itemCount={rows.length} itemKey={(i) => rows[i].key} itemSize={(i) => rows[i].kind === 'header' ? 38 : 118} overscanCount={3} className="pfp-window" role="grid">{Row}</VariableSizeList>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
