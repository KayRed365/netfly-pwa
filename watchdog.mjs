// watchdog.mjs — Phase 5.1 (P0-3) — CHIEN DE GARDE HORS-THREAD.
//
// CONSTAT (audit Phase 5) : le watchdog Phase 4 (setInterval 5 s / 20 s) tournait
// DANS le thread principal. Une boucle d'événements définitivement bloquée ne
// tire plus jamais son propre timer : le gel du 25/12 03:30 est resté muet
// alors que le watchdog « tournait ». `watchdog_freezes: 0` ne prouvait rien.
//
// FIX : un worker_threads exécute son PROPRE event loop — son timer continue de
// tirer même quand le thread principal est gelé. Protocole :
//   · le worker envoie { type:'tick' } toutes les 5 s ;
//   · le thread principal répond { type:'pong', last:<dernier job> } — le pong
//     passe par la boucle d'événements principale : si elle est gelée, il
//     n'est jamais émis ;
//   · si le worker ne reçoit aucun pong pendant 20 s → écriture de l'état
//     (watchdog-state.json) puis SIGTERM/SIGKILL sur le PID du process :
//     `process.exit()` depuis un worker ne tue QUE le thread (constaté réel
//     Node 24) — seul un signal process-wide termine un thread principal
//     gelé. Railway redémarre automatiquement le déploiement (crash-only,
//     défense en profondeur).
//
// Observabilité : /health expose `watchdog` (mode, fenêtres, gel cumulés,
// dernier job) + `watchdog_freezes` conservé pour compat Phase 4. Le fichier
// d'état survit aux redémarrages process (même conteneur) ; il repart de zéro
// après un redéploiement (filesystem Railway éphémère) — assumé.
import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORKER_SRC = `
const { parentPort } = require('node:worker_threads');
let lastBeat = Date.now();
let lastJob = '';
let killing = false;
function forceKill(reason) {
  if (killing) return;
  killing = true;
  // process.exit() depuis un worker ne tue QUE le thread worker (constaté
  // réel Node 24 : le thread principal gelé survit). Le seul mécanisme qui
  // termine réellement le process est un signal kill du PID process-wide.
  process.kill(process.pid, 'SIGTERM');
  setTimeout(() => { process.kill(process.pid, 'SIGKILL'); }, 2000).unref();
}
parentPort.on('message', (m) => {
  if (!m || typeof m !== 'object') return;
  if (m.type === 'pong') { lastBeat = Date.now(); if (m.last) lastJob = String(m.last); }
});
const INTERVAL = Number(process.env.WD_INTERVAL_MS || 5000);
const TIMEOUT = Number(process.env.WD_TIMEOUT_MS || 20000);
const STATE_FILE = process.env.WD_STATE_FILE || '';
const N = Number(process.env.WD_FREEZES || 0) + 1;
setInterval(() => {
  const idle = Date.now() - lastBeat;
  if (idle > TIMEOUT) {
    console.error('[watchdog] gel n°' + N + ' détecté — event loop muette ' + idle + ' ms — dernier job: ' + (lastJob || '(aucun)') + ' — exit forcé pour redémarrage Railway');
    try {
      require('node:fs').writeFileSync(STATE_FILE, JSON.stringify({
        freezes: N,
        last_freeze_at: new Date().toISOString(),
        last_job: lastJob || null,
        idle_ms: idle,
      }));
    } catch { /* état non persisté : le kill prime */ }
    forceKill();
  }
  parentPort.postMessage({ type: 'tick', idle });
}, INTERVAL);
`;

export function startWatchdog(opts = {}) {
  const intervalMs = Number(opts.intervalMs ?? 5000);
  const timeoutMs = Number(opts.timeoutMs ?? 20000);
  const stateFile = String(opts.stateFile || path.join(os.tmpdir(), 'netfly-watchdog-state.json'));
  let state = { freezes: 0, last_freeze_at: null, last_job: null };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) }; } catch { /* pas encore d'état */ }

  const worker = new Worker(WORKER_SRC, {
    eval: true,
    env: {
      WD_INTERVAL_MS: String(intervalMs),
      WD_TIMEOUT_MS: String(timeoutMs),
      WD_STATE_FILE: stateFile,
      WD_FREEZES: String(state.freezes || 0),
    },
  });
  // unref : le watchdog ne doit jamais empêcher un arrêt volontaire du process.
  worker.unref();
  worker.on('message', (m) => {
    if (m && m.type === 'tick') {
      try { worker.postMessage({ type: 'pong', last: globalThis.__nfLastJob || null }); } catch { /* worker en fermeture */ }
    }
  });
  worker.on('error', (e) => console.warn('[watchdog] worker erreur :', String(e && e.message || e).slice(0, 140)));
  worker.on('exit', () => { /* exit(1) volontaire sur gel — Railway redémarre */ });

  return {
    mode: 'worker_threads',
    interval_ms: intervalMs,
    timeout_ms: timeoutMs,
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
