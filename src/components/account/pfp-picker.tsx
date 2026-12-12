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

interface Props { open: boolean; onOpenChange: (v: boolean) => void; currentId?: string; onPick?: (avatar: AccountAvatar) => Promise<unknown> | unknown; }

/**
 * Sélecteur d'icône de profil (CHANTIER 4).
 *
 * L'ancien rendu virtualisé (react-window + ResizeObserver) ne s'affichait
 * quasiment jamais dans le WebView de l'EXE/APK : la grille mesurait 0px, la
 * liste tombait sur le fallback figé (4 séries, sans défilement) et le
 * catalogue de 659 entrées semblait vide. Le rendu est désormais direct :
 * toutes les catégories en onglets, tous les groupes de l'onglet actif (ou de
 * la recherche) dans un conteneur `overflow-y: auto`, colonnes en CSS pur.
 *
 * Réactivité : le choix est optimiste — l'avatar est poussé dans l'état
 * global (navbar + menu) avant la réponse de Supabase, l'image est pré-cachée
 * en IndexedDB (putIcon) pour s'afficher instantanément, et l'utilisateur est
 * persisté dans localStorage pour survivre au redémarrage (use-account).
 */
export default function PfpPicker({ open, onOpenChange, currentId, onPick }: Props) {
  const { user, updateAvatar } = useAccount();
  const { isKid } = useProfile();
  const [all, setAll] = useState<Pfp[]>([]);
  const [tab, setTab] = useState('');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    checkPfpUpdate().catch(() => undefined);
    loadCatalogPfps()
      .then((items) => { if (alive) { setAll(items); setLoading(false); } })
      .catch(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open]);

  const cats: PfpCategory[] = useMemo(() => buildCategories(all, { kidsOnly: isKid }), [all, isKid]);
  useEffect(() => { if (cats.length && !cats.some((c) => c.id === tab)) setTab(cats[0].id); }, [cats, tab]);

  const needle = q.trim().toLowerCase();
  const current = useMemo(() => cats.find((c) => c.id === tab) || cats[0], [cats, tab]);
  const groups = useMemo(
    () => !needle
      ? (current?.groups || [])
      : cats.flatMap((c) => c.groups)
          .map((g) => ({ ...g, items: g.items.filter((i) => i.name.toLowerCase().includes(needle) || i.show.toLowerCase().includes(needle)) }))
          .filter((g) => g.items.length),
    [cats, current, needle],
  );
  const total = useMemo(() => cats.reduce((n, c) => n + c.groups.reduce((m, g) => m + g.items.length, 0), 0), [cats]);
  const selected = currentId ?? user?.avatar?.id;

  async function choose(p: Pfp) {
    const avatar: AccountAvatar = { kind: p.kind, id: p.id, url: p.url, name: p.name, show: p.show };
    setSaving(p.id);
    // Optimiste : ferme la modale et pousse l'avatar dans l'état global tout
    // de suite ; Supabase est écrit par updateAvatar (avec rollback si échec).
    onOpenChange(false);
    // Pré-chauffe le cache local (IndexedDB) : l'image s'affiche à l'instant
    // même si le réseau/R2 est lent, y compris après redémarrage.
    getIconUrl(p.id, p.url).catch(() => undefined);
    try {
      if (onPick) await onPick(avatar);
      else await updateAvatar(avatar);
    } finally {
      setSaving('');
    }
  }

  const Cell = ({ p }: { p: Pfp }) => (
    <button
      type="button"
      className={`pfp-item ${selected === p.id ? 'active' : ''}`}
      onClick={() => choose(p)}
      title={`${p.name} · ${p.show}`}
      role="gridcell"
    >
      <PfpThumb p={p} />
      {saving === p.id && <span className="pfp-busy"><Loader2 className="h-4 w-4 animate-spin" /></span>}
      {selected === p.id && saving !== p.id && <span className="pfp-check"><Check className="h-3.5 w-3.5" /></span>}
      <span className="pfp-name">{p.name}</span>
    </button>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="pfp-dialog" data-testid="pfp-picker">
        <DialogHeader>
          <DialogTitle className="text-lg">
            {isKid ? 'Choisis ton personnage' : 'Icônes de profil'}
            {total > 0 && <span className="pfp-count">{total} disponibles</span>}
          </DialogTitle>
        </DialogHeader>
        <div className="pfp-search">
          <Search className="h-4 w-4 text-white/40" />
          <input className="pfp-search-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un personnage ou une série" />
        </div>
        {!needle && (
          <div className="pfp-tabs" role="tablist">
            {cats.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={c.id === current?.id}
                className={`pfp-tab ${c.id === current?.id ? 'active' : ''}`}
                onClick={() => setTab(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
        {/* Toutes les entrées de l'onglet actif, défilement natif. */}
        <div className="pfp-virtual-host" data-testid="pfp-scroll">
          {loading ? (
            <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]" /></div>
          ) : !groups.length ? (
            <p className="py-10 text-center text-sm text-white/50">Aucun résultat.</p>
          ) : (
            groups.map((g) => (
              <div key={g.show} data-group={g.show}>
                <div className="pfp-virtual-header">{g.show}</div>
                <div className="pfp-virtual-row" role="row">
                  {g.items.map((p) => <Cell key={p.id} p={p} />)}
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
