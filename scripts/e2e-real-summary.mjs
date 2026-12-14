#!/usr/bin/env node
/**
 * Synthèse du run E2E RÉELS (report JSON Playwright) -> GitHub Step Summary.
 * Affiche chaque test avec son statut et, pour les skips, la JUSTIFICATION
 * explicite exigée par la règle « jamais de mock, skip justifié ».
 */
import fs from 'node:fs';

const file = process.argv[2] || 'report-real.json';
let report;
try {
  report = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (e) {
  const line = `## E2E réels (prod)\n\nRapport absent (${file}) : ${String(e)}\n`;
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY || '/dev/stderr', line);
  process.exit(0);
}

const rows = [];
function walk(suite, prefix = '') {
  const title = prefix ? `${prefix} › ${suite.title}` : String(suite.title || '');
  // Structure JSON Playwright : suites[].specs[].tests[]
  for (const spec of suite.specs || []) {
    for (const t of spec.tests || []) {
      const projectName = (t.projectName || '').trim();
      const name = projectName ? `${projectName} — ${t.title || spec.title}` : String(t.title || spec.title || '');
      const result = (t.results || []).at(-1) || {};
      const status = result.status || 'unknown';
      // Justification du skip : annotations skip / note, ou message de l'erreur.
      const skipAnn = (result.annotations || []).filter((a) => a.type === 'skip' || a.type === 'note').map((a) => a.description).filter(Boolean);
      const errText = ((result.errors || []).map((e) => e.message || '').join(' ') || '').slice(0, 300);
      rows.push({ suite: title, name, status, justification: skipAnn.join(' — ') || (status === 'skipped' ? errText || 'sans justification' : '') });
    }
  }
  for (const child of suite.suites || []) walk(child, title);
}
walk(report);

const icon = { passed: 'OK', failed: 'FAIL', skipped: 'SKIP', timedout: 'FAIL', interrupted: 'WARN' };
let out = '## E2E réels contre la prod (aucun mock)\n\n';
out += '| Statut | Test | Justification (skips) |\n| --- | --- | --- |\n';
for (const r of rows) {
  out += `| ${icon[r.status] || '•'} ${r.status} | ${r.suite ? `${r.suite} › ` : ''}${r.name} | ${(r.justification || '').replace(/\|/g, '\\|').replace(/\n/g, ' ')} |\n`;
}
const counts = rows.reduce((acc, r) => ((acc[r.status] = (acc[r.status] || 0) + 1), acc), {});
out += `\n**Total** : ${rows.length} test(s) — ${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', ')}\n`;
out += '\nRappel : un skip est une impossibilité EXPLICITE d\'exécuter contre la vraie prod (prod injoignable, amont indisponible, titre absent du catalogue du jour). Aucun mock n\'est jamais substitué.\n';

fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY || '/dev/stderr', out);
console.log(out);
