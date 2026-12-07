import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Search, Loader2, Check } from 'lucide-react';
import { loadCatalogPfps, buildCategories, NEUTRAL_PFP, type Pfp, type PfpCategory } from '@/lib/pfp-catalog';
import { getIconUrl } from '@/lib/pfp-store';
import { checkPfpUpdate } from '@/lib/pfp-drive';
import { useAccount } from '@/hooks/use-account';
import '@/styles/account.css';

/**
 * Sélecteur « Catalogue PFP ». Onglets Films / Séries / Animes / Autres,
 * groupés par série. Chaque vignette passe par le cache IndexedDB : après le
 * premier affichage, plus aucune requête réseau. Icône neutre si absente.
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

interface Props { open: boolean; onOpenChange: (v: boolean) => void }

export default function PfpPicker({ open, onOpenChange }: Props) {
  const { user, updateAvatar } = useAccount();
  const [cats, setCats] = useState<PfpCategory[]>([]);
  const [tab, setTab] = useState('');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    checkPfpUpdate().catch(() => undefined);
    loadCatalogPfps().then((items) => {
      if (!alive) return;
      const built = buildCategories(items);
      setCats(built);
      setTab((t) => t || built[0]?.id || '');
      setLoading(false);
    });
    return () => { alive = false; };
  }, [open]);

  const current = useMemo(() => cats.find((c) => c.id === tab) || cats[0], [cats, tab]);
  const groups = useMemo(() => {
    if (!current) return [];
    const needle = q.trim().toLowerCase();
    if (!needle) return current.groups;
    return current.groups
      .map((g) => ({ show: g.show, items: g.items.filter((i) => i.name.toLowerCase().includes(needle) || i.show.toLowerCase().includes(needle)) }))
      .filter((g) => g.items.length);
  }, [current, q]);
  const total = useMemo(() => cats.reduce((n, c) => n + c.groups.reduce((m, g) => m + g.items.length, 0), 0), [cats]);

  async function choose(p: Pfp) {
    setSaving(p.id);
    await updateAvatar({ kind: p.kind, id: p.id, url: p.url, name: p.name, show: p.show });
    setSaving('');
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="pfp-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg">
            Icônes de profil
            {total > 0 && <span className="pfp-count">{total} disponibles</span>}
          </DialogTitle>
        </DialogHeader>
        <div className="pfp-search">
          <Search className="h-4 w-4 text-white/40" />
          <input className="pfp-search-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un personnage ou une série" />
        </div>
        <div className="pfp-tabs">
          {cats.map((c) => (
            <button key={c.id} type="button" className={`pfp-tab ${c.id === current?.id ? 'active' : ''}`} onClick={() => setTab(c.id)}>
              {c.label}
            </button>
          ))}
        </div>
        <div className="pfp-scroll">
          {loading ? (
            <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]" /></div>
          ) : !groups.length ? (
            <p className="py-10 text-center text-sm text-white/50">Aucun résultat.</p>
          ) : (
            groups.map((g) => (
              <section key={g.show} className="pfp-group">
                <h3 className="pfp-group-title">{g.show}</h3>
                <div className="pfp-grid">
                  {g.items.map((p) => (
                    <button key={p.id} type="button" className={`pfp-item ${user?.avatar?.id === p.id ? 'active' : ''}`} onClick={() => choose(p)} title={`${p.name} · ${p.show}`}>
                      <PfpThumb p={p} />
                      {saving === p.id && <span className="pfp-busy"><Loader2 className="h-4 w-4 animate-spin" /></span>}
                      {user?.avatar?.id === p.id && saving !== p.id && <span className="pfp-check"><Check className="h-3.5 w-3.5" /></span>}
                      <span className="pfp-name">{p.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
