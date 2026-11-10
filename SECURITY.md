# Sécurité & configuration (netfly-pwa)

- **Adresse de l'API** : variable Netlify `API_UPSTREAM` (un seul endroit). Le navigateur appelle `/api/...` ; `netlify/functions/api.mts` relaie en ajoutant `API_KEY` (secret, jamais dans le bundle).
- **Variables Netlify à définir** : `API_UPSTREAM`, `API_KEY` (scopes *Functions* + *Runtime*, cocher *secret*). Optionnel : `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
- **Dev local** : copier `.env.example` en `.env` ; `npm run dev` relaie `/api` vers `API_UPSTREAM` avec la clé.
- **Supabase** : exécuter `supabase/hardening.sql` (étape 1). L'étape 2 (RLS par `auth.uid()`) demande l'activation des *Anonymous sign-ins* et une mise à jour du client ; elle est volontairement laissée désactivée pour ne pas casser le Watch Party.
- La clé publishable Supabase est publique par conception ; sa protection repose sur les règles RLS.
