import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Loader2, Pause, Play, X } from 'lucide-react';
import { findScanSlug, getScanChapters, getScanPanels, type ScanChapter, type ScanPanel } from '@/lib/scans';
import '@/styles/scans.css';

/**
 * Section « Scans » de la fiche d'un anime (Anime-Sama).
 * Rien n'est rendu tant qu'aucun scan n'est trouvé : pas de section vide.
 * Lecteur intégré à la page (pas de pop-up) : défilement vertical, auto-défilement
 * désactivable à vitesse réglable, numéro de page / total, chapitre précédent / suivant.
 */
export default function ScansSection({ title, originalTitle }: { title: string; originalTitle?: string }) {
  const [slug, setSlug] = useState<string | null>(null);
  const [panels, setPanels] = useState<ScanPanel[]>([]);
  const [panel, setPanel] = useState<ScanPanel | null>(null);
  const [chapters, setChapters] = useState<ScanChapter[]>([]);
  const [loadingChapters, setLoadingChapters] = useState(false);
  const [reading, setReading] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSlug(null); setPanels([]); setPanel(null); setChapters([]); setReading(null);
    findScanSlug(title, originalTitle).then(async (s) => {
      if (cancelled || !s) return;
      const p = await getScanPanels(s);
      if (cancelled || !p.length) return;
      setSlug(s); setPanels(p); setPanel(p[0]);
    });
    return () => { cancelled = true; };
  }, [title, originalTitle]);

  useEffect(() => {
    if (!slug || !panel) return;
    let cancelled = false;
    setLoadingChapters(true);
    getScanChapters(slug, panel.path)
      .then((c) => !cancelled && setChapters(c))
      .finally(() => !cancelled && setLoadingChapters(false));
    return () => { cancelled = true; };
  }, [slug, panel]);

  if (!slug || !panels.length) return null;
  const current = reading !== null ? chapters.find((c) => c.n === reading) || null : null;

  return (
    <section className="section">
      <div className="row-head !items-center">
        <h2 className="row-title inline-flex items-center gap-2">
          <BookOpen className="h-[1em] w-[1em] text-[var(--gold-solid)]" strokeWidth={1.75} />
          Scans
          {chapters.length > 0 && (
            <span className="ml-1 text-[var(--fs-meta)] font-normal text-muted-foreground">
              {chapters.length} chapitre{chapters.length > 1 ? 's' : ''}
            </span>
          )}
        </h2>
      </div>

      {panels.length > 1 && (
        <div className="row !pb-3" style={{ ['--n' as string]: 'auto' }}>
          {panels.map((p) => (
            <button key={p.path} onClick={() => { setPanel(p); setReading(null); }}
              className={`filter-button !flex-none ${panel?.path === p.path ? 'active' : ''}`}>
              {p.name} · {p.lang}
            </button>
          ))}
        </div>
      )}

      {current ? (
        <ScanReader
          chapter={current}
          hasPrev={chapters.some((c) => c.n < current.n)}
          hasNext={chapters.some((c) => c.n > current.n)}
          onPrev={() => { const p = [...chapters].reverse().find((c) => c.n < current.n); if (p) setReading(p.n); }}
          onNext={() => { const n = chapters.find((c) => c.n > current.n); if (n) setReading(n.n); }}
          onClose={() => setReading(null)}
        />
      ) : loadingChapters ? (
        <div className="page-x py-4"><Loader2 className="h-5 w-5 animate-spin text-[var(--gold-solid)]" /></div>
      ) : chapters.length ? (
        <div className="page-x">
          <div className="scan-chapters">
            {[...chapters].reverse().map((c) => (
              <button key={c.n} type="button" className="scan-chapter" onClick={() => setReading(c.n)}>
                <span className="scan-chapter-n">Chapitre {c.n}</span>
                <span className="scan-chapter-p">{c.pages.length} pages</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="page-x text-[13px] text-muted-foreground">Aucun chapitre disponible pour le moment.</p>
      )}
    </section>
  );
}

const SPEEDS = [0.5, 1, 1.5, 2, 3];

function ScanReader({ chapter, hasPrev, hasNext, onPrev, onNext, onClose }: {
  chapter: ScanChapter; hasPrev: boolean; hasNext: boolean;
  onPrev: () => void; onNext: () => void; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const [page, setPage] = useState(1);
  const [auto, setAuto] = useState(false);
  const [speed, setSpeed] = useState(1);
  const total = chapter.pages.length;
  const pages = useMemo(() => chapter.pages, [chapter]);

  useEffect(() => { setPage(1); box.current?.scrollTo({ top: 0 }); }, [chapter.n]);

  // Numéro de page : la page dont le haut a dépassé le milieu de la zone de lecture.
  useEffect(() => {
    const el = box.current; if (!el) return;
    const onScroll = () => {
      const imgs = Array.from(el.querySelectorAll<HTMLImageElement>('img[data-page]'));
      const mid = el.scrollTop + el.clientHeight / 2;
      let cur = 1;
      for (const img of imgs) if (img.offsetTop <= mid) cur = Number(img.dataset.page) || cur;
      setPage(cur);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [chapter.n]);

  // Auto-défilement : ~60 px/s × vitesse, s'arrête en bas de chapitre.
  useEffect(() => {
    if (!auto) return;
    const el = box.current; if (!el) return;
    let raf = 0; let last = performance.now();
    const step = (t: number) => {
      const dt = (t - last) / 1000; last = t;
      el.scrollTop += 60 * speed * dt;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) { setAuto(false); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [auto, speed]);

  return (
    <div className="page-x">
      <div className="scan-reader">
        <div className="scan-bar">
          <button type="button" className="scan-btn" onClick={onPrev} disabled={!hasPrev} aria-label="Chapitre précédent">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="scan-title">Chapitre {chapter.n}</span>
          <span className="scan-count">{page} / {total}</span>
          <button type="button" className="scan-btn" onClick={onNext} disabled={!hasNext} aria-label="Chapitre suivant">
            <ChevronRight className="h-4 w-4" />
          </button>
          <span className="scan-sep" />
          <button type="button" className={`scan-btn ${auto ? 'on' : ''}`} onClick={() => setAuto((v) => !v)}
            aria-label={auto ? 'Arrêter le défilement automatique' : 'Défilement automatique'}>
            {auto ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <select className="scan-speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Vitesse">
            {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
          <button type="button" className="scan-btn" onClick={onClose} aria-label="Fermer le chapitre">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div ref={box} className="scan-pages" onWheel={() => auto && setAuto(false)} onTouchStart={() => auto && setAuto(false)}>
          {pages.map((src, i) => (
            <img key={src} src={src} data-page={i + 1} alt={`Page ${i + 1}`}
              loading={i < 3 ? 'eager' : 'lazy'} decoding="async" className="scan-page" />
          ))}
          {hasNext && (
            <button type="button" className="glass-button-primary scan-next" onClick={onNext}>
              Chapitre suivant <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
