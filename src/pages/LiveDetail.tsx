import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Ban, Bell, BellRing, CalendarClock, Check, ChevronDown, ChevronRight, Clock,
  Play, Plus, Share2, SearchX, Tv,
} from 'lucide-react';
import { toast } from 'sonner';
import Navbar from '@/components/layout/Navbar';
import LivePlayer from '@/components/live/LivePlayer';
import ErrorBoundary from '@/components/ErrorBoundary';
import { LiveChannelCard } from '@/components/live/live-cards';
import {
  fetchLiveChannel, formatDayHour, formatHours, kidAllowsChannel, logoProxyUrl,
  liveNowNextAt, liveProgressPct, remainingLabel,
  type LiveChannelFull, type LiveProg,
} from '@/lib/api-live';
import { isLiveFav, pushLiveHistory, toggleLiveFav, upsertLiveContinue } from '@/lib/live-favs';
import { applyHoverFlipClass } from '@/lib/hover-flip';
import {
  isReminderSet, pruneLiveReminders, readLiveReminders, reminderInLabel,
  toggleLiveReminder, dueLiveReminders, removeLiveReminder,
} from '@/lib/live-reminders';
import { kidMaxAge } from '@/lib/kids-filter';
import { CountryFlag } from '@/components/ui/channel-card';
import '@/styles/live.css';

/** Le même filtre « événement » que le BFF (/api/v2/live/events). */
const EVENT_RE = /sport|match|foot|rugby|tennis|basket|course|compétition/i;

/**
 * Phase 3.1 (Bloc A) — FICHE DE DÉTAIL d'une chaîne Live, calquée sur les
 * fiches Films/Séries (mêmes composants, mêmes espacements, mêmes animations) :
 * hero (visuel du programme, logo, nom, programme en cours avec progression
 * temps réel), sections « En ce moment », « À suivre », événements, chaînes
 * similaires. Le pop-up de lecture devient l'action du bouton « Regarder » —
 * le clic sur une carte ouvre désormais CETTE page (deep link partageable).
 */
export default function LiveDetail() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [data, setData] = useState<LiveChannelFull | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [showPlayer, setShowPlayer] = useState(false);
  const [fav, setFav] = useState(() => isLiveFav(decodeURIComponent(slug)));
  const [openProg, setOpenProg] = useState<number | null>(null);
  // Bloc 3 (mission 24/12) : source choisie dans la section discrète « Sources »
  // — passée au lecteur (?src=<slug>, repli automatique côté BFF si elle meurt).
  const [srcChoice, setSrcChoice] = useState<string | undefined>(undefined);
  // Horloge locale (rafraîchie toutes les 30 s) : progression + durée restante
  // sont recalculées SANS refetch — zéro scintillement, zéro appel en boucle.
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const refetchOnEnd = useRef(false);

  const maxAge = kidMaxAge();
  const kidsMode = maxAge !== null;

  // Bloc 2 : détection du survol réel (classe `flip-enabled` sur <html>) pour
  // les cartes « Chaînes similaires » de la fiche.
  useEffect(() => { applyHoverFlipClass(); }, []);

  const load = useCallback(async (s: string) => {
    setLoading(true);
    setNotFound(false);
    refetchOnEnd.current = false;
    const d = await fetchLiveChannel(s);
    if (d && d.channel) setData(d);
    else setNotFound(true);
    setLoading(false);
  }, []);

  useEffect(() => {
    const s = decodeURIComponent(slug);
    setData(null);
    setShowPlayer(false);
    setOpenProg(null);
    setSrcChoice(undefined);
    setFav(isLiveFav(s));
    window.scrollTo({ top: 0 });
    void load(s);
    // Deep link partageable : /live/<slug>?play=1 lance la lecture à l'arrivée.
    if (params.get('play') === '1') setShowPlayer(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // Progression temps réel (Bloc A.2) : horloge 30 s ; quand le programme en
  // cours se termine, la fiche bascule seule sur le suivant (un refetch léger).
  useEffect(() => {
    const t = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const channel = data?.channel || null;
  const epg = data?.epg || { now: null, next: null, list: [] };
  // Bloc D (mission Phase 3.3) — now/next RÉALIGNÉS sur l'horloge à chaque
  // tick de 30 s : un programme terminé bascule sur le suivant SANS attendre
  // le refetch, un programme futur s'affiche « À venir à HH:MM », la barre
  // est recalculée (clamp 0-100). Plus jamais « 1 h 07 restantes » sur 25 min.
  const realigned = liveNowNextAt(epg, nowSec);
  const now = realigned.now;
  const nowEnded = Boolean(now && now.stop <= nowSec);

  const upcoming = useMemo(
    () => epg.list.filter((p) => p.start > nowSec).slice(0, 24),
    [epg.list, nowSec],
  );
  const events = useMemo(
    () => epg.list.filter((p) => EVENT_RE.test(p.category || '') && p.stop > nowSec).slice(0, 10),
    [epg.list, nowSec],
  );
  const similar = useMemo(
    () => (data?.similar || []).filter((c) => kidAllowsChannel(c, maxAge)),
    [data, maxAge],
  );

  useEffect(() => {
    if (!nowEnded || refetchOnEnd.current || !slug) return;
    refetchOnEnd.current = true;
    void load(decodeURIComponent(slug));
  }, [nowEnded, slug, load]);

  // Blocage Enfant : le BFF renvoie la fiche, mais un profil restreint n'a pas
  // le droit de la voir (fail-closed, même filtre que les cartes 1.4).
  const blocked = useMemo(
    () => Boolean(channel && !kidAllowsChannel(channel, maxAge)),
    [channel, maxAge],
  );

  /* ---------- Bloc D — Rappels de programmes ---------- */
  // Version des rappels : déclenche un re-render à chaque pose/retrait.
  const [remV, setRemV] = useState(0);
  const onToggleReminder = useCallback((p: LiveProg) => {
    if (!channel) return;
    const added = toggleLiveReminder({
      epgId: channel.epgId || '',
      channelName: channel.name,
      slug: String(channel.slug || channel.newsid || channel.name),
      title: p.title,
      start: p.start,
    });
    setRemV((v) => v + 1);
    if (added) {
      toast.success(`Rappel posé — « ${p.title} » ${reminderInLabel(p.start, Math.floor(Date.now() / 1000))}`);
    } else {
      toast(`Rappel retiré — « ${p.title} »`);
    }
  }, [channel]);

  // Vérification des rappels DUS : au tick de 30 s + à l'arrivée sur la fiche.
  // Chaque rappel est retiré dès qu'il est notifié (pas de toast en boucle).
  const notified = useRef<Set<string>>(new Set());
  useEffect(() => {
    const check = () => {
      const now = Math.floor(Date.now() / 1000);
      const all = pruneLiveReminders(readLiveReminders(), now);
      for (const r of dueLiveReminders(all, now)) {
        const k = `${r.epgId}:${r.start}`;
        if (notified.current.has(k)) continue;
        notified.current.add(k);
        removeLiveReminder(r.epgId, r.start);
        toast(`« ${r.title} » commence sur ${r.channelName}`, {
          description: 'La chaîne est prête — bonne séance.',
          action: { label: 'Regarder', onClick: () => navigate(`/live/${encodeURIComponent(r.slug)}?play=1`) },
          duration: 12_000,
        });
      }
    };
    check();
    const t = window.setInterval(check, 30_000);
    return () => window.clearInterval(t);
  }, [navigate, remV]);

  const startWatching = useCallback(() => {
    if (!channel) return;
    setShowPlayer(true);
    pushLiveHistory(channel);
    // « Continuer à regarder » : même mécanique que le VOD (A.3).
    if (now) upsertLiveContinue(channel, { ...now, progress_pct: undefined });
  }, [channel, now]);

  // Bloc 3 — choix d'une source depuis la section « Sources » : ouvre la
  // lecture sur cette source précise (le BFF garde le repli automatique).
  const watchSource = useCallback((srcSlug: string) => {
    if (!channel) return;
    setSrcChoice(srcSlug);
    setShowPlayer(true);
    pushLiveHistory(channel);
    if (now) upsertLiveContinue(channel, { ...now, progress_pct: undefined });
  }, [channel, now]);

  // ?play=1 (reprise depuis « Continuer à regarder ») : historique enregistré
  // dès l'ouverture effective du lecteur.
  useEffect(() => {
    if (showPlayer && channel) {
      pushLiveHistory(channel);
      if (now) upsertLiveContinue(channel, { ...now, progress_pct: undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPlayer, channel?.slug]);

  const onToggleFav = useCallback(() => {
    if (!channel) return;
    setFav(toggleLiveFav(channel));
  }, [channel]);

  const onShare = useCallback(async () => {
    const shareData = {
      title: channel?.name || 'Netfly',
      text: channel ? `Regarde ${channel.name} en direct sur Netfly` : 'Netfly',
      url: window.location.href,
    };
    if (navigator.share && navigator.canShare?.(shareData)) {
      try { await navigator.share(shareData); } catch (e) {
        if ((e as Error).name !== 'AbortError') { await navigator.clipboard.writeText(shareData.url); toast.success('Lien copié'); }
      }
    } else {
      try { await navigator.clipboard.writeText(shareData.url); toast.success('Lien copié dans le presse-papiers'); }
      catch { toast.error('Partage indisponible'); }
    }
  }, [channel]);

  function goBack() {
    if (window.history.length > 1) navigate(-1);
    else navigate('/live');
  }

  const backButton = (
    <button onClick={goBack} className="back-fab glass-icon" aria-label="Retour">
      <ArrowLeft className="h-5 w-5" strokeWidth={1.9} />
    </button>
  );

  /* ---------- États propres (jamais de page blanche) ---------- */
  if (notFound) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        {backButton}
        <div className="page-x flex min-h-screen flex-col items-center justify-center text-center" data-testid="live-detail-404">
          <SearchX className="h-10 w-10 text-[var(--gold-bright)]" strokeWidth={1.5} />
          <h1 className="mt-4 text-[var(--fs-title)] font-bold">Chaîne introuvable</h1>
          <p className="mt-2 max-w-md text-[var(--fs-body)] text-muted-foreground">
            Cette chaîne n'existe plus ou est momentanément indisponible.
          </p>
          <Link to="/live" className="glass-button-primary mt-6 inline-flex items-center gap-2" style={{ padding: '11px 24px' }}>
            <Tv className="h-4 w-4" strokeWidth={1.8} /> Voir d'autres chaînes
          </Link>
        </div>
      </div>
    );
  }

  if (blocked && channel) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        {backButton}
        <div className="page-x flex min-h-screen flex-col items-center justify-center text-center" data-testid="live-detail-blocked">
          <Ban className="h-10 w-10 text-[var(--gold-bright)]" strokeWidth={1.5} />
          <h1 className="mt-4 text-[var(--fs-title)] font-bold">Chaîne non autorisée</h1>
          <p className="mt-2 max-w-md text-[var(--fs-body)] text-muted-foreground">
            Le profil {maxAge} ans ne peut pas voir cette chaîne. Seules les chaînes
            {' '}{maxAge && maxAge <= 12 ? 'Jeunesse' : 'Jeunesse et Animation'} sont accessibles.
          </p>
          <Link to="/live" className="glass-button-primary mt-6 inline-flex items-center gap-2" style={{ padding: '11px 24px' }}>
            <Tv className="h-4 w-4" strokeWidth={1.8} /> Voir d'autres chaînes
          </Link>
        </div>
      </div>
    );
  }

  if (loading || !channel) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        {backButton}
        {/* Squelette du hero aux dimensions réelles : aucun saut de layout. */}
        <section className="hero" style={{ height: 'auto', minHeight: 'min(62vh, 640px)' }} aria-hidden>
          <div className="hero-media"><div className="skeleton h-full w-full" /></div>
          <div className="hero-scrim" />
          <div className="relative z-10 flex min-h-[min(62vh,640px)] flex-col justify-end page-x" style={{ paddingBottom: 'clamp(28px, 4vh, 56px)' }}>
            <div className="min-w-0 max-w-3xl">
              <div className="skeleton h-8 w-44 rounded-full" />
              <div className="skeleton mt-4 h-10 w-72 rounded-full" />
              <div className="skeleton mt-3 h-4 w-full max-w-[52ch] rounded-full" />
              <div className="skeleton mt-2 h-4 w-2/3 max-w-[40ch] rounded-full" />
              <div className="skeleton mt-6 h-12 w-52 rounded-full" />
            </div>
          </div>
        </section>
      </div>
    );
  }

  const bgSrc = (!kidsMode && now?.icon) || channel.logo || '';
  const nowPct = liveProgressPct(now, nowSec);

  const expandableDesc = (p: LiveProg) => {
    const bell = (
      <button
        type="button"
        className={`live-slot-bell ${isReminderSet(channel.epgId || '', p.start) ? 'on' : ''}`}
        onClick={(e) => { e.stopPropagation(); onToggleReminder(p); }}
        aria-pressed={isReminderSet(channel.epgId || '', p.start)}
        aria-label={isReminderSet(channel.epgId || '', p.start) ? `Retirer le rappel de « ${p.title} »` : `Me rappeler « ${p.title} »`}
        title={isReminderSet(channel.epgId || '', p.start) ? 'Rappel posé — cliquer pour retirer' : `Me rappeler (${reminderInLabel(p.start, nowSec)})`}
        data-testid="live-reminder-bell"
      >
        {isReminderSet(channel.epgId || '', p.start)
          ? <BellRing className="h-3.5 w-3.5" strokeWidth={1.9} />
          : <Bell className="h-3.5 w-3.5" strokeWidth={1.9} />}
      </button>
    );
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => setOpenProg((cur) => (cur === p.start ? null : p.start))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenProg((cur) => (cur === p.start ? null : p.start)); }
        }}
        aria-expanded={openProg === p.start}
        className="live-slot"
        data-testid="live-slot"
      >
        <span className="live-slot-when">
          <Clock className="h-3.5 w-3.5" strokeWidth={1.8} />
          {formatDayHour(p.start, nowSec)}
          <span className="live-slot-dur">{p.duration_min} min{p.category ? ` · ${p.category}` : ''}</span>
        </span>
        <span className="live-slot-title">{p.title}</span>
        {p.desc ? (
          <span className={`live-slot-desc ${openProg === p.start ? 'open' : ''}`}>{p.desc}</span>
        ) : null}
        {p.desc ? (
          <ChevronDown className={`live-slot-chev ${openProg === p.start ? 'open' : ''}`} strokeWidth={1.8} />
        ) : null}
        <span className="live-slot-bell-wrap">{bell}</span>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      {backButton}

      {/* ---------- Hero : même structure que les fiches Films/Séries ---------- */}
      <section className="hero" style={{ height: 'auto', minHeight: 'min(62vh, 640px)' }} data-testid="live-detail-hero">
        <div className="hero-media">
          {bgSrc ? (
            <img
              src={bgSrc}
              alt=""
              decoding="async"
              fetchPriority="high"
              style={{ objectPosition: 'center 30%' }}
              onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
            />
          ) : null}
        </div>
        <div className="hero-scrim" />

        <div
          className="relative z-10 flex min-h-[min(62vh,640px)] flex-col justify-end page-x"
          style={{ paddingTop: 'calc(var(--safe-top) + var(--nav-h) + 72px)', paddingBottom: 'clamp(28px, 4vh, 56px)' }}
        >
          <div className="min-w-0 max-w-3xl">
            <div className="flex flex-wrap items-center gap-3 animate-fade-in-up">
              {channel.logo ? (
                <img
                  src={logoProxyUrl(channel.logo, 128)}
                  alt=""
                  className="live-detail-logo"
                  loading="eager"
                  decoding="async"
                  onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                />
              ) : (
                <span className="live-detail-logo live-detail-logo-fallback"><Tv className="h-7 w-7" strokeWidth={1.6} /></span>
              )}
              <span className="live-badge" data-testid="live-detail-badge"><span className="live-badge-dot" />En direct</span>
              {channel.category ? <span className="glass-badge !text-white/70">{channel.category}</span> : null}
              {channel.country_code ? (
                <span className="glass-badge"><CountryFlag code={channel.country_code} size="sm" />{channel.country_code}</span>
              ) : null}
            </div>

            <h1 className="hero-title mt-3 animate-fade-in-up">{channel.name}</h1>

            {now ? (
              <>
                <p className="mt-3 text-[var(--fs-body)] font-semibold text-white/90 animate-fade-in-up stagger-1" data-testid="live-detail-now-title">
                  {now.title}
                </p>
                {/* P56 (P1-4) — même avertissement sur la fiche héro. */}
                <p className="mt-1 text-[11px] text-white/45">Programme indicatif — l'horaire amont peut différer du flux réel.</p>
                {now.desc ? (
                  <p className="live-detail-synopsis mt-1.5 animate-fade-in-up stagger-1">{now.desc}</p>
                ) : null}
                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--fs-meta)] text-muted-foreground animate-fade-in-up stagger-1">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.8} />
                    {formatHours(now.start, now.stop)}
                  </span>
                  <span className="inline-flex items-center gap-1.5" data-testid="live-detail-remaining">
                    {remainingLabel(now, nowSec)}
                  </span>
                </div>
                <div
                  className="live-progress live-progress-detail mt-2.5 animate-fade-in-up stagger-2"
                  role="progressbar"
                  aria-valuenow={nowPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div className="live-progress-fill" style={{ width: `${nowPct}%` }} />
                </div>
              </>
            ) : (
              <p className="mt-3 text-[var(--fs-body)] text-muted-foreground animate-fade-in-up stagger-1">
                Programme non renseigné pour le moment.
              </p>
            )}

            <div className="mt-5 flex flex-wrap gap-2.5 animate-fade-in-up stagger-3">
              <button
                type="button"
                onClick={startWatching}
                className="glass-button-primary"
                style={{ padding: '11px 24px' }}
                data-testid="live-detail-watch"
              >
                <Play className="h-4 w-4 fill-current" /> Regarder
              </button>
              <button
                type="button"
                onClick={onToggleFav}
                className={`glass-button ${fav ? 'glass-gold' : ''}`}
                style={{ padding: '11px 20px' }}
                aria-pressed={fav}
                data-testid="live-detail-fav"
              >
                {fav ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" strokeWidth={1.75} />}
                {fav ? 'Dans mes favoris' : 'Ma liste'}
              </button>
              <button type="button" onClick={onShare} className="glass-button" style={{ padding: '11px 20px' }} data-testid="live-detail-share">
                <Share2 className="h-4 w-4" strokeWidth={1.75} /> Partager
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Sections (parité fiche VOD) ---------- */}
      <div className="relative z-10 pb-16 pt-6">
        {/* Bloc 3 (mission 24/12) — section discrète « Sources » : uniquement
            quand la chaîne logique a PLUSIEURS flux (dédup BFF). Choisir une
            source ouvre la lecture sur celle-ci ; le serveur garde son repli. */}
        {(channel.sources?.length || 0) > 1 && (
          <section className="section" data-testid="live-detail-sources">
            <div className="row-head">
              <h2 className="row-title">Sources</h2>
              <span className="text-[var(--fs-meta)] text-muted-foreground">{channel.sources!.length} flux disponibles</span>
            </div>
            <div className="live-src-list glass">
              {channel.sources!.map((s) => (
                <button
                  key={s.slug}
                  type="button"
                  className={`live-src-pill ${srcChoice === s.slug ? 'on' : ''}`}
                  onClick={() => watchSource(s.slug)}
                  data-testid={`live-source-pill-${s.slug}`}
                  title={`Regarder sur ${s.label || s.slug}`}
                >
                  {s.label || s.slug}
                  <small>{s.source === 'northlive' ? 'Northlive' : 'Direct'}</small>
                </button>
              ))}
            </div>
          </section>
        )}
        {now && (
          <section className="section" data-testid="live-detail-now">
            <div className="row-head"><h2 className="row-title">En ce moment</h2></div>
            <div className="live-now-panel glass">
              {now.icon && !kidsMode ? (
                <img
                  src={now.icon}
                  alt=""
                  className="live-now-art"
                  loading="lazy"
                  decoding="async"
                  onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                />
              ) : null}
              <div className="live-now-body">
                <span className="live-now-title">{now.title}</span>
                {now.desc ? <span className="live-now-desc">{now.desc}</span> : null}
                {/* P56 (P1-4) — l'EPG XMLTVFr est INDICATIF : plusieurs chaînes
                    (Boomerang constaté) diffusent un programme différent de la
                    grille amont. On l'affiche avec l'avertissement au lieu de
                    mentir, et sans casser les chaînes où il est exact. */}
                <span className="text-[11px] text-white/45">Programme indicatif — l'horaire amont peut différer du flux réel.</span>
                <span className="live-now-meta">
                  {formatHours(now.start, now.stop)}{now.category ? ` · ${now.category}` : ''} · {remainingLabel(now, nowSec)}
                </span>
                <div className="live-progress mt-2">
                  <div className="live-progress-fill" style={{ width: `${nowPct}%` }} />
                </div>
              </div>
            </div>
          </section>
        )}

        {upcoming.length > 0 && (
          <section className="section" data-testid="live-detail-upcoming">
            <div className="row-head">
              <h2 className="row-title">À suivre</h2>
              <span className="text-[var(--fs-meta)] text-muted-foreground">{upcoming.length} programme{upcoming.length > 1 ? 's' : ''}</span>
            </div>
            <div className="live-timeline glass">
              {upcoming.map((p) => <div key={p.start}>{expandableDesc(p)}</div>)}
            </div>
          </section>
        )}

        {events.length > 0 && (
          <section className="section" data-testid="live-detail-events">
            <div className="row-head"><h2 className="row-title">Événements sur cette chaîne</h2></div>
            <div className="live-timeline glass">
              {events.map((p) => <div key={`ev-${p.start}`}>{expandableDesc(p)}</div>)}
            </div>
          </section>
        )}

        {/* Pas de section « Revoir » : aucun replay dans les sources actuelles —
            on n'invente rien (consigne A.2). */}
        {epg.next && !epg.next.title ? null : null}

        {similar.length > 0 && (
          <section className="section" data-testid="live-detail-similar">
            <div className="row-head"><h2 className="row-title">Chaînes similaires</h2></div>
            <div className="live-similar-grid">
              {similar.map((c) => (
                <LiveChannelCard
                  key={c.slug || c.newsid || c.name}
                  channel={c}
                  epg={c.epg || null}
                  nowSec={nowSec}
                  onClick={(ch) => navigate(`/live/${encodeURIComponent(String(ch.slug || ch.newsid || ch.name))}`)}
                />
              ))}
            </div>
          </section>
        )}

        <p className="mt-6 text-center text-[12px] text-muted-foreground">
          <Link to="/live" className="inline-flex items-center gap-1.5 transition-colors hover:text-[var(--gold-bright)]">
            Toutes les chaînes <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </Link>
        </p>
      </div>

      {showPlayer && channel && (
        <ErrorBoundary label="lecteur-fiche" compact onClose={() => setShowPlayer(false)}>
          <LivePlayer
            channel={channel}
            epg={epg}
            initialSrc={srcChoice}
            onClose={() => setShowPlayer(false)}
          />
        </ErrorBoundary>
      )}
    </div>
  );
}
