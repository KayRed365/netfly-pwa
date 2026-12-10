import { describe, it, expect } from 'vitest';
import { mergeSourceLists, type ExtractedSource } from '@/lib/extractors';
import { isDirectStream, normalizeNativeLinks } from '@/lib/native-sources-pure';

const hls = (url: string, extra: Partial<ExtractedSource> = {}): ExtractedSource => ({ url, hoster: 'H', type: 'hls', ...extra });
const embed = (url: string): ExtractedSource => ({ url, hoster: 'Fsprotect', type: 'embed' });

describe('fusion natif + Player', () => {
  it('ne renvoie jamais un iframe par défaut', () => {
    const out = mergeSourceLists([], [embed('https://fsprotect.io/e/abc'), hls('https://cdn/a.m3u8')]);
    expect(out.every((s) => s.type !== 'embed')).toBe(true);
    expect(out).toHaveLength(1);
  });

  it('garde les iframes seulement sur demande explicite', () => {
    const out = mergeSourceLists([], [embed('https://fsprotect.io/e/abc'), hls('https://cdn/a.m3u8')], true);
    expect(out.some((s) => s.type === 'embed')).toBe(true);
    expect(out[0].type).toBe('hls');
  });

  it('place les flux natifs avant ceux du Player', () => {
    const out = mergeSourceLists([hls('https://plugin/vikings.m3u8', { provider: 'Movix' })], [hls('https://player/vikings.m3u8')]);
    expect(out[0].provider).toBe('Movix');
    expect(out[0].direct).toBe(true);
  });

  it('déduplique un même flux présent des deux côtés', () => {
    const out = mergeSourceLists([hls('https://cdn/x/master.m3u8?t=1', { lang: 'vf' })], [hls('https://cdn/x/master.m3u8?t=2', { lang: 'vf' })]);
    expect(out).toHaveLength(1);
  });
});

describe('normalisation des liens du pont', () => {
  it('accepte .m3u8 et .mp4, rejette les lecteurs', () => {
    expect(isDirectStream('https://a/b/master.m3u8?x=1')).toBe(true);
    expect(isDirectStream('https://a/b/file.mp4')).toBe(true);
    expect(isDirectStream('https://vidzy.org/embed/abc')).toBe(false);
    expect(isDirectStream('https://fsprotect.io/e/abc', 'embed')).toBe(false);
  });

  it('normalise la réponse loadLinks du pont en flux directs uniquement', () => {
    const out = normalizeNativeLinks({
      links: [
        { host: 'Wiflix', url: 'https://strm1.uqload.vc/hls2/x/master.m3u8', type: 'hls', quality: 400 },
        { host: 'Cpasmal', url: 'https://cdn/Vikings.S01E01.VOSTFR.mp4', type: 'mp4', lang: 'vostfr' },
        { host: 'Vidzy', url: 'https://vidzy.org/embed/abc', type: 'embed' },
      ],
    });
    expect(out).toHaveLength(2);
    expect(out.map((s) => s.type)).toEqual(['hls', 'mp4']);
    expect(out[1].lang).toBe('vostfr');
  });
});
