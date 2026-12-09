import { describe, expect, it } from 'vitest';
import { pickStrictCandidate, sourceFingerprint } from '@/lib/source-match';

describe('pickStrictCandidate', () => {
  it('préfère l’IMDb exact et rejette le mauvais film homonyme', () => {
    const items = [
      { title: 'Avengers: Doomsday', year: 2026, kind: 'movie', imdb_id: 'tt9999999' },
      { title: 'Avengers: Doomsday', year: 2026, kind: 'movie', imdb_id: 'tt21357150' },
    ];
    expect(pickStrictCandidate(items, { titles: ['Avengers Doomsday'], year: 2026, kind: 'movie', imdbId: 'tt21357150' })?.imdb_id).toBe('tt21357150');
  });

  it('ne mélange jamais film et série', () => {
    const items = [
      { title: 'Cowboy Bebop', year: 2021, kind: 'series' },
      { title: 'Cowboy Bebop', year: 2001, kind: 'movie' },
    ];
    expect(pickStrictCandidate(items, { titles: ['Cowboy Bebop'], year: 2021, kind: 'movie' })).toBeNull();
  });

  it('rejette une année explicitement incompatible sans fallback permissif', () => {
    const items = [{ title: 'Avengers Doomsday', year: 2019, kind: 'movie' }];
    expect(pickStrictCandidate(items, { titles: ['Avengers Doomsday'], year: 2026, kind: 'movie' })).toBeNull();
  });

  it('refuse de choisir arbitrairement entre deux homonymes non identifiés', () => {
    const items = [{ title: 'Vikings', kind: 'series' }, { title: 'Vikings', kind: 'series' }];
    expect(pickStrictCandidate(items, { titles: ['Vikings'], year: 2013, kind: 'series' })).toBeNull();
  });
});

describe('sourceFingerprint', () => {
  it('déduplique un même hash torrent dans la même langue', () => {
    const a = sourceFingerprint('magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&dn=one', 'VF');
    const b = sourceFingerprint('magnet:?dn=two&xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'vf');
    expect(a).toBe(b);
  });

  it('ignore les tokens temporaires mais conserve la langue', () => {
    expect(sourceFingerprint('https://cdn.test/video/master.m3u8?token=one', 'VF')).toBe(
      sourceFingerprint('https://cdn.test/video/master.m3u8?token=two', 'VF'),
    );
    expect(sourceFingerprint('https://cdn.test/video/master.m3u8?token=one', 'VF')).not.toBe(
      sourceFingerprint('https://cdn.test/video/master.m3u8?token=one', 'VO'),
    );
  });
});
