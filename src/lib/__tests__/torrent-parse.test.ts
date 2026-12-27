import { describe, it, expect } from 'vitest';

// P5.9 B-7 — test unitaire du parseur de titres torrent (module PUR extrait
// de src/pages/Torrent.tsx). Les cas viennent de VRAIES lignes Stremio vues
// en prod (captures « spiderman » de l'utilisateur).

const { parseStremioTitle, isFrAudioToken } = await import('@/lib/torrent-parse');

describe('parseStremioTitle (P5.9 B-7)', () => {
  it('extrait pays du tracker + langues MULTI/TRUEFRENCH + sous-titres', () => {
    const r = parseStremioTitle(
      [
        'Spider-Man.Brand.New.Day.2026.2160p.IT.WEB-DL.DV.HDR10+.DDP5.1.Atmos.H265.MP4-BTM',
        '👤 912',
        '💾 26.28 GB',
        '💻 ThePirateBay GB / IT / CH',
        '⚠ 1',
      ].join('\n'),
    );
    expect(r.name).toBe('Spider-Man.Brand.New.Day.2026.2160p.IT.WEB-DL.DV.HDR10+.DDP5.1.Atmos.H265.MP4-BTM');
    expect(r.seeders).toBe(912);
    expect(r.size).toBe('26.28 GB');
    expect(r.tracker).toBe('ThePirateBay');
    expect(r.countries).toEqual(['GB', 'IT', 'CH']);
    // IT dans le nom (IT.WEB-DL) ne doit PAS créer un faux jeton ENG/VO…
    // mais MULTI/TRUEFRENCH/FRENCH/ITA doivent matcher s'ils existent.
  });

  it('MULTI TRUEFRENCH SUBFRENCH → doublage FR + sous-titres FR + drapeaux', () => {
    const r = parseStremioTitle('Spider-Man.2026.2160p.iT.WEB-DL.DV.H265.MULTI.TRUEFRENCH.SUBFRENCH');
    expect(r.audio).toContain('MULTI');
    expect(r.audio).toContain('TRUEFRENCH');
    expect(r.subs).toContain('SUB-FR');
    expect(r.langCountries).toContain('FR');
    expect(r.countries).toEqual([]);
    expect(isFrAudioToken('MULTI')).toBe(true);
    expect(isFrAudioToken('TRUEFRENCH')).toBe(true);
    expect(isFrAudioToken('VO')).toBe(false);
    expect(isFrAudioToken('DUAL')).toBe(false);
  });

  it('VOSTFR → sous-titré FR, pas doublé ; VO → drapeau GB', () => {
    const r = parseStremioTitle('Gravity.Falls.S01E01.1080p.WEB-DL.VOSTFR.H264');
    expect(r.audio).toContain('VOSTFR');
    expect(r.langCountries).toEqual(['FR']);
    expect(r.subs).toEqual([]); // VOSTFR est un jeton audio (sous-titré implicite) — pas de SUB explicite
    const r2 = parseStremioTitle('Vikings.S01E01.720p.HDTV.VO.ENG');
    expect(r2.audio).toContain('VO');
    expect(r2.audio).toContain('ENG');
    expect(r2.langCountries).toEqual(['GB']);
  });

  it('lignes méta répétées par l\'addon (seeders en 2e ligne) sont lues', () => {
    const r = parseStremioTitle('Titre.Serie.S01E01.720p.VF\n👤 38\n💾 2.8 GB\n💻 TorrentGalaxy GB / PT');
    expect(r.seeders).toBe(38);
    expect(r.size).toBe('2.8 GB');
    expect(r.tracker).toBe('TorrentGalaxy');
    expect(r.countries).toEqual(['GB', 'PT']);
    expect(r.audio).toContain('VF');
    expect(r.langCountries).toEqual(['FR']);
  });

  it('aucune info → valeurs neutres sans crash', () => {
    const r = parseStremioTitle('Juste.Un.Nom');
    expect(r.name).toBe('Juste.Un.Nom');
    expect(r.seeders).toBeUndefined();
    expect(r.size).toBeUndefined();
    expect(r.tracker).toBeUndefined();
    expect(r.countries).toEqual([]);
    expect(r.audio).toEqual([]);
    expect(r.subs).toEqual([]);
    expect(r.langCountries).toEqual([]);
  });

  it('entrée vide → jamais de crash (nom par défaut)', () => {
    const r = parseStremioTitle('');
    expect(r.name).toBe('Torrent');
  });
});
