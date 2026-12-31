# E2E RÉELS — la porte de validation QA (aucun mock)

Règle absolue (mission QA 2026-12) :

- **Interdiction totale** des mocks, vidéos de preuve et labels « Preuve QA ».
- Les tests tapent la **vraie prod Cloudflare + Render** avec le **vrai catalogue Netfly** et
  de **vrais comptes** (Supabase réel, comptes jetables `ci_real_*`).
- Les réponses réseau du Player sont au maximum capturées **en passthrough**
  (le trafic réel part et revient inchangé, seule une copie est lue).
- Si un test ne peut pas s'exécuter contre la vraie prod (prod injoignable,
  amont indisponible, titre absent du catalogue du jour), il est marqué
  **`skipped` avec une justification explicite** — jamais remplacé par un mock.

## Lancer

```bash
PWA_BASE_URL=https://netfly.call0ff0007.workers.dev \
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
push de la branche QA Cloudflare (après déploiement Render/Workers) + un passage nocturne + à la demande.
Le résumé du job liste les tests passés et les skips avec leur justification.

Les specs sous `e2e/*.spec.ts` (hors `real/`) sont des bancs de composants
LOCAUX pour le développement : ils ne constituent PAS la validation QA et ne
doivent jamais être invoqués comme preuve du bon comportement en prod.

## Suite actuelle (2026-12, QA finale)

| Spec | Ce qu'elle verrouille |
|---|---|
| `sources-vikings-real` | BUG 1 — menu Sources complet, compteur `N sources (X directes, Y externes)`, badges, ordre |
| `vikings-direct-jvm` | ≥ 6 sources directes sur Vikings S1E1 via les extracteurs JVM |
| `direct-stream-real` | « Lire » lance un flux direct extrait ; iframe = dernier recours |
| `age-filter-real` | Profil 16- : Dexter bloqué en recherche + fiche protégée |
| `profiles-isolation-real` | Isolation parent/Enfant (photo, goûts) |
| `subtitles-real` | **BUG 2** — Vikings S1E1 : cliquer un sous-titre l'active (rendu overlay si offset ≠ 0, natif showing sinon) |
| `subtitle-offset-real` | **PHASE 2** — décalage défaut +1,5 s, bouton +0,5 s -> 2,0, sub-prefs reçus par la PWA, persistance Supabase par profil |
| `pfp-picker-real` | **BUG 3** — « Changer la photo » ouvre le picker complet partout |
| `kids-hot-real` | **BUG 4** — profil 12 ans : « Les plus chauds » sans contenu 16+ |
| `kids-search-real` | **PHASE 3.3** — recherche 12/13/16/18 ans : Bluey, Gravity Falls, Avatar toujours trouvés ; Dexter invisible en 12/13, visible en 18 (barrière serveur + repli genres, client sans re-filtrage) |
| `gravity-falls-direct-real` | **PHASE 5.5** — Gravity Falls S1E1 : ≥4 sources en flux direct (audit résolveur en passthrough, skip motivé si hébergeurs tombés) |
| `black-clover-sources-real` | **PHASE 5.4/5.5** — Black Clover S1E1 : ≥4 directes + règle ANSEMBED (un seul panneau par média : pas d'« Ansembed · Lecteur externe » quand « Ansembed · Flux direct » existe) |
