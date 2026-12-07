import { useEffect, useMemo, useRef, useState } from 'react';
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
 * Selecteur « Icones de profil ».
 *
 * Performance (surchauffe mobile) : on ne monte jamais les 641 images d'un coup.
 * Chaque groupe (serie) est une section dont les vignettes ne sont rendues que
 * lorsqu'elle entre dans la zone visible (IntersectionObserver, marge 600 px).
 * Hors ecran, le groupe n'est qu'un bloc vide a la bonne hauteur estimee, donc
 * le defilement reste stable et le DOM reste leger.
 *
 * Mode Enfant : seules les icones de dessins animes tout public sont proposees.
 * Recherche : elle parcourt TOUTES les categories (ex. « Stranger Things »), pas
 * seulement l'onglet courant.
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

/** Groupe rendu seulement quand il est (presque) visible. */
function LazyGroup({ show, count, root, children }: { show: string; count: number; root: Element | null; children: () => React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => setVisible(e.isIntersecting)),
      { root, rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [root]);
  // Hauteur estimee : ~6 colonnes desktop, ~3 mobile, 110 px par ligne.
  const cols = typeof window !== 'undefined' && window.innerWidth <= 640 ? 3 : 6;
  const est = 36 + Math.ceil(count / cols) * 116;
  return (
    <section ref={ref} className="pfp-group" style={visible ? undefined : { minHeight: est }}>
      <h3 className="pfp-group-title">{show}</h3>
      {visible && children()}
    </section>
  );
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Icone actuellement selectionnee (pour la coche). Par defaut : avatar du compte. */
  currentId?: string;
  /** Cible personnalisee (ex. un profil). Par defaut : avatar du compte. */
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
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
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
    // Recherche globale, toutes categories confondues.
    return cats
      .flatMap((c) => c.groups)
      .map((g) => ({ show: g.show, items: g.items.filter((i) => i.name.toLowerCase().includes(needle) || i.show.toLowerCase().includes(needle)) }))
      .filter((g) => g.items.length);
  }, [cats, current, needle]);
  const total = useMemo(() => cats.reduce((n, c) => n + c.groups.reduce((m, g) => m + g.items.length, 0), 0), [cats]);

  async function choose(p: Pfp) {
    const avatar: AccountAvatar = { kind: p.kind, id: p.id, url: p.url, name: p.name, show: p.show };
    setSaving(p.id);
    // Fermeture immediate : l'UI est deja a jour (mise a jour optimiste).
    onOpenChange(false);
    try {
      if (onPick) await onPick(avatar);
      else await updateAvatar(avatar);
    } finally {
      setSaving('');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="pfp-dialog">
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
          <div className="pfp-tabs">
            {cats.map((c) => (
              <button key={c.id} type="button" className={`pfp-tab ${c.id === current?.id ? 'active' : ''}`} onClick={() => { setTab(c.id); scroller?.scrollTo({ top: 0 }); }}>
                {c.label}
              </button>
            ))}
          </div>
        )}
        <div className="pfp-scroll" ref={setScroller}>
          {loading ? (
            <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-[var(--gold-bright)]" /></div>
          ) : !groups.length ? (
            <p className="py-10 text-center text-sm text-white/50">Aucun résultat.</p>
          ) : (
            groups.map((g) => (
              <LazyGroup key={`${tab}-${needle}-${g.show}`} show={g.show} count={g.items.length} root={scroller}>
                {() => (
                  <div className="pfp-grid">
                    {g.items.map((p) => (
                      <button key={p.id} type="button" className={`pfp-item ${selected === p.id ? 'active' : ''}`} onClick={() => choose(p)} title={`${p.name} · ${p.show}`}>
                        <PfpThumb p={p} />
                        {saving === p.id && <span className="pfp-busy"><Loader2 className="h-4 w-4 animate-spin" /></span>}
                        {selected === p.id && saving !== p.id && <span className="pfp-check"><Check className="h-3.5 w-3.5" /></span>}
                        <span className="pfp-name">{p.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </LazyGroup>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
