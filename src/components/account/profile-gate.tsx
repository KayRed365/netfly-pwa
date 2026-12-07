import { useCallback, useEffect, useState } from 'react';
import { Plus, Lock, Baby, Pencil, Trash2, ArrowLeft, Loader2 } from 'lucide-react';
import { useAccount } from '@/hooks/use-account';
import { useProfile, setActiveProfile, refreshLocks } from '@/hooks/use-profile';
import {
  listProfiles,
  saveProfile,
  deleteProfile,
  unlockProfile,
  profileError,
  type Profile,
  type AgeRating,
} from '@/lib/profiles';
import { avatarUrlOf, dicebearUrl } from '@/lib/pfp-catalog';
import PinPad from './pin-pad';
import '@/styles/profiles.css';

const AGES: AgeRating[] = [7, 10, 12, 13, 16, 18];

type View =
  | { k: 'pick' }
  | { k: 'pin'; profile: Profile }
  | { k: 'edit'; profile: Profile | null }
  | { k: 'parentPin'; then: 'save' | 'delete'; profile: Profile | null; draft?: Draft };

interface Draft {
  name: string;
  isKid: boolean;
  maxAge: AgeRating;
  pin: string;
  clearPin: boolean;
}

/**
 * Selecteur de profils : s'affiche quand un compte est connecte mais qu'aucun
 * profil n'est actif. Gere la creation, la modification, la suppression,
 * le PIN d'entree et le PIN parent.
 */
export default function ProfileGate() {
  const { user, isGuest, loading: accLoading } = useAccount();
  const { needsPick } = useProfile();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [hasParentPin, setHasParentPin] = useState(false);
  const [view, setView] = useState<View>({ k: 'pick' });
  const [manage, setManage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft>({ name: '', isKid: false, maxAge: 18, pin: '', clearPin: false });

  const reload = useCallback(async () => {
    const r = await listProfiles();
    if (r.ok) {
      setProfiles(r.data.profiles);
      setHasParentPin(r.data.hasParentPin);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (needsPick) {
      setLoading(true);
      reload();
    }
  }, [needsPick, reload]);

  if (accLoading || isGuest || !needsPick) return null;

  const pick = async (p: Profile) => {
    if (p.has_pin) {
      setErr('');
      setView({ k: 'pin', profile: p });
      return;
    }
    setActiveProfile(p);
    refreshLocks();
  };

  const submitPin = async (pin: string) => {
    if (view.k !== 'pin') return;
    setBusy(true);
    setErr('');
    const r = await unlockProfile(view.profile.id, pin);
    setBusy(false);
    if (r.ok) {
      setActiveProfile(r.data);
      refreshLocks();
    } else setErr(profileError(r.error));
  };

  const openEdit = (p: Profile | null) => {
    setErr('');
    setDraft({
      name: p?.name || '',
      isKid: p?.is_kid || false,
      maxAge: (p?.max_age as AgeRating) || 18,
      pin: '',
      clearPin: false,
    });
    setView({ k: 'edit', profile: p });
  };

  const doSave = async (parentPin?: string) => {
    if (view.k !== 'edit' && view.k !== 'parentPin') return;
    const prof = view.k === 'edit' ? view.profile : view.profile;
    const d = view.k === 'parentPin' && view.draft ? view.draft : draft;
    setBusy(true);
    setErr('');
    const r = await saveProfile(
      {
        id: prof?.id ?? null,
        name: d.name.trim(),
        isKid: d.isKid,
        maxAge: d.isKid ? (Math.min(d.maxAge, 12) as AgeRating) : d.maxAge,
        pin: d.pin || undefined,
        clearPin: d.clearPin,
        avatar: prof?.avatar ?? { kind: 'dicebear', url: dicebearUrl('bottts-neutral', d.name || 'netfly') },
      },
      parentPin,
    );
    setBusy(false);
    if (r.ok) {
      await reload();
      setView({ k: 'pick' });
    } else if (r.error === 'pin_parent_invalide' && !parentPin) {
      setView({ k: 'parentPin', then: 'save', profile: prof, draft: d });
    } else setErr(profileError(r.error));
  };

  const doDelete = async (p: Profile, parentPin?: string) => {
    setBusy(true);
    setErr('');
    const r = await deleteProfile(p.id, parentPin);
    setBusy(false);
    if (r.ok) {
      await reload();
      setView({ k: 'pick' });
    } else if (r.error === 'pin_parent_invalide' && !parentPin) {
      setView({ k: 'parentPin', then: 'delete', profile: p });
    } else setErr(profileError(r.error));
  };

  /* ------------------------------ Rendu ------------------------------ */

  if (view.k === 'pin') {
    return (
      <div className="pf-overlay">
        <div className="pf-shell">
          <img
            src={avatarUrlOf(view.profile.avatar, view.profile.name)}
            alt=""
            className="mx-auto mb-5 h-20 w-20 rounded-2xl object-cover"
            referrerPolicy="no-referrer"
          />
          <PinPad
            title={view.profile.name}
            subtitle="Entre le code à 4 chiffres de ce profil"
            error={err}
            busy={busy}
            onSubmit={submitPin}
            onCancel={() => {
              setErr('');
              setView({ k: 'pick' });
            }}
          />
        </div>
      </div>
    );
  }

  if (view.k === 'parentPin') {
    return (
      <div className="pf-overlay">
        <div className="pf-shell">
          <PinPad
            title="Code parental"
            subtitle="Cette action demande le PIN parent"
            error={err}
            busy={busy}
            onSubmit={(pin) => (view.then === 'save' ? doSave(pin) : view.profile && doDelete(view.profile, pin))}
            onCancel={() => {
              setErr('');
              setView({ k: 'pick' });
            }}
          />
        </div>
      </div>
    );
  }

  if (view.k === 'edit') {
    const editing = view.profile;
    return (
      <div className="pf-overlay">
        <div className="pf-shell">
          <p className="pf-title">{editing ? 'Modifier le profil' : 'Nouveau profil'}</p>
          <p className="pf-sub">{hasParentPin ? 'Le PIN parent sera demandé à l\'enregistrement.' : 'Astuce : définis un PIN parent dans Paramètres.'}</p>

          <div className="pf-form">
            <div className="pf-field">
              <label className="pf-label" htmlFor="pf-name">Nom du profil</label>
              <input
                id="pf-name"
                className="pf-input"
                value={draft.name}
                maxLength={20}
                placeholder="Papa, Maman, Enfants…"
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>

            <div className="pf-row">
              <div className="pf-row-text">
                <p>Mode Enfant</p>
                <span>Filtre le catalogue et limite l'âge à 12 ans maximum</span>
              </div>
              <button
                type="button"
                className={`pf-switch ${draft.isKid ? 'on' : ''}`}
                aria-pressed={draft.isKid}
                aria-label="Mode Enfant"
                onClick={() => setDraft({ ...draft, isKid: !draft.isKid, maxAge: !draft.isKid ? 12 : 18 })}
              />
            </div>

            <div className="pf-field">
              <label className="pf-label" htmlFor="pf-age">Âge maximum du contenu</label>
              <select
                id="pf-age"
                className="pf-select"
                value={draft.maxAge}
                onChange={(e) => setDraft({ ...draft, maxAge: Number(e.target.value) as AgeRating })}
              >
                {AGES.filter((a) => (draft.isKid ? a <= 12 : true)).map((a) => (
                  <option key={a} value={a}>
                    {a} ans et moins
                  </option>
                ))}
              </select>
            </div>

            <div className="pf-field">
              <label className="pf-label" htmlFor="pf-pin">Code du profil (4 chiffres, facultatif)</label>
              <input
                id="pf-pin"
                className="pf-input"
                inputMode="numeric"
                maxLength={4}
                value={draft.pin}
                placeholder={editing?.has_pin ? '•••• (inchangé)' : 'Aucun code'}
                onChange={(e) => setDraft({ ...draft, pin: e.target.value.replace(/\D/g, '').slice(0, 4), clearPin: false })}
              />
              {editing?.has_pin && (
                <button
                  type="button"
                  className="mt-1 text-left text-[12px] text-white/50 underline underline-offset-2"
                  onClick={() => setDraft({ ...draft, pin: '', clearPin: !draft.clearPin })}
                >
                  {draft.clearPin ? 'Code supprimé à l\'enregistrement · annuler' : 'Supprimer le code de ce profil'}
                </button>
              )}
            </div>

            <p className="pin-err">{err}</p>
          </div>

          <div className="pf-actions">
            <button type="button" className="pf-btn" onClick={() => setView({ k: 'pick' })} disabled={busy}>
              <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
              Retour
            </button>
            {editing && profiles.length > 1 && (
              <button type="button" className="pf-btn danger" onClick={() => doDelete(editing)} disabled={busy}>
                <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                Supprimer
              </button>
            )}
            <button type="button" className="pf-btn primary" onClick={() => doSave()} disabled={busy || draft.name.trim().length < 1}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Enregistrer
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pf-overlay">
      <div className="pf-shell">
        <p className="pf-title">Qui regarde ?</p>
        <p className="pf-sub">{user?.username} · {profiles.length}/5 profils</p>

        {loading ? (
          <div className="mt-10 flex justify-center">
            <Loader2 className="h-6 w-6 animate-spin opacity-50" />
          </div>
        ) : (
          <div className="pf-grid">
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                className="pf-card"
                onClick={() => (manage ? openEdit(p) : pick(p))}
              >
                <span className="pf-ava">
                  <img src={avatarUrlOf(p.avatar, p.name)} alt="" referrerPolicy="no-referrer" />
                  {manage && (
                    <span className="absolute inset-0 grid place-items-center bg-black/55">
                      <Pencil className="h-6 w-6" strokeWidth={1.75} />
                    </span>
                  )}
                  {!manage && p.is_kid && (
                    <span className="pf-badge kid">
                      <Baby className="h-3 w-3" strokeWidth={2} />
                      {p.max_age}+
                    </span>
                  )}
                  {!manage && !p.is_kid && p.has_pin && (
                    <span className="pf-badge pin">
                      <Lock className="h-3 w-3" strokeWidth={2} />
                    </span>
                  )}
                </span>
                <span className="pf-name">{p.name}</span>
              </button>
            ))}

            {profiles.length < 5 && (
              <button type="button" className="pf-card pf-add" onClick={() => openEdit(null)}>
                <span className="pf-ava">
                  <Plus className="h-8 w-8" strokeWidth={1.5} />
                </span>
                <span className="pf-name">Ajouter</span>
              </button>
            )}
          </div>
        )}

        <p className="pin-err">{err}</p>

        <div className="pf-actions">
          <button type="button" className="pf-btn" onClick={() => setManage((v) => !v)}>
            <Pencil className="h-4 w-4" strokeWidth={1.75} />
            {manage ? 'Terminé' : 'Gérer les profils'}
          </button>
        </div>
      </div>
    </div>
  );
}
