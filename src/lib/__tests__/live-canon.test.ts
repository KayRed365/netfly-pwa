/**
 * Bloc 3 + 4.4 (mission 24/12) — tests des helpers de canonisation Live.
 * Vérifie la déduplication (clé canonique), le classement pays/catégorie et
 * les labels de sources — la base du « une seule carte par chaîne logique ».
 */
import { describe, expect, it } from 'vitest';
import {
  nlCanonName, nlCanonKey, nlQualityOf, nlServerLetter, nlCountryOf, nlCategoryOf,
} from '../../../lib/live-canon.mjs';

describe('nlCanonName — nom normalisé pour dédoublonner', () => {
  it('retire les suffixes qualité et serveur', () => {
    expect(nlCanonName('TF1 FHD')).toBe('tf1');
    expect(nlCanonName('FRANCE 2 HD')).toBe('france2');
    expect(nlCanonName('beIN SPORTS 1 FHD')).toBe('beinsports1');
  });

  it('retire le préfixe numérique ParaTV', () => {
    expect(nlCanonName('13. BFM TV')).toBe('bfmtv');
    expect(nlCanonName('1. TF1')).toBe('tf1');
  });

  it('regroupe les variantes Northlive (serveur b/c/s, backup, pays)', () => {
    expect(nlCanonName('L EQUIPE HD B')).toBe('lequipe');
    expect(nlCanonName('arte-fr-hd')).toBe('arte');
    expect(nlCanonName('CANAL+ SPORT BACKUP')).toBe('canal+sport'); // le + de CANAL+ est préservé
  });

  it('ne vide jamais un nom à un seul token significatif', () => {
    expect(nlCanonName('TF1')).toBe('tf1');
    expect(nlCanonName('W9')).toBe('w9');
  });
});

describe('nlCanonKey — priorité EPG puis nom', () => {
  it('utilise l\'id EPG comme clé (mêmes programmes = même chaîne)', () => {
    expect(nlCanonKey({ epgId: 'TF1.fr', name: 'TF1 FHD' })).toBe('epg:TF1.fr');
  });

  it('retombe sur le nom normalisé sans EPG', () => {
    expect(nlCanonKey({ name: 'La Chaîne L\'Équipe' })).toBe('name:lachainelequipe');
    expect(nlCanonKey({ name: 'L\'ÉQUIPE HD' })).toBe('name:lequipe');
    // Différents : les deux variantes NE partagent PAS de clé par nom seules…
    expect(nlCanonKey({ name: 'La Chaîne L\'Équipe' })).not.toBe(nlCanonKey({ name: 'L\'ÉQUIPE HD' }));
  });
});

describe('nlQualityOf / nlServerLetter — labels des sources', () => {
  it('détecte la qualité depuis slug ou nom', () => {
    expect(nlQualityOf('france-2-fhd-b')).toBe('FHD');
    expect(nlQualityOf('TF1 UHD')).toBe('UHD');
    expect(nlQualityOf('m6-s')).toBe('');
  });

  it('extrait la lettre de serveur du slug (suffixe uniquement)', () => {
    expect(nlServerLetter('france-2-hd-b')).toBe('B');
    expect(nlServerLetter('6ter-fhd-s')).toBe('S');
    expect(nlServerLetter('tf1')).toBe('');
    // la lettre au MILIEU du slug ne compte pas (labels ParaTV propres)
    expect(nlServerLetter('44_44__la_cha_ne_l__quipe')).toBe('');
    expect(nlServerLetter('nl-tf1-fhd-b')).toBe('B');
  });
});

describe('nlCountryOf — classement pays (Bloc 4.4)', () => {
  it('code 2 lettres amont', () => {
    expect(nlCountryOf('', '', 'FR')).toBe('FR');
  });

  it('nom amont complet', () => {
    expect(nlCountryOf('', '', 'France')).toBe('FR');
    expect(nlCountryOf('', '', 'Belgium')).toBe('BE');
  });

  it('suffixe de slug sinon', () => {
    expect(nlCountryOf('', 'rmc-sport-1-be', '')).toBe('BE');
    expect(nlCountryOf('', 'canalplus-sn', '')).toBe('SN');
    expect(nlCountryOf('', 'espn-us', '')).toBe('US');
  });
});

describe('nlCategoryOf — catégories normalisées (Bloc 4.4)', () => {
  it('classe les généralistes', () => {
    expect(nlCategoryOf('TF1 FHD', 'IPTV')).toEqual(['Généralistes', 'generalistes']);
    expect(nlCategoryOf('M6 HD', '')).toEqual(['Généralistes', 'generalistes']);
  });

  it('classe le sport et les infos', () => {
    expect(nlCategoryOf('RMC SPORT 1', 'IPTV')[1]).toBe('sport');
    expect(nlCategoryOf('BFM TV', '')[1]).toBe('info');
  });

  it('fail-closed sur l\'adulte (mode Enfant)', () => {
    expect(nlCategoryOf('Penthouse HD', '')).toEqual(['Adulte', 'adult']);
    expect(nlCategoryOf('XXX Movies', '')[1]).toBe('adult');
  });

  it('jeunesse reconnue (chaînes Enfant)', () => {
    expect(nlCategoryOf('Cartoon Network', '')[1]).toBe('kids');
    expect(nlCategoryOf('Boomerang FHD', '')[1]).toBe('kids');
  });
});
