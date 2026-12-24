# Journal des déploiements

- 2026-12-21 — Redéclenchement du build Railway `netfly-pwa-temp`. Cause : le déploiement échoué (log Railway, commit `94fbab62`) visait un commit disparu du dépôt (historique réécrit). Le `main` courant (`e875af5`) exporte bien `subtitleLangLabel` depuis `src/lib/subtitle-tracks.ts` et passe `npm run build` à 100 % localement (vite ✓ 8.29 s + generateSW, 35 entrées precache). Commit vide de déclenchement côté clone local ; ce fichier sert de preuve de push.

- 2026-12-24 — **Phase 3.1 — réparation Live TV** déployée sur `netfly-pwa-temp-production` (9 commits : `1746bac`→`968ff85`). Vérifié en prod réelle :
  - `/health` 200 · `/api/v2/live/status` : catalogue 3 388 chaînes, EPG 731/348 appariées ; nouvel endpoint BFF `/api/v2/live/channel/<slug>` 200 (TF1 : now + grille 40 + 14 similaires, drift 0 s) ;
  - fiche `/live/<slug>` en prod : clic carte → navigation SPA (test E2E réel 22,8 s), badge « En direct » sobre mesuré `rgba(8,8,10,0.55)`, hero + « À suivre » (40 programmes) + « Chaînes similaires » (14), boutons Regarder/Ma liste/Partager, états 404/Enfant propres ;
  - cascade : hero réel < 2,3 s après squelette t+1,9 s (zéro spinner plein écran) ; **LCP 368 ms · CLS 0,0044** mesurés PerformanceObserver sur la prod ; EPG par lots groupés (40/13/48 ids par appel — zéro appel par canal) ;
  - espacements mesurés : rangées 36 px desktop / 27 px tablette (≥32/24 exigés), hero 32 px ;
  - hero sans rotation auto (contenu identique après 11 s), flèches manuelles 1/5 ;
  - e2e-real zéro mock : 4/4 PASS (`live-detail-real` ×2 + `live-kids-real` ×2 — 120 chaînes Enfants/12 ans, blocage Enfant sur `1_1__tf1`, 404 propre, CW live « Programme en cours · X h XX restantes ») ; vitest 144/144 ; vite 7,7 s + generateSW 37 entrées ;
  - zéro chaîne interdite rendue à l'écran (CloudStream/FrenchStream/SenpaiStream vérifiés innerText Extensions + Live = vide ; les hits bundle sont des URLs de dépôts plugin, jamais affichées).
