import { describe, it, expect, vi } from 'vitest';

// extractors.ts importe player-bridge.ts, qui lit les réglages du profil via
// @/lib/profiles (client Supabase) : on neutralise la chaîne sous Node.
vi.mock('@/lib/profiles', () => ({
  readActive: () => null,
  settingsOf: () => ({
    autoSkipIntro: false,
    autoplayNext: false,
    defaultQuality: 'auto',
    subSize: 100,
    subColor: '#ffffff',
    subBg: 45,
    subOffset: 1.5,
    subPosX: 50,
    subPosY: 0,
  }),
}));

import { mediaIdOf, dedupeProviderPanels, type ExtractedSource } from '../extractors';

const src = (url: string, type: ExtractedSource['type'], hoster: string, lang?: string): ExtractedSource => ({
  url,
  type,
  hoster,
  ...(lang ? { lang } : {}),
});

describe('mediaIdOf (Phase 5.3)', () => {
  it('extrait le jeton des quatre formes réelles', () => {
    expect(mediaIdOf('https://strm9.uqload.vc/hls2/02/05876/zqtsdc8nlh93_,l,n,h,.urlset/master.m3u8?t=x')).toBe('zqtsdc8nlh93');
    expect(mediaIdOf('https://uqload.vc/embed-zqtsdc8nlh93.html')).toBe('zqtsdc8nlh93');
    expect(mediaIdOf('https://teresapoliticallearn.com/e/sx12ojslvg2p')).toBe('sx12ojslvg2p');
    // forme mp4 des miroirs Voe (mesurée en réel sur Black Clover VOSTFR)
    expect(mediaIdOf('https://usercontent-media-cdn-w6d2npb73ss28haabmyd.latencywriter-uplink.com/engine/download/01/18486/sx12ojslvg2p_n.mp4?t=NSDoXoso')).toBe('sx12ojslvg2p');
  });

  it('renvoie null hors hébergeur à jeton', () => {
    expect(mediaIdOf('https://api.moviez.ac/serie/40075/1/1?lang=vf')).toBeNull();
    expect(mediaIdOf('')).toBeNull();
  });
});

describe('dedupeProviderPanels (Phase 5.3 — mission ANSEMBED)', () => {
  it('un direct gagne : l’iframe du MÊME média disparaît', () => {
    const list = [
      src('https://prx-1351-ant-20.vmptp.online/hls2/02/02985/wy4z55135kw5_,n,l,.urlset/master.m3u8', 'hls', 'Ansembed'),
      src('https://ansembed.net/embed-wy4z55135kw5.html', 'embed', 'Ansembed'),
    ];
    const out = dedupeProviderPanels(list);
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe('hls');
  });

  it('le mp4 direct gagne sur l’iframe même quand il arrive après', () => {
    const list = [
      src('https://teresapoliticallearn.com/e/sx12ojslvg2p', 'embed', 'Voe'),
      src('https://cdn.latencywriter-uplink.com/engine/download/01/18486/sx12ojslvg2p_n.mp4', 'mp4', 'Voe'),
    ];
    const out = dedupeProviderPanels(list);
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe('mp4');
  });

  it('une iframe sans direct reste affichée (jamais de source perdue)', () => {
    const list = [src('https://ansembed.net/embed-aaaabbbbcccc.html', 'embed', 'Ansembed')];
    expect(dedupeProviderPanels(list)).toHaveLength(1);
  });

  it('deux médias différents du même hébergeur coexistent', () => {
    const list = [
      src('https://ansembed.net/embed-wy4z55135kw5.html', 'embed', 'Ansembed'),
      src('https://ansembed.net/embed-l8py27r6fhfr.html', 'embed', 'Ansembed'),
    ];
    expect(dedupeProviderPanels(list)).toHaveLength(2);
  });

  it('les entrées sans jeton (Moviez, page-walker) ne sont jamais touchées', () => {
    const list = [src('https://api.moviez.ac/serie/40075/1/1?lang=vf', 'embed', 'Moviez')];
    expect(dedupeProviderPanels(list)).toHaveLength(1);
  });

  it('Black Clover S1E1 réel : 10 entrées amont -> 7 panneaux (4 directes), ANSEMBED sans doublon', () => {
    // Amont réel capturé en prod (Player API, groupe anime, 2026-12) :
    // 4 directs + 6 iframes, dont 3 médias Uqload — le 3e (20b47ids4q2k)
    // n'a PAS de flux extrait : son iframe reste (jamais de source perdue).
    const list: ExtractedSource[] = [
      src('https://prx-1351-ant-20.vmptp.online/hls2/02/02985/wy4z55135kw5_,n,l,.urlset/master.m3u8', 'hls', 'Ansembed'),
      src('https://strm9.uqload.vc/hls2/02/05876/zqtsdc8nlh93_,l,n,h,.urlset/master.m3u8?t=x', 'hls', 'Uqload'),
      src('https://prx-1356-ant-w.vmptp.online/hls2/02/02989/l8py27r6fhfr_,n,l,.urlset/master.m3u8', 'hls', 'Ansembed'),
      src('https://strm12.uqload.vc/hls2/02/05894/t75xsk096rgr_,l,n,h,.urlset/master.m3u8?t=x', 'hls', 'Uqload'),
      src('https://ansembed.net/embed-wy4z55135kw5.html', 'embed', 'Ansembed'),
      src('https://teresapoliticallearn.com/e/sx12ojslvg2p', 'embed', 'Voe'),
      src('https://uqload.vc/embed-zqtsdc8nlh93.html', 'embed', 'Uqload'),
      src('https://ansembed.net/embed-l8py27r6fhfr.html', 'embed', 'Ansembed'),
      src('https://megankiddifference.com/e/uus3xxfs4137', 'embed', 'Voe'),
      src('https://uqload.vc/embed-20b47ids4q2k.html', 'embed', 'Uqload'),
    ];
    const out = dedupeProviderPanels(list);
    expect(out).toHaveLength(7);
    const direct = out.filter((s) => s.type !== 'embed');
    expect(direct).toHaveLength(4);
    // ANSEMBED : ses 2 médias ont chacun un direct -> plus AUCUNE iframe Ansembed
    const ansembed = out.filter((s) => s.hoster === 'Ansembed');
    expect(ansembed).toHaveLength(2);
    expect(ansembed.every((s) => s.type !== 'embed')).toBe(true);
    // Uqload : 2 directs + 1 iframe d'un média SANS direct (légitime)
    const uqload = out.filter((s) => s.hoster === 'Uqload');
    expect(uqload).toHaveLength(3);
    expect(uqload.filter((s) => s.type === 'embed')).toHaveLength(1);
    // les 2 miroirs Voe sans direct restent des lecteurs externes
    const voe = out.filter((s) => s.hoster === 'Voe');
    expect(voe).toHaveLength(2);
    expect(voe.every((s) => s.type === 'embed')).toBe(true);
  });
});
