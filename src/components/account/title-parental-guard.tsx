import { useEffect, useMemo, useState } from 'react';
import { Baby, Lock, LockOpen, ShieldAlert, Loader2 } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { getTitle, type TitleDetails } from '@/lib/catalog';
import { allowedFor, ageFromCertifications, setTitleLock, profileError } from '@/lib/profiles';
import { ageFallbackFromGenres } from '@/lib/age-rating';
import { isAgeRestricted } from '@/lib/kids-filter';
import { useProfile, refreshLocks } from '@/hooks/use-profile';
import PinPad from './pin-pad';
import '@/styles/profiles.css';

/**
 * Applique le controle parental a une fiche canonique.
 * - QA 2026-12 : TOUT profil restreint (max_age < 18, « 16 ans » compris) : un
 *   titre hors age est masque, classement inconnu = 18.
 * - Titre verrouille : PIN parent exige avant d'afficher la fiche.
 * - Un parent peut verrouiller/deverrouiller la fiche courante.
 */
export default function TitleParentalGuard() {
  const { token = '' } = useParams();
  const { active, isLocked } = useProfile();
  const [title, setTitle] = useState<TitleDetails | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [pinMode, setPinMode] = useState<'unlock' | 'lock' | 'remove' | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    getTitle(token).then((t) => alive && setTitle(t)).catch(() => undefined);
    return () => { alive = false; };
  }, [token]);

  useEffect(() => {
    setUnlocked(false);
    setPinMode(null);
    setErr('');
  }, [token, active?.id]);

  // Le catalogue expose `certifications: ["AR:13","AU:M","AT:12"]`. On en deduit
  // l'age. Repli sur d'anciens champs eventuels pour ne rien casser.
  const rating = useMemo(() => {
    const x = title as unknown as Record<string, unknown> | null;
    const certs = x?.certifications;
    if (Array.isArray(certs) && certs.length) return ageFromCertifications(certs as string[]);
    const legacy = (x?.age_rating ?? x?.certification ?? x?.rated ?? x?.content_rating) as
      | string
      | number
      | undefined
      | null;
    if (legacy !== undefined && legacy !== null && legacy !== '') return legacy;
    // Phase 3.3 : fiche sans AUCUNE classification → repli sur les genres
    // (Animation/Famille → 0 ; Horreur/Thriller/Crime/Guerre → 18 ; sinon 16)
    // au lieu du fail-closed aveugle : un dessin animé sans classification
    // IMDb ne doit pas être masqué à un profil 12 ans.
    const genres = x?.genres as string[] | undefined;
    return Array.isArray(genres) && genres.length ? ageFallbackFromGenres(genres) : undefined;
  }, [title]);

  const ageBlocked = Boolean(active && title && !allowedFor(active, rating));
  const locked = isLocked(token) && !unlocked;

  const submit = async (pin: string) => {
    if (!pinMode || !title) return;
    setBusy(true);
    setErr('');
    const shouldLock = pinMode === 'lock';
    const r = await setTitleLock(token, title.title, shouldLock, pin);
    setBusy(false);
    if (!r.ok) {
      setErr(profileError(r.error));
      return;
    }
    await refreshLocks();
    if (pinMode === 'unlock') setUnlocked(true);
    setPinMode(null);
  };

  // Le bouton de verrouillage reste disponible sur une fiche autorisee
  // (hors profil restreint).
  const action = title && !isAgeRestricted() && !ageBlocked && !locked ? (
    <button
      type="button"
      className="fixed bottom-[calc(var(--safe-bottom)+82px)] right-4 z-[75] glass-button !rounded-full !px-4 !py-2 text-[12px]"
      onClick={() => setPinMode(isLocked(token) ? 'remove' : 'lock')}
      title={isLocked(token) ? 'Retirer le verrou parental' : 'Verrouiller ce titre'}
    >
      {isLocked(token) ? <LockOpen className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
      {isLocked(token) ? 'Déverrouiller' : 'Verrouiller'}
    </button>
  ) : null;

  if (pinMode) {
    return (
      <div className="pf-overlay">
        <div className="pf-shell">
          <PinPad
            title={pinMode === 'lock' ? 'Verrouiller ce titre' : 'Code parental'}
            subtitle={title?.title}
            error={err}
            busy={busy}
            onSubmit={submit}
            onCancel={() => { setPinMode(null); setErr(''); }}
          />
        </div>
      </div>
    );
  }

  if (ageBlocked || locked) {
    return (
      <div className="pf-overlay">
        <div className="pf-shell max-w-lg">
          <div className="mx-auto mb-5 grid h-20 w-20 place-items-center rounded-3xl border border-[#c9993f]/25 bg-[#c9993f]/10">
            {ageBlocked ? <Baby className="h-9 w-9 text-[#7fd1a0]" strokeWidth={1.5} /> : <ShieldAlert className="h-9 w-9 text-[#f6dda0]" strokeWidth={1.5} />}
          </div>
          <p className="pf-title">{ageBlocked ? 'Contenu masqué' : 'Titre verrouillé'}</p>
          <p className="pf-sub mt-2">
            {ageBlocked
              ? `Ce contenu dépasse la limite du profil ${active?.name || 'Enfant'} (${active?.max_age} ans).`
              : `${title?.title || 'Ce titre'} est protégé par le contrôle parental.`}
          </p>
          <div className="pf-actions">
            <button type="button" className="pf-btn" onClick={() => history.back()}>Retour</button>
            {locked && (
              <button type="button" className="pf-btn primary" onClick={() => setPinMode('unlock')}>
                <LockOpen className="h-4 w-4" strokeWidth={1.75} />
                Entrer le PIN parent
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!title) return <Loader2 className="pointer-events-none fixed bottom-24 right-5 z-[74] h-4 w-4 animate-spin opacity-30" />;
  return action;
}
