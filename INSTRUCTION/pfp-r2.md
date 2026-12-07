# Catalogue PFP (R2)

- Bucket public : `https://pub-3ba022b187ce417b91ce25d44f6798fd.r2.dev`
- `catalog.json` : 659 entrées `{uuid, name, show, path, key}` issues du dataset Hayafin.
- Images : `icons/<uuid>.png`, importées par le Worker `netfly-pfp-import` (cron chaque minute).
- `manifest.json` : réécrit avec `version` et `count` à la fin de l'import, `zip` ajouté quand `pfp.zip` existe.

Flux client :
1. `catalog.json` lu une fois par 24 h (localStorage).
2. Chaque vignette : IndexedDB d'abord, R2 en secours, puis mise en cache.
3. Une fois par jour : `manifest.json`. Si une archive existe : Drive `appDataFolder` puis IndexedDB.

Variable optionnelle : `VITE_PFP_BASE` pour pointer vers un domaine personnalisé.
