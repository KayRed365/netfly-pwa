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

describe('ageFromCertifications (marché primaire, QA Phase 3.2)', () => {
  it('le marché primaire US décide, la preuve adulte globale relève l’âge', () => {
    // US:R (17) est le marché primaire ET une preuve adulte >= 16.
    expect(ageFromCertifications(['FR:U', 'US:R', 'DE:16'])).toBe(17);
  });
  it('hors US/FR/GB/CA : le premier marché référencé de l’ordre décide', () => {
    // AR:13 et AT:12 sont hors ordre (pas des marchés de référence) :
    // AU:M est le premier marché connu de MARKET_ORDER → 12 (Phase 3.2 :
    // un code exotique ne hisse plus une série jeune au-dessus de sa classe).
    expect(ageFromCertifications(['AR:13', 'AU:M', 'AT:12'])).toBe(12);
  });
  it('aucun marché de référence : repli sur le max des classifications connues', () => {
    expect(ageFromCertifications(['AR:13'])).toBe(13);
  });
  it("preuve adulte UNIVOQUE d'importe quel pays : elle bloque (max strict)", () => {
    // AU:G (marché primaire) mais US:TV-MA est un code adulte univoque → 18.
    expect(ageFromCertifications(['AU:G', 'US:TV-MA'])).toBe(18);
    expect(ageFromCertifications(['AU:G', 'GB:R18'])).toBe(18);
  });
  it('BUG 3 : un chiffre étranger >= 16 ne relève plus le marché primaire', () => {
    // Le Grinch : US:PG (marché primaire = 13 depuis CHANTIER 5) ; MY:18PL est
    // une sur-classification étrangère — le marché primaire US->FR décide.
    expect(ageFromCertifications(['US:PG', 'MY:18PL', 'SG:M18'])).toBe(13);
    expect(ageFromCertifications(['AU:G', 'AR:18'])).toBe(0);
  });
  it('« R » hors US/GB : code étranger orphelin, ignoré', () => {
    // FR:U décide (0) ; le R de AT n’est pas une preuve adulte US/GB.
    expect(ageFromCertifications(['AT:R', 'FR:U'])).toBe(0);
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
    // NB : sans classification FR — une classification « Tous publics » FR
    // reste le marché primaire et rend le titre visible (voulu).
    expect(allowedForKid(['GB:PG'], 12)).toBe(false);
    expect(allowedForKid(['US:TV-PG'], 12)).toBe(false);
    expect(allowedForKid(['GB:PG'], 13)).toBe(true);
  });
  it('refuse tout titre non classé', () => {
    expect(allowedForKid(undefined, 12)).toBe(false);
  });
});
