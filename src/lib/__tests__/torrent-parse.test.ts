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

  // P5.10 B-3 — le torrent RÉEL de la capture utilisateur 5.9 : le jeton
  // « iT » (italien, convention scène) ne produisait AUCUN drapeau/badge
  // langue — seul 🇬🇧 du tracker restait.
  it('B-3 : iT (italien, casse-sensitive) → badge IT + drapeau IT', () => {
    const r = parseStremioTitle(
      'Spider-Man.Brand.New.Day.2026.2160p.iT.WEB-DL.DV.HDR10+.DDP5.1.Atmos.H265.MP4-BTM',
    );
    expect(r.audio).toContain('IT');
    expect(r.langCountries).toContain('IT');
    // Le film « It » ou un mot anglais ne doit JAMAIS matcher (casse-sensitive)
    const notItalian = parseStremioTitle('It.2017.2160p.WEB-DL.H265');
    expect(notItalian.audio).not.toContain('IT');
    // IT MAJUSCULE (ex. « IT.WEB-DL » du test historique) reste volontairement
    // non reconnu : ambigu (nom de film en majuscules) — ITALIAN est reconnu.
    const italian = parseStremioTitle('Film.2026.2160p.ITALIAN.WEB-DL');
    expect(italian.audio).toContain('IT');
    expect(italian.langCountries).toContain('IT');
  });

  it('B-3 : MULTI TRUEFRENCH SUBFRENCH → IT + FR + drapeaux FR/GB + sous-titres FR', () => {
    const r = parseStremioTitle(
      'Spider-Man.Brand.New.Day.2026.2160p.iT.WEB-DL.DV.HDR10+.H265.MULTI.TRUEFRENCH.SUBFRENCH-BTM',
    );
    expect(r.audio).toContain('IT');
    expect(r.audio).toContain('MULTI');
    expect(r.audio).toContain('TRUEFRENCH');
    expect(r.subs).toContain('SUB-FR');
    // MULTI implique FR + EN → drapeaux FR et GB dérivés
    expect(r.langCountries).toContain('FR');
    expect(r.langCountries).toContain('GB');
    expect(r.langCountries).toContain('IT');
  });

  it('B-3 : GERMAN/SPANISH/PORTUGUESE/RUSSIAN reconnus', () => {
    expect(parseStremioTitle('Titre.2026.1080p.GERMAN.WEB-DL').audio).toContain('DE');
    expect(parseStremioTitle('Titre.2026.1080p.SPANISH.WEB-DL').audio).toContain('ES');
    expect(parseStremioTitle('Titre.2026.1080p.PORTUGUESE.WEB-DL').audio).toContain('PT');
    expect(parseStremioTitle('Titre.2026.1080p.RUSSIAN.WEB-DL').audio).toContain('RU');
    // Cas réels multi-langues d'un release « DUAL »
    const dual = parseStremioTitle('Titre.2026.1080p.DUAL.GERMAN.FRENCH.BluRay');
    expect(dual.audio).toContain('DE');
    expect(dual.audio).toContain('FRENCH');
    expect(dual.langCountries).toContain('DE');
    expect(dual.langCountries).toContain('FR');
  });
});
