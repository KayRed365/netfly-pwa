/**
 * PHASE 3.2 (QA 2026-12) — MIXAGE AUDIO VO+VF : sélection des pistes externes.
 *
 * Le lecteur distant lit la piste choisie dans un <audio> séparé et la cale sur
 * la vidéo (contrat PWA <-> Player). Ce qui est PWA — la sélection et le
 * formatage des pistes proposées quand le lecteur demande `audio-need` — est
 * testé ici : externalAudioFor() doit ne proposer QUE des URL MP4 finales
 * (jamais une page embed), dédupliquer, privilégier la langue différente de la
 * source courante (usage principal : VF sur VO) et limiter à 6 pistes.
 */
import { describe, it, expect } from 'vitest';
import { externalAudioFor, langKey } from '@/lib/audio-sources';
import type { BridgeSource } from '@/lib/player-bridge';

const s = (url: string, lang?: string, label?: string): BridgeSource => ({ url, lang, label });

describe('langKey', () => {
  it('normalise les variantes de langue vers vf/vo/vostfr', () => {
    expect(langKey('VF')).toBe('vf');
    expect(langKey('vff')).toBe('vf');
    expect(langKey('VOSTFR')).toBe('vostfr');
    expect(langKey('VO')).toBe('vo');
    expect(langKey('EN')).toBe('vo');
    expect(langKey('')).toBe('');
  });
});

describe('externalAudioFor', () => {
  it('ne propose JAMAIS une page embed comme piste audio (seulement des MP4)', () => {
    const list = [
      s('https://video.example/vo.m3u8', 'vo', 'VO · Example'), // source courante
      s('https://uqload.co/embed-abc.html', 'vf', 'Uqload VF'), // embed : interdit
      s('https://cdn.example/vf.mp4', 'vf', 'VF MP4'), // MP4 : acceptable
    ];
    const tracks = externalAudioFor(list, 0);
    expect(tracks).toHaveLength(1);
    expect(tracks[0].url).toBe('https://cdn.example/vf.mp4');
    expect(tracks[0].label).toMatch(/^VF · /);
  });

  it('privilégie la langue différente de la source courante (VF sur VO)', () => {
    const list = [
      s('https://cdn.example/vo.mp4', 'vo'),
      s('https://cdn.example/vostfr.mp4', 'vostfr'),
      s('https://cdn.example/vo2.mp4', 'vo'),
    ];
    const tracks = externalAudioFor(list, 0);
    // La source courante (vo.mp4) est exclue : 2 pistes restantes, la langue
    // différente de la vidéo d'abord.
    expect(tracks.map((t) => t.lang)).toEqual(['vostfr', 'vo']);
  });

  it('déduplique par langue+URL et limite à 6 pistes', () => {
    const list: BridgeSource[] = [
      s('https://a.example/v.mp4', 'vo'),
      ...Array.from({ length: 10 }, (_, i) => s(`https://h${i}.example/vf.mp4`, 'vf')),
      s('https://h0.example/vf.mp4', 'vf'), // doublon exact
    ];
    const tracks = externalAudioFor(list, 0);
    expect(tracks.length).toBeLessThanOrEqual(6);
    const uniq = new Set(tracks.map((t) => `${t.lang}:${t.url}`));
    expect(uniq.size).toBe(tracks.length);
  });

  it('ignore la source courante et les sources sans URL', () => {
    const list: BridgeSource[] = [
      s('https://a.example/v.mp4', 'vo'),
      { url: '', lang: 'vf' } as unknown as BridgeSource,
      s('https://b.example/vf.mp4', 'vf'),
    ];
    const tracks = externalAudioFor(list, 0);
    expect(tracks.map((t) => t.url)).toEqual(['https://b.example/vf.mp4']);
  });
});
