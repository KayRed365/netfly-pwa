# Tests end-to-end (Playwright)

Ces tests tapent sur le build de production de la PWA servi par `vite preview`.
La fenêtre native (Tauri) charge la même URL Railway, donc valider la PWA
couvre aussi le shell natif, en plus rapide et plus fiable que tauri-driver.

Lancés en CI par `.github/workflows/e2e.yml`. En local :

```bash
npm run build
npx playwright install --with-deps chromium
npx playwright test
```

Couverture actuelle :
- `auth-gate.spec.ts` : l'application ne s'affiche jamais avant la résolution
  de la session ; `/terms` reste accessible sans profil.
