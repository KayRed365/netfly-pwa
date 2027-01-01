import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {}, isSupabaseConfigured: false }));
vi.mock('@/lib/account', () => ({ sessionToken: () => null }));
import { DEFAULT_SETTINGS, settingsOf, type Profile } from '../profiles';

const profile = (settings?: Profile['settings']) =>
  ({ settings } as Profile);

describe('préférences média par défaut v2', () => {
  it('définit 1080p, VF et sous-titres anglais pour un nouveau profil', () => {
    expect(DEFAULT_SETTINGS.defaultQuality).toBe('1080');
    expect(DEFAULT_SETTINGS.audioLang).toBe('vf');
    expect(DEFAULT_SETTINGS.subLang).toBe('en');
  });

  it('applique les nouveaux défauts à un profil sans réglages enregistrés', () => {
    const settings = settingsOf(profile());
    expect(settings.defaultQuality).toBe('1080');
    expect(settings.audioLang).toBe('vf');
    expect(settings.subLang).toBe('en');
    expect(settings.mediaPreferencesVersion).toBe(2);
  });

  it('migre les anciens défauts Auto et sous-titres désactivés une seule fois', () => {
    const settings = settingsOf(profile({
      defaultQuality: 'auto',
      audioLang: 'vf',
      subLang: 'off',
    }));
    expect(settings.defaultQuality).toBe('1080');
    expect(settings.subLang).toBe('en');
    expect(settings.mediaPreferencesVersion).toBe(2);
  });

  it('préserve les préférences personnalisées déjà enregistrées', () => {
    const settings = settingsOf(profile({
      defaultQuality: '720',
      audioLang: 'vostfr',
      subLang: 'fr',
    }));
    expect(settings.defaultQuality).toBe('720');
    expect(settings.audioLang).toBe('vostfr');
    expect(settings.subLang).toBe('fr');
  });

  it('ne réécrit pas un choix Auto / sans sous-titres effectué après migration', () => {
    const settings = settingsOf(profile({
      defaultQuality: 'auto',
      audioLang: 'vf',
      subLang: 'off',
      mediaPreferencesVersion: 2,
    }));
    expect(settings.defaultQuality).toBe('auto');
    expect(settings.subLang).toBe('off');
  });
});
