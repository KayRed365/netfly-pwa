import { describe, expect, it } from 'vitest';
import { ageOf, ageFromCertifications, allowedForKid } from '../age-rating';

describe('ageOf', () => {
  it('lit les classifications courantes', () => {
    expect(ageOf('US:PG-13')).toBe(13);
    expect(ageOf('US:R')).toBe(17);
    expect(ageOf('DE:12')).toBe(12);
    expect(ageOf('US:TV-Y')).toBe(0);
    expect(ageOf('GB:18')).toBe(18);
  });
  it('considère l’inconnu comme adulte', () => {
    expect(ageOf(undefined)).toBe(18);
    expect(ageOf('')).toBe(18);
  });
});

describe('ageFromCertifications (mode strict)', () => {
  it('retient le pays le plus sévère', () => {
    expect(ageFromCertifications(['FR:U', 'US:R', 'DE:16'])).toBe(17);
    expect(ageFromCertifications(['AR:13', 'AU:M', 'AT:12'])).toBe(13);
  });
  it('ignore les valeurs illisibles', () => {
    expect(ageFromCertifications(['XX:Approved', 'US:G'])).toBe(0);
  });
  it('bloque un titre sans classification', () => {
    expect(ageFromCertifications([])).toBe(18);
    expect(ageFromCertifications(undefined)).toBe(18);
  });
});

describe('allowedForKid', () => {
  it('montre un dessin animé tout public à un enfant de 7 ans', () => {
    expect(allowedForKid(['US:G', 'FR:U'], 7)).toBe(true);
  });
  it('refuse un film PG-13 à un profil 10 ans, même si un pays l’autorise', () => {
    expect(allowedForKid(['FR:U', 'US:PG-13'], 10)).toBe(false);
  });
  it('refuse un film PG à un profil Enfant de 12 ans (Pride and Prejudice)', () => {
    // CHANTIER 5 : PG = 13 (avant 10) : un profil de 12 ans ne voit que du
    // tout public ; PG et PG-13 arrivent à partir de 13 ans.
    expect(allowedForKid(['GB:PG', 'FR:U'], 12)).toBe(false);
    expect(allowedForKid(['US:TV-PG'], 12)).toBe(false);
    expect(allowedForKid(['GB:PG'], 13)).toBe(true);
  });
  it('refuse tout titre non classé', () => {
    expect(allowedForKid(undefined, 12)).toBe(false);
  });
});
