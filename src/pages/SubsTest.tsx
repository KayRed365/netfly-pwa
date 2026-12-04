import { useEffect, useMemo, useRef, useState } from 'react';
import { searchTitles } from '@/lib/catalog';
import { getSubtitleTracks, subtitleContentUrl, type SubtitleTrack } from '@/lib/subtitle-tracks';

/**
 * Écran de validation (route cachée /dev/subs-test).
 * 1. Recherche « Gravity Falls » dans le catalogue IMDb (jeton nf_).
 * 2. Appelle /api/v2/title/<jeton>/subtitles?season=1&episode=1.
 * 3. Charge la première piste FR via /api/v2/subtitles/content/<id> (WebVTT).
 * 4. Lit une vidéo de référence, attend loadedmetadata, vérifie que la cue
 *    active correspond bien à video.currentTime.
 * Tous les appels sont journalisés dans la console ET à l'écran.
 */
type Line = { t: string; ok?: boolean; msg: string };

const TEST_VIDEO = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';

export default function SubsTest() {
  const [log, setLog] = useState<Line[]>([]);
  const [tracks, setTracks] = useState<SubtitleTrack[]>([]);
  const [vtt, setVtt] = useState<string>('');
  const [cue, setCue] = useState<string>('');
  const video = useRef<HTMLVideoElement | null>(null);
  const add = (msg: string, ok?: boolean) => {
    const line = { t: new Date().toLocaleTimeString(), ok, msg };
    // eslint-disable-next-line no-console
    console.log(`[subs-test] ${ok === false ? '✗' : ok ? '✓' : '·'} ${msg}`);
    setLog((l) => [...l, line]);
  };

  useEffect(() => {
    let stop = false;
    (async () => {
      add('Recherche « Gravity Falls » dans le catalogue');
      const res = await searchTitles('Gravity Falls', 'series').catch(() => null);
      const item = res?.items?.[0];
      if (!item) { add('Catalogue : aucun résultat', false); return; }
      add(`Catalogue OK : ${item.title} (${item.id.slice(0, 10)}…)`, true);
      add(`GET /api/v2/title/${item.id.slice(0, 10)}…/subtitles?season=1&episode=1`);
      const list = await getSubtitleTracks(item.id, { season: 1, episode: 1, languages: ['fr', 'en'] });
      if (stop) return;
      setTracks(list);
      add(`${list.length} piste(s) reçue(s) : ${[...new Set(list.map((t) => t.provider))].join(', ') || 'aucun fournisseur'}`, list.length > 0);
      const fr = list.find((t) => /^fr/i.test(t.lang)) || list[0];
      if (!fr) return;
      add(`GET /api/v2/subtitles/content/${fr.id.slice(0, 12)}… (${fr.provider}, score ${fr.score})`);
      const r = await fetch(subtitleContentUrl(fr.id)).catch(() => null);
      const text = r && r.ok ? await r.text() : '';
      if (stop) return;
      const valid = text.startsWith('WEBVTT');
      add(valid ? `WebVTT valide (${text.split('-->').length - 1} cues)` : `Contenu invalide (HTTP ${r?.status ?? '—'})`, valid);
      if (valid) setVtt(URL.createObjectURL(new Blob([text], { type: 'text/vtt' })));
    })();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = video.current;
    if (!v || !vtt) return;
    let hls: { destroy(): void } | null = null;
    (async () => {
      if (v.canPlayType('application/vnd.apple.mpegurl')) v.src = TEST_VIDEO;
      else {
        const { default: Hls } = await import('hls.js');
        const h = new Hls();
        h.loadSource(TEST_VIDEO);
        h.attachMedia(v);
        hls = h;
      }
    })();
    const onMeta = () => {
      add(`loadedmetadata : durée ${Math.round(v.duration)} s`, true);
      const t = v.textTracks[0];
      if (t) { t.mode = 'hidden'; add('Première piste FR sélectionnée', true); }
      // Saut à la première cue pour vérifier la synchro sans attendre.
      setTimeout(() => {
        const first = t?.cues?.[0];
        if (first) { v.currentTime = first.startTime + 0.2; v.play().catch(() => {}); }
      }, 400);
    };
    const onCue = () => {
      const t = v.textTracks[0];
      const c = t?.activeCues?.[0] as VTTCue | undefined;
      if (!c) return;
      setCue(c.text);
      const inside = v.currentTime >= c.startTime - 0.05 && v.currentTime <= c.endTime + 0.05;
      add(`Cue ${c.startTime.toFixed(2)}–${c.endTime.toFixed(2)} s à currentTime ${v.currentTime.toFixed(2)} s : ${inside ? 'synchronisé' : 'DÉCALÉ'}`, inside);
    };
    v.addEventListener('loadedmetadata', onMeta, { once: true });
    const t0 = () => v.textTracks[0]?.addEventListener('cuechange', onCue);
    const timer = window.setTimeout(t0, 300);
    return () => { window.clearTimeout(timer); v.removeEventListener('loadedmetadata', onMeta); hls?.destroy(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vtt]);

  const summary = useMemo(() => {
    const bad = log.filter((l) => l.ok === false).length, good = log.filter((l) => l.ok).length;
    return bad ? `${bad} échec(s)` : good ? `${good} contrôle(s) OK` : 'en cours…';
  }, [log]);

  return (
    <div style={{ minHeight: '100vh', background: '#0b0b0b', color: '#fff', padding: 20, fontFamily: 'Inter, system-ui, sans-serif' }}>
      <h1 style={{ fontSize: 20, margin: '0 0 4px' }}>Test sous-titres · Gravity Falls S1E1</h1>
      <p style={{ color: '#d2ae6d', margin: '0 0 16px' }}>{summary}</p>
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0,1fr)', maxWidth: 980 }}>
        <div style={{ position: 'relative', background: '#000', borderRadius: 14, overflow: 'hidden', aspectRatio: '16/9' }}>
          <video ref={video} controls muted playsInline style={{ width: '100%', height: '100%' }}>
            {vtt && <track kind="subtitles" srcLang="fr" label="FR" src={vtt} default />}
          </video>
          {cue && <div style={{ position: 'absolute', bottom: 48, left: 0, right: 0, textAlign: 'center', fontSize: 18, textShadow: '0 2px 6px #000' }}>{cue}</div>}
        </div>
        <div style={{ background: '#151515', borderRadius: 14, padding: 14, fontSize: 13, lineHeight: 1.6 }}>
          {log.map((l, i) => (
            <div key={i} style={{ color: l.ok === false ? '#e57373' : l.ok ? '#8fd19e' : '#ccc' }}>
              <span style={{ color: '#777' }}>{l.t}</span> {l.msg}
            </div>
          ))}
        </div>
        {tracks.length > 0 && (
          <div style={{ background: '#151515', borderRadius: 14, padding: 14, fontSize: 12.5 }}>
            {tracks.map((t) => (
              <div key={t.id} style={{ display: 'flex', gap: 10, color: '#ddd' }}>
                <b style={{ width: 34 }}>{t.lang}</b><span style={{ width: 120, color: '#d2ae6d' }}>{t.provider}</span>
                <span style={{ width: 50 }}>{t.score}</span><span style={{ flex: 1, color: '#999' }}>{t.label}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
