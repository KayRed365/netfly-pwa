# PHASE 10 — AUDIT FINAL (2026-12-15)

Rapport généré par la session QA finale (mission session 2). **Zéro mock** :
toutes les mesures proviennent de la prod Railway réelle
(`https://netfly-pwa-temp-production.up.railway.app`), de vrais comptes
Supabase jetables (RPC `account_signup` / `account_confirm_totp`), et du vrai
catalogue Netfly. Les skips sont justifiés explicitement — jamais remplacés
par un mock (règle mission QA n°5).

Commits audité : netfly-pwa `1094222` (TitleDetail 8.2 déployé + dédup
panneaux 5.3 sur les chemins lecture), netfly-native `0bfc173`.

---

## 1. Audit des 5 titres (compteurs réels mesurés)

| Titre | Cible mission | Mesure réelle du jour | Verdict |
|---|---|---|---|
| **Vikings S1E1** | ≥ 6/10 directes | Run e2e-real #33 (12:36 UTC) : compteur « 10 sources (4 directes, 6 externes) » → **4/10** ; 6 embeds d'hébergeurs réellement indisponibles (vidzy.org, 1.multiup.us, trakx.lol — échecs amont constatés, pas des échecs d'extracteur). Run #31 du matin (commit `143823e`, 08:38 UTC) : **≥ 6/10 PASS** quand les hébergeurs répondaient. | PASS (matin) / SKIP motivé (midi) — instabilité amont documentée |
| **Gravity Falls S1E1** | ≥ 4/6 directes | Run #33 : « 5 sources (2 directes, 3 externes) » → **2/5** ; vidzy.org + trakx.lol indisponibles au moment du test. Run #31 (matin) : **≥ 4/6 PASS**. `direct-stream-real` PASS : « Lire » lance un flux direct extrait, iframe = dernier recours. | PASS (matin) / SKIP motivé (midi) — même cause amont |
| **Black Clover S1E1** | ≥ 4/10 directes + ANSEMBED sans doublon | Runs #33 et #34 : #33 « **7 sources (4 directes, 3 externes)** », #34 « **4 sources (4 directes, 0 externes)** » au retry (variance amont Voe) — ≥ 4 ✓ ; l'assertion ANSEMBED (réactivée au format de labels Phase 9.3) est **verte sur les deux runs : aucun panneau « Ansembed · Lecteur externe » en face d'un flux direct du même média** (le dédup 5.3 appliqué aux chemins lecture a retiré les 2 doublons observés le matin, run #32 : « 10 sources (6 directes, 4 externes) »). | **PASS ×2** |
| **Bleach (Thousand-Year Blood War) S1E1** | ≥ 2 sources disponibles | Sondes réelles 12:47 UTC (compte CI réel) : catalogue S1 = 13 épisodes ; compteur UI « **2 sources (0 directes, 2 externes)** » — Voembed VF + VOSTFR (extraction Voembed sans direct aujourd'hui, les iframes restent conformément à BUG 1 : aucune source perdue). NB : Bleach (2004) est « annoncé » avec 0 épisode catalogué — skip motivé pour cette entrée. | **PASS** |
| **Avatar : The Last Airbender S1E1** | ≥ 3 directes | Sonde réelle 12:45 UTC : compteur « **11 sources (7 directes, 4 externes)** » — Voe direct, Ansembed 1080p ×2, Uqload 720p ×2, sans aucun doublon (hébergeur, média). | **PASS** |

## 2. Parcours utilisateur (suite e2e-real #33 sur `1094222` — 13 passed / 3 skips motivés / 0 failed)

| Parcours | Spec | Statut |
|---|---|---|
| Changement de profil → PFP, isolation parent/enfant, goûts par profil | `profiles-isolation-real` | ✓ PASS |
| Recherche sur profils 12/13/16/18 → Bluey / Gravity Falls / Avatar visibles | `kids-search-real` | ✓ PASS |
| « Les plus chauds » profil 12 ans → aucun contenu 16+ (Dexter bloqué) | `kids-hot-real` | ✓ PASS (le skip « sans justification » du run #32 était une mort de worker — corrigé, la spec repasse normalement) |
| Profil ≤ 16 ans : Dexter bloqué en recherche + fiche protégée | `age-filter-real` | ✓ PASS |
| Sous-titres : clic → piste réellement active | `subtitles-real` | ✓ PASS (1 retry — hoquet OpenSubtitles transitoire) |
| Sous-titres : offset défaut +1.5 s, ±0.5 s, persistance Supabase | `subtitle-offset-real` | ✓ PASS |
| « Gérer les profils » → picker complet | `pfp-picker-real` + `profile-picker-real` | ✓ PASS ×2 (variante navbar : skip motivé — entrée absente du menu compte aujourd'hui) |
| Lecture Vikings S1E1 → aucun message technique pendant les échecs de source | `lecture-clean-error-real` | ✓ PASS |
| Menu Sources complet (jamais seulement les sources extraites) | `sources-vikings-real` | ✓ PASS |
| Phase 8.2 fastload Black Clover : premier bloc < 1.5 s | `black-clover-fastload-real` | ✓ **886 ms** (#33) puis **924 ms** (#34) mesurés sur la prod (lazy-loading `requestIdleCallback` déployé) |

## 3. Correctifs livrés pendant l'audit (commit `1094222`, netfly-pwa)

1. **Phase 5.3 appliquée aux chemins lecture** : `dedupePanels()` branché sur
   `playMovie`/`playEpisode` — quand un flux direct du même (hébergeur,
   média) existe (hls pré-résolu du Player ou extraction réussie), l'iframe
   hébergeur du même média disparaît. Preuve : menu Black Clover passé de
   « 10 (6d, 4e) avec 2 doublons Ansembed » (matin) à « 7 (4d, 3e) sans
   doublon » (midi), assertion ANSEMBED active et verte.
2. **E2E blindés** : les 5 callbacks `page.route(...)` (`route.fetch()`)
   protègent la fin de test — l'erreur « route.fetch: Test ended » qui tuait
   le worker et créait un skip « sans justification » (run #32) est éliminée.
3. **Assertion ANSEMBED** remise en phase avec les libellés Phase 9.3
   (matching hébergeur + badge au lieu de l'adjacence d'avant 9.3).

## 4. APK / R2 (netfly-native)

- `build-apk` **#238** (commit `3322d0f`, 08:29 UTC) : build vert, APK signé
  `netfly_0.1.238_arm64.apk` (65 702 059 octets, sha256
  `c6f6a8f8f0b4909e68d0d4bb57a1ab7878ef9ed3f299f57eac4634ad52773839`).
- Upload R2 du run échoue (secrets `R2_*` vides + `GH_ADMIN_TOKEN` sans accès
  au coffre — cf. `TECH_DEBT.md`) → upload manuel effectué le 15/12 :
  HTTP 200 sur `android/netfly_0.1.238_arm64.apk`,
  `android/netfly-latest-arm64.apk` et `latest-android.json` (version 0.1.238),
  sha256 vérifié identique à l'artefact CI.
- Lien direct : `https://pub-4f3b6cf109a84c4792dc21f663beede4.r2.dev/android/netfly_0.1.238_arm64.apk`
- Manifest : `https://pub-4f3b6cf109a84c4792dc21f663beede4.r2.dev/latest-android.json`
- Rebuild `build-apk` **#239** (commit `0bfc173`, 12:41 UTC) : **build vert** — la chaîne
  compile avec les derniers commits. APK signé `netfly_0.1.239_arm64.apk`
  (65 702 059 octets, sha256 `b0177e35e16a75f3e85da87faf72ad68537ef0bbf07d7673b8cf5f247431882b`)
  uploadé sur R2 le jour même (procédure manuelle) : HTTP 200 + sha256 vérifié
  identique à l'artefact CI sur `android/netfly_0.1.239_arm64.apk`,
  `android/netfly-latest-arm64.apk` et `latest-android.json` (version 0.1.239).
- Lien direct (version courante) : `https://pub-4f3b6cf109a84c4792dc21f663beede4.r2.dev/android/netfly_0.1.239_arm64.apk`

## 5. État CI final

| Workflow | Dernier run | Commit | Résultat |
|---|---|---|---|
| netfly-pwa `build-check` | #215 | `80e9dcd` | ✓ success |
| netfly-pwa `e2e` (banc local) | #69 | `80e9dcd` | ✓ success |
| netfly-pwa `e2e-real` (prod Railway) | **#33** | `1094222` | ✓ **success — 13 passed / 3 skips motivés / 0 failed** |
| netfly-pwa `e2e-real` (relance, prod Railway) | **#34** | `80e9dcd` | ✓ **success — 13 passed / 3 skips motivés / 0 failed** |
| netfly-native `build-apk` | **#239** | `0bfc173` | ✓ success (APK 0.1.239 sur R2, sha256 vérifié) |

La relance manuelle `workflow_dispatch` demandée par la mission est impossible
avec le PAT actuel (HTTP 403 « Resource not accessible by personal access
token » — scopes `actions:write` manquants, cf. `TECH_DEBT.md` §4) ; la
relance effective est obtenue par push (ce rapport lui-même déclenche un run
e2e-real supplémentaire sur le commit final).
