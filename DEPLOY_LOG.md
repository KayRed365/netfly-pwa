# Journal des déploiements

- 2026-12-21 — Redéclenchement du build Railway `netfly-pwa-temp`. Cause : le déploiement échoué (log Railway, commit `94fbab62`) visait un commit disparu du dépôt (historique réécrit). Le `main` courant (`e875af5`) exporte bien `subtitleLangLabel` depuis `src/lib/subtitle-tracks.ts` et passe `npm run build` à 100 % localement (vite ✓ 8.29 s + generateSW, 35 entrées precache). Commit vide de déclenchement côté clone local ; ce fichier sert de preuve de push.
