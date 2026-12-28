import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Plus, Lock, Baby, Pencil, Trash2, ArrowLeft, Loader2, ImageIcon } from 'lucide-react';
import { useAccount } from '@/hooks/use-account';
import { useProfile, setActiveProfile, refreshLocks } from '@/hooks/use-profile';
import { listProfiles, saveProfile, deleteProfile, unlockProfile, profileError, readActive, type Profile, type AgeRating } from '@/lib/profiles';
import { avatarUrlOf, NEUTRAL_PFP } from '@/lib/pfp-catalog';
import type { AccountAvatar } from '@/lib/account';
import PinPad from './pin-pad';
import PfpPicker from './pfp-picker';
import '@/styles/profiles.css';

const AGES: AgeRating[] = [7, 10, 12, 13, 16, 18];
type View =
  | { k: 'pick' }
  | { k: 'pin'; profile: Profile }
  | { k: 'guardPin'; profile: Profile }
  | { k: 'edit'; profile: Profile | null }
  | { k: 'parentPin'; then: 'save' | 'delete'; profile: Profile | null; draft?: Draft };
interface Draft { name: string; isKid: boolean; maxAge: AgeRating; pin: string; clearPin: boolean; avatar: AccountAvatar | null }

/**
 * Fallback visuel (ticket PFP Android) : si une icône ne charge pas (réseau,
 * proxy indisponible, UUID absent du bucket), on affiche l'icône par défaut
 * au lieu d'une vignette vide. Jamais de boucle : on désactive onError.
 */
function avatarFallback(e: SyntheticEvent<HTMLImageElement>) {
  e.currentTarget.onerror = null;
  e.currentTarget.src = NEUTRAL_PFP;
}

export default function ProfileGate() {
  const { user, isGuest, loading: accLoading } = useAccount();
  const { needsPick } = useProfile();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [hasParentPin, setHasParentPin] = useState(false);
  const [view, setView] = useState<View>({ k: 'pick' });
  const [manage, setManage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // BUG 1 (QA réelle 2026-12, faille PIN) : la gestion des profils ouvrait le
  // formulaire d'édition d'un profil protégé SANS jamais demander son code —
  // n'importe qui pouvait renommer le profil, changer/retirer son PIN ou voir
  // ses réglages depuis « Gérer les profils ». Désormais la modification
  // exige le PIN du profil, validé SERVEUR (RPC profile_unlock — bcrypt côté
  // Supabase, 5 essais rates = 5 min de blocage), et 3 échecs locaux
  // verrouillent la saisie 30 s.
  const guardFails = useRef(0);
  const [lockLeft, setLockLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pfpOpen, setPfpOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>({ name: '', isKid: false, maxAge: 18, pin: '', clearPin: false, avatar: null });
  // Décompte du verrouillage local (3 échecs -> 30 s sans saisie). NB : TOUS
  // les hooks restent AVANT le retour anticipé plus bas — un hook déclaré
  // après « return null » changeait le nombre de hooks entre deux rendus et
  // plantait l'app au premier affichage de « Qui regarde ? » (CI e2e-real
  // 2026-12-15 : toutes les specs profils tombaient en écran blanc).
  useEffect(() => {
    if (lockLeft <= 0) return;
    const t = window.setInterval(() => setLockLeft((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearInterval(t);
  }, [lockLeft === 0]);
  const reload = useCallback(async () => { const r = await listProfiles(); if (r.ok) { setProfiles(r.data.profiles); setHasParentPin(r.data.hasParentPin); } setLoading(false); }, []);
  useEffect(() => { if (needsPick) { setLoading(true); reload(); } }, [needsPick, reload]);
  // PHASE 1.1 (QA réelle 2026-12) : « Changer de profil » depuis un profil
  // protégé réaffichait le clavier PIN au lieu du sélecteur. Cause : ce
  // composant reste monté (il rend `null`) pendant toute la session ; son
  // état `view` gardait `{ k: 'pin', profile }` du déblocage initial. Dès que
  // `needsPick` repassait à vrai (sortie du profil), le rendu re prenait la
  // branche « pin » — l'utilisateur avait l'impression de devoir déverrouiller
  // pour POUVOIR quitter. Le PIN protège l'ENTRÉE, jamais la sortie : on
  // remet donc l'écran sur le sélecteur à chaque retour à « Qui regarde ? ».
  useEffect(() => {
    if (needsPick) { setView({ k: 'pick' }); setErr(''); setManage(false); guardFails.current = 0; setLockLeft(0); }
  }, [needsPick]);

  // === Phase 5.2 (P2-1) — fond « Qui regarde ? » v2 (backdrops 16:9) ========
  // Retour utilisateur incident 25/12 : posters nus 2:3 + « rien au premier
  // rendu ». Corrections :
  //   · UNE seule requête rapide (/api/v2/trending/hero — backdrops 16:9
  //     réels + métadonnées : titre, note, genre, chaîne/league) au lieu de
  //     deux fetches trending dont le plus lent bloquait l'affichage ;
  //   · affichage DÈS la première donnée (set incrémental, préchargement
  //     Image avant bascule — pas de flash) ;
  //   · bandeau de métadonnées discret (style héros VOD : titre + note +
  //     genre/diffuseur), opacité 0.7, JAMAIS par-dessus les profils.
  // Rotation en fondu 9 s conservée · prefers-reduced-motion respecté ·
  // repli dégradé DA si aucune donnée (dégradé statique d'origine).
  // NB : TOUS les hooks restent AVANT le retour anticipé plus bas.
  interface HeroItem {
  kind: string;
  title: string;
  backdrop: string;
  meta: string;
  rating: number | null;
  genres: string[];
  year: number | null;
  runtime?: number | null;
  channel?: string;
  startsAt?: string;
  channelLogo?: string;
}
  const [covers, setCovers] = useState<HeroItem[]>([]);
  const [bgIndex, setBgIndex] = useState(0);
  const [bgShown, setBgShown] = useState<number[]>([]);
  // Phase 5.4 (P0-1) : si le backdrop courant échoue (APK hors-ligne, réseau
  // lent), le bandeau de texte disparaît aussi — jamais de carte posée sur un
  // fond noir (constat capture APK : « fond noir + carte Dune »).
  const [bgFailed, setBgFailed] = useState<number[]>([]);
  // P5.10 B-4 — régression capture 8 (5.9) : « fond gris foncé uni — ZÉRO
  // backdrop, ZÉRO blur/glass, ZÉRO chips ». Cause exacte : tout le layer
  // .pf-bg (backdrops + verre glacé + chips) vivait sous
  // {covers.length > 0 && …} — quand /api/v2/trending/hero ne répond pas
  // (Railway froid, réseau lent), le layer était DÉMONTÉ. Corrections :
  //   1. le DERNIER hero est persisté en localStorage et restauré INSTANTANÉMENT
  //      au montage (cold start = fetch lent, image déjà là) ;
  //   2. si rien n'arrive, une cover de repli STATIQUE (SVG 16:9 embarqué,
  //      zéro réseau) garantit un fond visuel ;
  //   3. le layer .pf-bg (+ .pf-bg-glass blur 20px saturate 180%) est rendu
  //      DÈS le montage, plus jamais conditionné aux données réseau.
  const HERO_CACHE_KEY = 'netfly_hero_v1';
  const FALLBACK_HERO: HeroItem = {
    kind: 'fallback',
    title: 'Netfly',
    backdrop:
      'data:image/svg+xml;utf8,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><defs><radialGradient id="g" cx="30%" cy="20%" r="90%"><stop offset="0%" stop-color="#24314f"/><stop offset="55%" stop-color="#131a2b"/><stop offset="100%" stop-color="#070a12"/></radialGradient><linearGradient id="v" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#d2ae6d" stop-opacity="0.18"/><stop offset="100%" stop-color="#2b6cb0" stop-opacity="0.10"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/><rect width="1280" height="720" fill="url(#v)"/></svg>',
      ),
    meta: 'Votre catalogue',
    rating: null,
    genres: [],
    year: null,
  };
  useEffect(() => {
    // 1) restauration instantanée du dernier hero connu (zéro attente réseau).
    try {
      const raw = localStorage.getItem(HERO_CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw) as HeroItem[];
        if (Array.isArray(cached) && cached.length && cached[0]?.backdrop) {
          setCovers(cached.slice(0, 12));
          setBgShown([0, 1].filter((i) => i < Math.min(cached.length, 12)));
        }
      }
    } catch { /* cache illisible : repli dégradé */ }
    // 2) rafraîchissement réseau (comme avant) ; succès → cache mis à jour.
    let alive = true;
    (async () => {
      try {
        const d = await fetch('/api/v2/trending/hero', { signal: AbortSignal.timeout(20_000) })
          .then((r) => (r.ok ? r.json() : { items: [] }))
          .catch(() => ({ items: [] as HeroItem[] }));
        const items: HeroItem[] = (d.items || [])
          .filter((t: HeroItem) => t && t.backdrop && t.title)
          .slice(0, 12);
        if (alive && items.length) {
          // Premier visuel affiché dès réception, préchargé AVANT bascule.
          const preload = (u: string) => { const im = new Image(); im.src = u; return im; };
          preload(items[0].backdrop);
          if (items[1]) preload(items[1].backdrop);
          setCovers(items);
          setBgShown([0, 1].filter((i) => i < items.length));
          try { localStorage.setItem(HERO_CACHE_KEY, JSON.stringify(items)); } catch { /* quota */ }
        } else if (alive) {
          // AUCUN hero (serveur froid) → cover statique embarquée, JAMAIS le
          // fond gris nu de la capture 8. Les covers restaurées du cache
          // (prev.length > 0) sont conservées telles quelles.
          setCovers((prev) => (prev.length ? prev : [FALLBACK_HERO]));
          setBgShown((prev) => (prev.length ? prev : [0]));
        }
      } catch { /* pas de hero : le repli dégradé d'origine reste */ }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (covers.length < 2) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; // pas de rotation auto
    const t = window.setInterval(() => {
      setBgIndex((i) => {
        const n = covers.length;
        const nxt = (i + 1) % n;
        setBgShown((r) => [...new Set([...r, nxt, (nxt + 1) % n])]); // la suivante préchargée en avance
        return nxt;
      });
    }, 9000);
    return () => window.clearInterval(t);
  }, [covers]);
  if (accLoading || isGuest || !needsPick) return null;

  const pick = async (p: Profile) => { if (p.has_pin) { setErr(''); setView({ k: 'pin', profile: p }); return; } setActiveProfile(p); refreshLocks(); };

  /** Édition d'un profil protégé : le PIN du profil est demandé AVANT. */
  const guardEdit = (p: Profile) => { setErr(''); guardFails.current = 0; setLockLeft(0); setView({ k: 'guardPin', profile: p }); };

  const submitGuardPin = async (pin: string) => {
    if (view.k !== 'guardPin' || lockLeft > 0) return;
    setBusy(true); setErr('');
    // Validation SERVEUR (pas un simple état client) : profile_unlock vérifie
    // le bcrypt côté Supabase et comptabilise les essais rates.
    const r = await unlockProfile(view.profile.id, pin);
    setBusy(false);
    const msg = r.ok ? '' : profileError((r as { ok: false; error: string }).error);
    if (r.ok) {
      guardFails.current = 0;
      openEdit(view.profile); // le profil reste NON actif : on édite seulement
      return;
    }
    guardFails.current += 1;
    if (guardFails.current >= 3) {
      setLockLeft(30);
      setErr("Trop d'essais. Nouvelle tentative dans 30 s.");
    } else {
      setErr(msg);
    }
  };
  const submitPin = async (pin: string) => { if (view.k !== 'pin') return; setBusy(true); setErr(''); const r = await unlockProfile(view.profile.id, pin); setBusy(false); if (r.ok) { setActiveProfile(r.data); refreshLocks(); } else setErr(profileError(r.error)); };
  const openEdit = (p: Profile | null) => { setErr(''); setDraft({ name: p?.name || '', isKid: p?.is_kid || false, maxAge: (p?.max_age as AgeRating) || 18, pin: '', clearPin: false, avatar: p?.avatar || null }); setView({ k: 'edit', profile: p }); };
  const doSave = async (parentPin?: string) => {
    if (view.k !== 'edit' && view.k !== 'parentPin') return;
    const prof = view.profile; const d = view.k === 'parentPin' && view.draft ? view.draft : draft;
    setBusy(true); setErr('');
    const r = await saveProfile({ id: prof?.id ?? null, name: d.name.trim(), isKid: d.isKid, maxAge: d.isKid ? (Math.min(d.maxAge, 12) as AgeRating) : d.maxAge, pin: d.pin || undefined, clearPin: d.clearPin, ...(d.avatar ? { avatar: d.avatar } : {}) }, parentPin);
    setBusy(false);
    if (r.ok) {
      // QA 2026-12 : si le profil modifié EST le profil actif, on répercute
      // immédiatement la nouvelle photo/réglages dans le state partagé —
      // sinon la navbar gardait l'ancien avatar jusqu'au rechargement.
      if (prof && prof.id === readActive()?.id) {
        setActiveProfile(r.data);
      }
      await reload(); setView({ k: 'pick' });
    }
    else if (r.error === 'pin_parent_invalide' && !parentPin) setView({ k: 'parentPin', then: 'save', profile: prof, draft: d });
    else setErr(profileError(r.error));
  };
  const doDelete = async (p: Profile, parentPin?: string) => { setBusy(true); setErr(''); const r = await deleteProfile(p.id, parentPin); setBusy(false); if (r.ok) { await reload(); setView({ k: 'pick' }); } else if (r.error === 'pin_parent_invalide' && !parentPin) setView({ k: 'parentPin', then: 'delete', profile: p }); else setErr(profileError(r.error)); };

  // BUG 1.1 (QA 2026-12) : le picker vit HORS de l'arbre .pf-overlay. Même
  // rendu dans un portail Radix, le laisser imbriqué sous un overlay plein
  // écran à z-index élevé reste fragile (contexte d'empilement si un
  // transform/filtre finit par être ajouté à l'overlay). Une seule instance,
  // en sibling de l'écran courant.
  const picker = (
    <PfpPicker
      open={pfpOpen}
      onOpenChange={setPfpOpen}
      currentId={draft.avatar?.id}
      onPick={(a) => { setDraft((d) => ({ ...d, avatar: a })); }}
    />
  );

  if (view.k === 'pin') return <div className="pf-overlay"><div className="pf-shell"><img src={avatarUrlOf(view.profile.avatar)} onError={avatarFallback} alt="" className="mx-auto mb-5 h-20 w-20 rounded-2xl object-cover" /><PinPad title={view.profile.name} subtitle="Entre le code à 4 chiffres de ce profil" error={err} busy={busy} onSubmit={submitPin} onCancel={() => { setErr(''); setView({ k: 'pick' }); }} /></div></div>;
  // BUG 1 (faille PIN) : modification d'un profil protégé — le code du profil
  // est demandé AVANT d'afficher le moindre réglage (nom, âge, code PIN).
  // Validation serveur via profile_unlock ; 3 échecs -> saisie bloquée 30 s.
  if (view.k === 'guardPin') return <div className="pf-overlay" data-testid="pin-guard"><div className="pf-shell"><img src={avatarUrlOf(view.profile.avatar)} onError={avatarFallback} alt="" className="mx-auto mb-5 h-20 w-20 rounded-2xl object-cover" /><PinPad title="Profil protégé" subtitle={`Entre le code de « ${view.profile.name} » pour le modifier`} error={lockLeft > 0 ? `Trop d'essais. Nouvelle tentative dans ${lockLeft} s.` : err} busy={busy || lockLeft > 0} onSubmit={submitGuardPin} onCancel={() => { setErr(''); guardFails.current = 0; setLockLeft(0); setView({ k: 'pick' }); }} /></div></div>;
  if (view.k === 'parentPin') return <div className="pf-overlay"><div className="pf-shell"><PinPad title="Code parental" subtitle="Cette action demande le PIN parent" error={err} busy={busy} onSubmit={(pin) => view.then === 'save' ? doSave(pin) : view.profile && doDelete(view.profile, pin)} onCancel={() => { setErr(''); setView({ k: 'pick' }); }} /></div></div>;

  if (view.k === 'edit') {
    const editing = view.profile;
    return <>{picker}<div className="pf-overlay"><div className="pf-shell">
      <p className="pf-title">{editing ? 'Modifier le profil' : 'Nouveau profil'}</p>
      <p className="pf-sub">{hasParentPin ? "Le PIN parent sera demandé à l'enregistrement." : 'Astuce : définis un PIN parent dans Paramètres.'}</p>
      <button type="button" className="pf-avatar-edit" data-testid="profile-avatar-edit" onClick={() => setPfpOpen(true)} aria-label="Changer la photo">
        <img src={avatarUrlOf(draft.avatar)} onError={avatarFallback} alt="" />
        <span className="pf-avatar-edit-badge"><ImageIcon className="h-3.5 w-3.5" /></span>
      </button>
      {/* BUG 1.1 : ce bouton ne fait RIEN d'autre qu'ouvrir le pfp-picker.
          Aucun input file natif, aucun overlay invisible : après clic, le
          picker est visible (dialog z-[200]) et le formulaire reste cliquable
          une fois le picker fermé. */}
      <button type="button" className="pf-change-photo" data-testid="change-photo-btn" onClick={() => setPfpOpen(true)}>Changer la photo</button>
      <div className="pf-form">
        <div className="pf-field"><label className="pf-label" htmlFor="pf-name">Nom du profil</label><input id="pf-name" className="pf-input" value={draft.name} maxLength={20} placeholder="Papa, Maman, Enfants…" onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
        <div className="pf-row"><div className="pf-row-text"><p>Mode Enfant</p><span>Filtre le catalogue et limite l'âge à 12 ans maximum</span></div><button type="button" className={`pf-switch ${draft.isKid ? 'on' : ''}`} aria-pressed={draft.isKid} aria-label="Mode Enfant" onClick={() => setDraft({ ...draft, isKid: !draft.isKid, maxAge: !draft.isKid ? 12 : 18 })} /></div>
        <div className="pf-field"><label className="pf-label" htmlFor="pf-age">Âge maximum du contenu</label><select id="pf-age" className="pf-select" value={draft.maxAge} onChange={(e) => setDraft({ ...draft, maxAge: Number(e.target.value) as AgeRating })}>{AGES.filter((a) => draft.isKid ? a <= 12 : true).map((a) => <option key={a} value={a}>{a} ans et moins</option>)}</select></div>
        <div className="pf-field"><label className="pf-label" htmlFor="pf-pin">Code du profil (4 chiffres, facultatif)</label><input id="pf-pin" className="pf-input" inputMode="numeric" maxLength={4} value={draft.pin} placeholder={editing?.has_pin ? '•••• (inchangé)' : 'Aucun code'} onChange={(e) => setDraft({ ...draft, pin: e.target.value.replace(/\D/g, '').slice(0, 4), clearPin: false })} />{editing?.has_pin && <button type="button" className="mt-1 text-left text-[12px] text-white/50 underline underline-offset-2" onClick={() => setDraft({ ...draft, pin: '', clearPin: !draft.clearPin })} >{draft.clearPin ? "Code supprimé à l'enregistrement · annuler" : 'Supprimer le code de ce profil'}</button>}</div>
        <p className="pin-err">{err}</p>
      </div>
      <div className="pf-actions"><button type="button" className="pf-btn" onClick={() => setView({ k: 'pick' })} disabled={busy}><ArrowLeft className="h-4 w-4" />Retour</button>{editing && profiles.length > 1 && <button type="button" className="pf-btn danger" onClick={() => doDelete(editing)} disabled={busy}><Trash2 className="h-4 w-4" />Supprimer</button>}<button type="button" className="pf-btn primary" data-testid="profile-save-btn" onClick={() => doSave()} disabled={busy || draft.name.trim().length < 1}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Enregistrer</button></div>
    </div></div></>;
  }

  return <div className="pf-overlay">
    {/* Phase 5.2 (P2-1) — layer covers 16:9 (z-index 0, SOUS le contenu) +
        bandeau de métadonnées discret (titre, note/genre ou diffuseur) */}
    {/* P5.10 B-4 — le fond (backdrops + verre glacé + shade) est rendu DÈS le
        montage, même sans données réseau : la régression 5.9 venait du
        {covers.length > 0 && …} qui démontait TOUT le layer quand le fetch
        hero échouait. Les images arrivent du cache localStorage, du réseau,
        ou du fallback statique embarqué. */}
    <div className="pf-bg" aria-hidden="true">
      {bgShown.map((i) => (
        covers[i] ? (
          <img key={`${i}-${covers[i]?.backdrop}`} src={covers[i]?.backdrop} alt="" className={i === bgIndex ? 'on' : ''} loading="lazy" onError={(e) => { (e.currentTarget as HTMLImageElement).classList.add('bad'); setBgFailed((f) => (f.includes(i) ? f : [...f, i])); }} />
        ) : null
      ))}
        {/* P1-18 (Phase 5.5) : le verre glacé vit sur le BACKGROUND — entre le
            backdrop et l'assombrissement, jamais sur le texte ni les profils. */}
        <div className="pf-bg-glass" aria-hidden="true" />
        <div className="pf-bg-shade" />
        {covers[bgIndex] && !bgFailed.includes(bgIndex) && (
          /* Phase 5.4 (P0-1) : TEXTE SIMPLE dans la DA (pas de carte, pas de
             glassmorphism sur le titre) — infos en chips dorées discrètes. */
          <div className="pf-bg-meta">
            {covers[bgIndex].live ? <span className="pf-bg-live">EN DIRECT</span> : null}
            <p className="pf-bg-title">{covers[bgIndex].title}</p>
            <div className="pf-bg-chips">
              {Number.isFinite(covers[bgIndex].rating as number) && (covers[bgIndex].rating as number) > 0 ? (
                <span className="pf-bg-chip pf-bg-chip-rate">★ {covers[bgIndex].rating}</span>
              ) : null}
              {covers[bgIndex].year ? <span className="pf-bg-chip">{covers[bgIndex].year}</span> : null}
              {/* P1-18 (Phase 5.5) : type + durée — infos plus riches demandées. */}
              <span className="pf-bg-chip">{covers[bgIndex].kind === 'live' ? 'Direct' : covers[bgIndex].kind === 'series' ? 'Série' : covers[bgIndex].kind === 'fallback' ? 'Catalogue' : 'Film'}</span>
              {covers[bgIndex].runtime ? <span className="pf-bg-chip">{covers[bgIndex].runtime} min</span> : null}
              {(covers[bgIndex].genres || []).slice(0, 2).map((g) => (
                <span key={g} className="pf-bg-chip">{g}</span>
              ))}
              {covers[bgIndex].station ? <span className="pf-bg-chip pf-bg-chip-st">{covers[bgIndex].station}</span> : null}
              {covers[bgIndex].sport ? <span className="pf-bg-chip pf-bg-chip-st">{covers[bgIndex].sport}</span> : null}
              {!covers[bgIndex].live && covers[bgIndex].meta && !(covers[bgIndex].genres || []).length ? (
                <span className="pf-bg-chip pf-bg-chip-st">{covers[bgIndex].meta}</span>
              ) : null}
            </div>
          </div>
        )}
    </div>
    <div className="pf-shell">
    <p className="pf-title">Qui regarde ?</p><p className="pf-sub">{user?.username} · {profiles.length}/5 profils</p>
    {loading ? <div className="mt-10 flex justify-center"><Loader2 className="h-6 w-6 animate-spin opacity-50" /></div> : <div className="pf-grid">
      {profiles.map((p) => <button key={p.id} type="button" className="pf-card" data-testid="profile-card" onClick={() => manage ? (p.has_pin ? guardEdit(p) : openEdit(p)) : pick(p)}><span className="pf-ava"><img src={avatarUrlOf(p.avatar)} onError={avatarFallback} alt="" />{manage && <span className="absolute inset-0 grid place-items-center bg-black/55"><Pencil className="h-6 w-6" /></span>}{!manage && p.is_kid && <span className="pf-badge kid"><Baby className="h-3 w-3" />{p.max_age}+</span>}{!manage && !p.is_kid && p.has_pin && <span className="pf-badge pin"><Lock className="h-3 w-3" /></span>}</span><span className="pf-name">{p.name}</span></button>)}
      {profiles.length < 5 && <button type="button" className="pf-card pf-add" onClick={() => openEdit(null)}><span className="pf-ava"><Plus className="h-8 w-8" /></span><span className="pf-name">Ajouter</span></button>}
    </div>}
    <p className="pin-err">{err}</p><div className="pf-actions"><button type="button" className="pf-btn" data-testid="manage-profiles-btn" onClick={() => setManage((v) => !v)}><Pencil className="h-4 w-4" />{manage ? 'Terminé' : 'Gérer les profils'}</button></div>
  </div></div>;
}
