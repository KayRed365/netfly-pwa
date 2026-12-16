import { describe, it, expect, vi } from 'vitest';

// extractors.ts -> player-bridge.ts -> profiles.ts crée le client Supabase au
// chargement, et ce client lit `localStorage` (absent sous Node). On isole le
// test de cette chaîne, comme kids-filter.test.ts.
vi.mock('@/lib/profiles', () => ({
  readActive: () => null,
  settingsOf: () => ({ autoSkipIntro: false, autoplayNext: false, defaultQuality: 'auto', dataSaver: false, audioLang: '', subLang: '', subSize: 100, subColor: '#ffffff', subBg: 0 }),
}));

const { mergeSourceLists } = await import('@/lib/extractors');
type ExtractedSource = import('@/lib/extractors').ExtractedSource;
const { isDirectStream, normalizeNativeLinks } = await import('@/lib/native-sources-pure');

const hls = (url: string, extra: Partial<ExtractedSource> = {}): ExtractedSource => ({ url, hoster: 'H', type: 'hls', ...extra });
const mp4 = (url: string): ExtractedSource => ({ url, hoster: 'H', type: 'mp4' });
const embed = (url: string): ExtractedSource => ({ url, hoster: 'Fsprotect', type: 'embed' });

describe('fusion natif + Player (BUG 1 : aucune source supprimée)', () => {
  it('BUG 1 : ne supprime JAMAIS une source — les lecteurs externes restent, en fin de liste', () => {
    const out = mergeSourceLists([], [embed('https://fsprotect.io/e/abc'), hls('https://cdn/a.m3u8')]);
    expect(out, 'toutes les sources brutes sont conservées').toHaveLength(2);
    expect(out[0].type).toBe('hls');
    expect(out[1].type).toBe('embed');
    expect(out[1].direct).toBe(false);
  });

  it('les lecteurs externes passent après tous les flux directs (ordre du menu)', () => {
    const out = mergeSourceLists([], [embed('https://fsprotect.io/e/abc'), hls('https://cdn/a.m3u8'), mp4('https://cdn/b.mp4')]);
    expect(out.map((s) => s.type)).toEqual(['hls', 'mp4', 'embed']);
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

  it('PHASE 8.2 : les conteneurs MKV/WebM/M4V sont des flux directs (codecs natifs)', () => {
    // Torrent streaming librqbit : http://127.0.0.1:<port>/torrents/<id>/stream/<File.mkv>
    expect(isDirectStream('http://127.0.0.1:41023/torrents/t1/stream/Film.1080p.H265.DTS.mkv')).toBe(true);
    expect(isDirectStream('https://cdn.example/film.av1.webm')).toBe(true);
    expect(isDirectStream('https://cdn.example/film.m4v?token=x')).toBe(true);
    expect(isDirectStream('https://cdn.example/film.mkv', 'mp4')).toBe(true);
    // Une page embed reste un lecteur externe, même si le chemin finit bizarrement.
    expect(isDirectStream('https://hoster.example/e/abc.html')).toBe(false);
  });

  it('conserve tout et marque les directs : .m3u8/.mp4 -> direct, lecteurs -> externes', () => {
    const out = normalizeNativeLinks({
      links: [
        { host: 'Wiflix', url: 'https://strm1.uqload.vc/hls2/x/master.m3u8', type: 'hls', quality: 400 },
        { host: 'Cpasmal', url: 'https://cdn/Vikings.S01E01.VOSTFR.mp4', type: 'mp4', lang: 'vostfr' },
        { host: 'Vidzy', url: 'https://vidzy.org/embed/abc', type: 'embed' },
      ],
    });
    // BUG 1 : aucune source supprimée — les lecteurs externes restent, badge gris.
    expect(out).toHaveLength(3);
    expect(out.map((s) => s.type)).toEqual(['hls', 'mp4', 'embed']);
    expect(out.map((s) => s.direct)).toEqual([true, true, false]);
    expect(out[1].lang).toBe('vostfr');
  });
});
