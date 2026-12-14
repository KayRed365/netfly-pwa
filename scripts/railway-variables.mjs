#!/usr/bin/env node
/* Récupère les variables du service netfly-pwa via l'API GraphQL Railway.
 * Usage: RAILWAY_TOKEN=... node scripts/railway-variables.mjs /tmp/rw.json [serviceName]
 * Les valeurs ne sont jamais imprimées : seuls les noms de variables le sont. */
const TOKEN = process.env.RAILWAY_TOKEN || '';
const OUT = process.argv[2] || '/tmp/rw.json';
const WANT = (process.argv[3] || 'netfly-pwa').toLowerCase();

import fs from 'node:fs';

async function gql(query, variables = {}) {
  const r = await fetch('https://backboard.railway.app/graphql/v2', {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.errors) {
    throw new Error(`GraphQL ${r.status} : ${JSON.stringify((j && j.errors) || r.statusText).slice(0, 300)}`);
  }
  return j.data;
}

async function main() {
  const d1 = await gql('{ projects { edges { node { id name services { edges { node { id name } } } } } } }');
  const projects = d1.projects.edges.map((e) => e.node);
  let hit = null;
  for (const p of projects) {
    for (const se of p.services.edges) {
      if (String(se.node.name).toLowerCase().includes(WANT.replace('-pwa', ''))) {
        hit = { project: p, service: se.node };
      }
    }
  }
  if (!hit) {
    console.error('service introuvable pour:', WANT, '| projets:', projects.map((p) => `${p.name}[${p.services.edges.map((s) => s.node.name).join(',')}]`).join(' | '));
    process.exit(1);
  }
  const d2 = await gql(
    'query($project:String!){ project(id:$project){ environments { edges { node { id name } } } services { edges { node { id name } } } } }',
    { project: hit.project.id },
  );
  const svc = d2.project.services.edges.map((e) => e.node).find((n) => n.id === hit.service.id);
  const env = d2.project.environments.edges.map((e) => e.node).find((e) => /production|prod/i.test(e.name)) || d2.project.environments.edges[0].node;
  const d3 = await gql(
    'query($environmentId:String!,$projectId:String!,$serviceId:String!){ variables(environmentId:$environmentId,projectId:$projectId,serviceId:$serviceId) }',
    { environmentId: env.id, projectId: hit.project.id, serviceId: hit.service.id },
  );
  const vars = d3.variables || {};
  fs.writeFileSync(OUT, JSON.stringify(vars, null, 1));
  console.log(`service « ${svc.name} » : ${Object.keys(vars).length} variables écrites dans ${OUT} (valeurs masquées)`);
  console.log('noms:', Object.keys(vars).filter((k) => /API|KEY|ONYX|SUPABASE|BASE|PFP/i.test(k)).join(', '));
}
main().catch((e) => {
  console.error('erreur:', String(e).slice(0, 300));
  process.exit(1);
});
