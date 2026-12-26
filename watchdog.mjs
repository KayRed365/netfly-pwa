// watchdog.mjs — Phase 5.2 — CHIEN DE GARDE HORS-THREAD, SANS CRASH-LOOP.
//
// HISTORIQUE : le watchdog Phase 4 tournait DANS le thread principal (un gel
// muet restait invisible) → Phase 5.1 l'a sorti en worker_threads. CONSTAT
// PROD du 25/12 (incident post-5.1) : le process est mort 7 fois en ~2 h
// (« Terminated » répétés, Railway finit par marquer CRASHED → page
// « service non disponible »). Le worker détectait bien les gels, mais :
//   1. le console.error du worker était tué AVANT flush (SIGTERM immédiat) —
//      la ligne « gel n°X détecté » n'atteignait jamais les logs Railway ;
//   2. kill SANS LIMITE : un gel récurrent toutes les 2-8 min devenait une
//      boucle de morts infinie jusqu'à l'abandon de Railway ;
//   3. aucune période de grâce au boot : le préchauffage (EPG + catalogue +
//      sondes) pouvait déclencher un kill dès la première minute.
//
// Phase 5.2 corrige les trois points :
//   · grâce au boot : aucun kill avant WD_GRACE_MS (60 s) — log au démarrage ;
//   · log SYNCHRONE (fs.writeSync(2, …)) avant tout kill : la ligne atteint
//     toujours les logs Railway, avec le DERNIER job exécuté (diagnostic) ;
//   · cap de kills par conteneur (WD_MAX_KILLS, 3) : au-delà, le watchdog se
//     DÉSARME (mode dégradé surveillé, /status l'expose) au lieu de tuer en
//     boucle — l'app reste servi plutôt que « service non disponible ».
//
// Protocole inchangé : le worker envoie {type:'tick'} toutes les 5 s, le
// thread principal répond {type:'pong'} via SA boucle d'événements — si elle
// est gelée, le pong n'est jamais émis.
import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORKER_SRC = `
const { parentPort } = require('node:worker_threads');
const fs = require('node:fs');
let lastBeat = Date.now();
let lastJob = '';
let killing = false;
let killed = Number(process.env.WD_KILLS || 0);
const MAX_KILLS = Number(process.env.WD_MAX_KILLS || 3);
const GRACE_MS = Number(process.env.WD_GRACE_MS || 60000);
const BOOT = Date.now();
function syncErr(line) {
  // console.error est bufferisé/async : SIGTERM arrive avant le flush
  // (constaté en prod 25/12 — zéro ligne « gel détecté » dans Railway).
  // fs.writeSync(2, …) est immédiat et survive au kill.
  try { fs.writeSync(2, line); } catch { /* stderr fermé */ }
}
function forceKill(idle) {
  if (killing) return;
  if (Date.now() - BOOT < GRACE_MS) return; // grâce au boot : on ne tire pas
  if (killed >= MAX_KILLS) {
    if (!killing) {
      killing = true;
      syncErr('[watchdog] gel n°' + (killed + 1) + ' (' + idle + ' ms muet, dernier job: ' + (lastJob || '(aucun)') + ') — CAP DE ' + MAX_KILLS + ' KILLS ATTEINT : kill désactivé, mode dégradé surveillé (l\\'app reste servi).\\n');
      try { require('node:fs').writeFileSync(STATE_FILE, JSON.stringify({
        freezes: killed + 1, kills: killed, kills_disabled: true,
        last_freeze_at: new Date().toISOString(), last_job: lastJob || null, idle_ms: idle,
      })); } catch { /* état non persisté */ }
      parentPort.postMessage({ type: 'degraded', freezes: killed + 1 });
    }
    return;
  }
  killing = true;
  syncErr('[watchdog] gel n°' + (killed + 1) + ' détecté — event loop muette ' + idle + ' ms — dernier job: ' + (lastJob || '(aucun)') + ' — exit forcé pour redémarrage Railway\\n');
  try { fs.writeFileSync(STATE_FILE, JSON.stringify({
    freezes: killed + 1, kills: killed + 1, kills_disabled: false,
    last_freeze_at: new Date().toISOString(), last_job: lastJob || null, idle_ms: idle,
  })); } catch { /* état non persisté : le kill prime */ }
  killed += 1;
  // process.exit() depuis un worker ne tue QUE le thread (constaté réel
  // Node 24) — seul un signal process-wide termine un thread principal gelé.
  process.kill(process.pid, 'SIGTERM');
  setTimeout(() => { process.kill(process.pid, 'SIGKILL'); }, 2000).unref();
}
parentPort.on('message', (m) => {
  if (!m || typeof m !== 'object') return;
  if (m.type === 'pong') { lastBeat = Date.now(); if (m.last) lastJob = String(m.last); killing = false; }
});
const INTERVAL = Number(process.env.WD_INTERVAL_MS || 5000);
const TIMEOUT = Number(process.env.WD_TIMEOUT_MS || 45000);
const STATE_FILE = process.env.WD_STATE_FILE || '';
setInterval(() => {
  const idle = Date.now() - lastBeat;
  if (idle > TIMEOUT) forceKill(idle);
  parentPort.postMessage({ type: 'tick', idle });
}, INTERVAL);
`;

export function startWatchdog(opts = {}) {
  const intervalMs = Number(opts.intervalMs ?? 5000);
  const timeoutMs = Number(opts.timeoutMs ?? 45_000);
  const bootGraceMs = Number(opts.bootGraceMs ?? 60_000);
  const maxKills = Number(opts.maxKills ?? 3);
  const stateFile = String(opts.stateFile || path.join(os.tmpdir(), 'netfly-watchdog-state.json'));
  let state = { freezes: 0, kills: 0, kills_disabled: false, last_freeze_at: null, last_job: null };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) }; } catch { /* pas encore d'état */ }

  const worker = new Worker(WORKER_SRC, {
    eval: true,
    env: {
      WD_INTERVAL_MS: String(intervalMs),
      WD_TIMEOUT_MS: String(timeoutMs),
      WD_GRACE_MS: String(bootGraceMs),
      WD_MAX_KILLS: String(maxKills),
      WD_STATE_FILE: stateFile,
      WD_KILLS: String(state.kills || 0),
      WD_FREEZES: String(state.freezes || 0),
    },
  });
  // unref : le watchdog ne doit jamais empêcher un arrêt volontaire du process.
  worker.unref();
  worker.on('message', (m) => {
    if (m && m.type === 'tick') {
      try { worker.postMessage({ type: 'pong', last: globalThis.__nfLastJob || null }); } catch { /* worker en fermeture */ }
    } else if (m && m.type === 'degraded') {
      console.warn(`[watchdog] cap de ${maxKills} kills atteint — watchdog désarmé (mode dégradé surveillé), l'app reste servie`);
      degraded = true;
    }
  });
  worker.on('error', (e) => console.warn('[watchdog] worker erreur :', String(e && e.message || e).slice(0, 140)));
  worker.on('exit', () => { /* exit volontaire sur gel — Railway redémarre */ });

  let degraded = Boolean(state.kills_disabled);
  console.log(`[watchdog] hors-thread armé — grâce au boot ${Math.round(bootGraceMs / 1000)} s · seuil ${Math.round(timeoutMs / 1000)} s · cap kills ${maxKills} · ${state.kills || 0} kill(s) cumulé(s)`);

  return {
    mode: 'worker_threads',
    interval_ms: intervalMs,
    timeout_ms: timeoutMs,
    boot_grace_ms: bootGraceMs,
    max_kills: maxKills,
    kills: Number(state.kills || 0),
    degraded,
    freezes: Number(state.freezes || 0),
    last_freeze_at: state.last_freeze_at || null,
    last_job: state.last_job || null,
    state_file: stateFile,
  };
}

/** Marque le dernier job en cours (affiché par le watchdog sur gel). */
export function noteJob(label) {
  globalThis.__nfLastJob = `${label} @ ${new Date().toISOString().slice(11, 19)}`;
}
