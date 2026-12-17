import { useEffect, useState } from 'react';
import { useProfile, setActiveProfile } from '@/hooks/use-profile';
import { DEFAULT_SETTINGS, saveSettings, settingsOf, type ProfileSettings } from '@/lib/profiles';
import { withLiveTaste } from '@/lib/taste';

/**
 * PHASE 2.1 (QA 2026-12-17) — UN SEUL état de réglages pour TOUTE l'app.
 *
 * Les pages /settings, /settings/sous-titres et /settings/lecture, ET les
 * réglages modifiés DANS le lecteur (persistSubPrefs) lisent et écrivent la
 * même source : profile_settings Supabase (settingsOf/saveSettings, via le
 * profil actif). Le lecteur consomme ces réglages au démarrage via
 * buildPlayerUrl (ssize/scolor/sbg/soffset/sposx/sposy/sfont/q/autoskip...).
 *
 * Auto-enregistrement debouncé (600 ms) à chaque modification ; les goûts du
 * profil sont fusionnés à la volée (never une copie périmée).
 */
export function useProfileSettings() {
  const { active } = useProfile();
  const [s, setS] = useState<Required<ProfileSettings>>(DEFAULT_SETTINGS);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => setS(settingsOf(active)), [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!active) return;
    const t = setTimeout(async () => {
      setSaving(true);
      try {
        const merged = withLiveTaste(s) as never as Record<string, unknown>;
        const r = await saveSettings(active.id, merged as never);
        if (r.ok) {
          setActiveProfile({ ...active, settings: { ...s, taste: merged.taste } });
          setSaved(true);
          setTimeout(() => setSaved(false), 1600);
        }
      } finally {
        setSaving(false);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [s]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof ProfileSettings>(k: K, v: Required<ProfileSettings>[K]) =>
    setS((prev) => ({ ...prev, [k]: v }));

  return { s, set, saved, saving, active };
}
