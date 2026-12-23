#!/usr/bin/env node
// Phase 3 (Live TV) — build du guide EPG compact depuis XMLTVFr.
//
// Source : https://xmltvfr.fr/xmltv/xmltv.xml.gz (782 chaînes, 5 jours,
// ~202 000 programmes — le fichier utilisé pour northlive_epg.xml).
// Sortie : data/live/epg.json.gz — JSON compact indexé par id XMLTV :
//   { generated_at, source, channels: { "<id>": { n:[noms], i:logo, p:[[start,stop,titre,desc,cat|cat2,icône],…] } } }
//
// Le BFF (server.mjs) charge ce fichier et apparie les chaînes du catalogue
// live par NOM normalisé (aucune table supplémentaire, aucune clé inventée).
// Rejouable quotidiennement (workflow GitHub Actions live-epg-refresh).
//
// Usage : node scripts/live-epg-build.mjs [--url <xmltv.xml.gz>] [--xml <fichier local>] [--out data/live/epg.json.gz]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argOf = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const URL_DEFAULT = 'https://xmltvfr.fr/xmltv/xmltv.xml.gz';
const OUT = path.join(ROOT, argOf('--out') || 'data/live/epg.json.gz');
const DESC_MAX = 220;

async function fetchXml() {
  const local = argOf('--xml');
  if (local) {
    const buf = fs.readFileSync(local);
    return buf;
  }
  const url = argOf('--url') || URL_DEFAULT;
  console.log(`[epg] téléchargement ${url}`);
  const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

/** Parse le XMLTV en flux (le fichier fait ~130 Mo décompressé : jamais en mémoire d'un bloc). */
async function parseXmltv(buf) {
  const gunz = zlib.gunzipSync(buf); // 130 Mo — acceptable côté build (CI), pas côté serveur
  const text = gunz.toString('utf8');
  const channels = new Map(); // id -> { n:[names], i:icon, p:[] }
  const epEpoch = (s) => {
    // "20261223183000 +0100" -> epoch s
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}))?/.exec(s || '');
    if (!m) return 0;
    const [, y, mo, d, h, mi, se, tz] = m;
    let ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
    if (tz) {
      const sign = tz[0] === '-' ? -1 : 1;
      const off = (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3, 5))) * 60_000;
      ms -= sign * off;
    }
    return Math.round(ms / 1000);
  };
  const tagText = (line, tag) => {
    const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
    const m = re.exec(line);
    if (!m) return '';
    return m[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();
  };
  // Normalise chaque entrée <programme …> … </programme> qui peut s'étaler sur
  // plusieurs lignes : découpe par marqueurs.
  const progRe = /<programme\s+start="([^"]+)"\s+stop="([^"]+)"\s+channel="([^"]+)"[\s\S]*?<\/programme>/g;
  let m;
  let count = 0;
  while ((m = progRe.exec(text))) {
    const [block, startRaw, stopRaw, ch] = m;
    const title = tagText(block, 'title');
    if (!title) continue;
    const c = channels.get(ch) || { n: [], i: '', p: [] };
    const desc = tagText(block, 'desc').slice(0, DESC_MAX);
    const cats = [...block.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/gi)]
      .map((x) => x[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim()).filter(Boolean).slice(0, 2);
    const iconM = /<icon src="([^"]+)"/i.exec(block);
    const rec = [epEpoch(startRaw), epEpoch(stopRaw), title, desc, cats.join('|'), iconM ? iconM[1].slice(0, 300) : ''];
    c.p.push(rec);
    channels.set(ch, c);
    count++;
    if (count % 50_000 === 0) console.log(`[epg] ${count} programmes…`);
  }
  // display-names + icônes de chaînes
  const chRe = /<channel id="([^"]+)"[\s\S]*?<\/channel>/g;
  while ((m = chRe.exec(text))) {
    const [, id] = m;
    const c = channels.get(id);
    if (!c) continue;
    for (const dn of m[0].matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/gi)) {
      const v = dn[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
      if (v && !c.n.includes(v)) c.n.push(v);
    }
    const iconM = /<icon src="([^"]+)"/i.exec(m[0]);
    if (iconM && !c.i) c.i = iconM[1].slice(0, 300);
  }
  return { channels, count };
}

async function main() {
  const t0 = Date.now();
  const buf = await fetchXml();
  console.log(`[epg] ${buf.length} octets téléchargés`);
  const { channels, count } = await parseXmltv(buf);
  const out = {
    generated_at: new Date().toISOString(),
    source: 'XMLTVFr (https://github.com/racacax/XML-TV-Fr)',
    channels: Object.fromEntries(channels),
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const json = JSON.stringify(out);
  const gz = zlib.gzipSync(json, { level: 9 });
  fs.writeFileSync(OUT, gz);
  console.log(`[epg] ${channels.size} chaînes · ${count} programmes · sortie ${OUT} (${(gz.length / 1e6).toFixed(2)} Mo) en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((e) => { console.error('[epg] échec :', e.message); process.exit(1); });
