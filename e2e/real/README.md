# E2E RÉELS — la porte de validation QA (aucun mock)

Règle absolue (mission QA 2026-12) :

- **Interdiction totale** des mocks, vidéos de preuve et labels « Preuve QA ».
- Les tests tapent la **vraie prod Railway** avec le **vrai catalogue Netfly** et
  de **vrais comptes** (Supabase réel, comptes jetables `ci_real_*`).
- Les réponses réseau du Player sont au maximum capturées **en passthrough**
  (le trafic réel part et revient inchangé, seule une copie est lue).
- Si un test ne peut pas s'exécuter contre la vraie prod (prod injoignable,
  amont indisponible, titre absent du catalogue du jour), il est marqué
  **`skipped` avec une justification explicite** — jamais remplacé par un mock.

## Lancer

```bash
PWA_BASE_URL=https://netfly-pwa-temp-production.up.railway.app \
  npx playwright test --config playwright.prod.config.ts
```

## Suites

| Fichier | Scénario |
| --- | --- |
| `sources-vikings-real.spec.ts` | BUG 1 : Vikings S1E1 — TOUTES les sources visées, compteur `N sources (X directes, Y externes)`, badges vert/gris, ordre directs-first |
| `direct-stream-real.spec.ts` | « Lire » = flux direct extrait ; iframe hébergeur uniquement en dernier recours (et seulement si l'amont n'avait aucun direct) |
| `age-filter-real.spec.ts` | Profil 16 ans : Dexter bloqué en recherche réelle + garde parentale sur la fiche |
| `profiles-isolation-real.spec.ts` | Compte réel : photos isolées par profil, goûts stockés sous la clé du profil |

## CI

`.github/workflows/e2e-real.yml` exécute cette suite contre la prod sur chaque
push `main` (après déploiement Railway) + un passage nocturne + à la demande.
Le résumé du job liste les tests passés et les skips avec leur justification.

Les specs sous `e2e/*.spec.ts` (hors `real/`) sont des bancs de composants
LOCAUX pour le développement : ils ne constituent PAS la validation QA et ne
doivent jamais être invoqués comme preuve du bon comportement en prod.
