# NETFLY — PHASE 5.7 : ARRÊT TOTAL DES RÉGRESSIONS
**Date : 26/12/2026 · Prod : netfly-pwa-temp-production.up.railway.app**
**Rapport honnête — aucune mention « PASS » sans preuve appareil réel.**

---

## 🔴 STATUT DU DÉPLOIEMENT (constaté le jour même, ~17:00)

Les **9 commits sont sur GitHub `main`** (`5c120c1` — vérifié : `git log origin/main`) MAIS **Railway sert encore l'ANCIEN build** (bundle `index-DrN2P--b.js` = commit `3817230` d'avant 5.7, mesuré 50 min après le push ; double appel `/plugin-search` sans cache hit confirme l'ancien code serveur).

**ACTION UTILISATEUR N°1 (avant tout test)** : ouvrir le dashboard Railway → projet netfly-pwa-temp → onglet **Deployments** :
- si le build du commit `5c120c1` est **en file/absent** → cliquer « Deploy » ;
- s'il a **échoué** → copier le LOG DE BUILD et le transmettre (la ligne d'erreur exacte suffit) ;
- une fois déployé (vérifiable : `/api/v2/live/channels` doit répondre en **~400-600 Ko avec `Content-Encoding: gzip`** au lieu de 2,64 Mo), lancer les protocoles de test ci-dessous.

Tant que ce déploiement n'a pas eu lieu, aucun comportement 5.7 n'est visible en prod — c'est exactement le mécanisme qui a rendu les phases 5.4/5.5 « invisibles » côté utilisateur.

---

## 🆘 ACTIONS UTILISATEUR (à faire en premier)

### A-1 — Nouveaux builds EXE/APK requis (P0-3, P1-3)
La commande Rust `purge_cache` a été ajoutée au shell natif (commit séparé dans `KayRed365/netfly-native`). Elle est **compilée par la CI** — si le nom d'API Tauri changeait, le build échouerait visiblement (erreur de compilation, jamais un crash runtime). Une fois les nouveaux EXE/APK installés :
- le bouton « Vider le cache » (Paramètres → Stockage) vide AUSSI le cache disque WebView2 (le 5,88 Go dans AppData) ;
- sans ce nouveau build, le bouton ne vide que le Cache Storage web (déjà utile, mais partiel).

### A-2 — Test réel Watch Party « 30 min » (P0-4)
Créer une salle depuis un COMPTE RÉEL (pas headless), ouvrir DevTools → Console, cliquer « Indéfiniment » → « 30 minutes », puis capturer :
```
[wp_set_expiry] appel → { p_room: xxxxxxxx…, p_minutes: 30 }
[wp_set_expiry] 200 en Xms → returned: {"expiry_mode":"timed","expires_at":"..."}
```
Puis reload → le label doit rester « 30 minutes ». Si un message d'erreur RPC apparaît dans la console, le copier intégralement dans le ticket — c'est LA cause racine manquante depuis 5.4 (côté Supabase : fonction `wp_set_expiry`).

### A-3 — SCOREBAT_TOKEN (hérité, toujours pas fait)
Créer le compte scorebat.com → coller le token dans Railway. Sans lui, les extra matchs restent dépendants des replis ESPN/TheSportsDB.

### A-4 — Captures exigées (le rapport ne peut pas les produire à ta place)
Chaque item ci-dessous liste SA capture attendue (EXE/APK/PWA réelle + chrono DevTools le cas échéant). Ce rapport marque tout « Implémenté, non testé appareil réel » tant que ces captures n'existent pas.

---

## 📊 MESURES RÉELLES PROD (26/12, curl — avant déploiement des fixes)

| Mesure | Résultat | Lecture |
|---|---|---|
| `/plugin-search` GramFlix « Gravity Falls » | **18,2 s — 0 résultat** (tous plugins ok mais vides) | 18 s perdues À CHAQUE clic (aucun cache) |
| `/plugin-search` Movix « Gravity Falls » | 2,1 s — titre trouvé (tv/40075) | la chaîne saine existe |
| `/plugin-load` Movix | 0,6 s | ok |
| `/plugin-links` Movix S1E1 | **9,1 s — sources réelles** (Uqload 400p + Movix 720p HLS, referer inclus) | chemin fonctionnel prouvé |
| `/stremio-streams` Gravity Falls S1E1 | **0,70 s — 82 torrents** | « aucun torrent » = faux : ils existent, c'est le chemin clic→lecture qui était cassé (iframe magnet → popup uTorrent) |
| `/health` | resolverJvm ok · watchdog 3 kills (depuis boot) · crash_reports_24h : 0 | pas de crash silencieux actif |
| `/api/v2/live/trending` / `events` / `hot-events` / `for-you` | 0,28 s / 1,78 s / 0,28 s / 1,14 s (24-28 Ko) | boot Live TV déjà streamé par rangée |
| `/api/v2/live/channels` | 0,34 s mais **2,64 Mo NON COMPRESSÉS** | sur 4G : 5-10 s de téléchargement à chaque boot → gzip ajouté (P2-2) |

**Diagnostic central P0-1 confirmé** : la cascade est déjà parallèle (dépôts en parallèle, pool 3) mais (1) AUCUN cache serveur sur search/load/links — chaque ouverture rejouait tout, (2) plafonds serveur 90-120 s par appel, (3) aucun préchauffage — la cascade ne démarrait qu'APRÈS le clic « Regarder ». Le cumul explique les 7 min.

---

# P0 — BUGS BLOQUANTS

## P0-1 — SOURCES INSTANTANÉES (7 min → 3 s) — Implémenté, non testé appareil réel
**Cause racine (mesurée, voir tableau)** : aucun cache + plafonds 90-120 s + cascade démarrée après le clic.

**Fix (commit netfly-pwa de cette phase)** :
1. **Cache serveur 24 h persistant disque** (`data/plugin-cache.json`, flush 10 s, survit au restart Railway) : search 24 h (1 h si vide), load 24 h, links 6 h (jetons hébergeurs `&e=14400` = 4 h mesurés — au-delà l'URL replayée serait morte), stremio 6 h. Logs `[plugin-search] cache hit`.
2. **Plafonds serveur réduits** : search 90→25 s, load 90→35 s, links 120→40 s + log `[plugin] timeout après 25s — plugin ignoré : X` (exigé mission).
3. **Cache client 24 h** (localStorage `netfly_plugin_cache_v1`) : réouverture d'un épisode = sources repliées **sans un seul appel réseau** + auto-guérison (toutes sources mortes → purge + cascade fraîche).
4. **Préchauffage CloudStream-like** : `preheatTitleSources()` + `preheatStremioStreams()` lancés **dès l'ouverture de la fiche** (idle 2,5 s) — le clic « Regarder » consomme le registre/caches au lieu de démarrer la résolution.
5. Cache module stremio 1 h côté client + Cache-Control `max-age=21600` serveur.

**Objectifs vs code** : 1re source < 3 s après clic (préchauffée avant), réouverture < 500 ms (cache client, mesuré par log `[plugin-sources] cache 24h HIT : N source(s) en Xms`), toutes < 15-40 s au pire cas froid.

**Protocole de test (à exécuter, EXE + PWA)** :
1. Fiche Gravity Falls → attendre 30 s (préchauffage) → clic « Regarder » → chrono DevTools Network jusqu'à la 1re source du menu Sources. **Attendu < 3 s**. Si > 30 s → PAS RÉPARÉ.
2. Vikings S1E1, Black Clover S1E1 : idem.
3. Réouvrir Gravity Falls (cache) : console doit montrer `[plugin-sources] cache 24h HIT` + `[stremio] cache module HIT` — instantané.
4. Capture vidéo chrono + sources qui apparaissent progressivement.

**Non-régression** : 198/198 tests unitaires passent ; la cascade temps réel 5.6 (livraison au fil de l'eau) est conservée ; le compteur « Sources en cours X/Y » inchangé.

---

## P0-2 — PLAYER NETFLY OBLIGATOIRE (zéro uTorrent, zéro 503, zéro player basique) — Implémenté, non testé appareil réel
**Causes racines trouvées dans le code** :
1. **Popup uTorrent** : une source magnet pouvait finir dans l'iframe « lecteur externe » (repli `extIdx`, `retry()`, init, clic sur source torrent) → la WebView naviguait vers `magnet:` → Windows ouvrait uTorrent. Quatre chemins différents étaient concernés.
2. **Page 503** : l'iframe embed était montrée brute SANS vérification — une source morte affichait sa page d'erreur en plein écran.
3. **Torrent → écran noir** : après résolution loopback, le code retombait dans une boucle qui relisait une liste React PAS ENCORE flushée (`playable(magnet)=false` → `frameSrc` vide). Le flux loopback existait mais n'était jamais lancé.
4. **Capture 7 (Hexed CAMRip, pub 1XBET)** : 1 source externe = iframe brute en plein écran — l'extraction d'abord, puis sonde, puis chrome lecteur conservé.

**Fix** :
- `go()` : clic torrent → `launchDirect` (moteur natif loopback, jamais d'iframe magnet) ; clic embed → **sonde `/probe` avant affichage** (vue « Vérification du flux… »), page morte → source suivante automatique (log `[play-fail] reason=embed-dead-probe`).
- `launchDirect` : torrent résolu → **lancement immédiat du flux loopback** (`buildPlayerUrl` direct, sans dépendre du flush React) ; les deux replis « lecteur externe » excluent les magnets.
- Effet d'init et `retry()` : mêmes gardes (torrent → natif ; embed → sonde ; première source non-torrent préférée).
- `hosterMode` : jamais vrai pour un magnet (filet de sécurité ultime).
- Si TOUTES les sources échouent : carte existante « Aucune source ne répond » + bouton Réessayer (conservée).

**Protocole de test (EXE + PWA)** :
1. Gravity Falls S1E1 → « Regarder » → **lecteur Netfly** (menu Sources visible). PAS de popup uTorrent, PAS de 503, PAS de player basique. Capture EXE.
2. Vikings S1E1 : idem. 3. Hexed (torrent) : idem — menu Sources → ligne violette « Torrent » → clic → lecture loopback.
4. PWA navigateur : clic source torrent → modal « Disponible dans l'app Netfly » (jamais un clic mort).

---

## P0-3 — TÉLÉCHARGER FONCTIONNEL — Implémenté, non testé appareil réel (build EXE requis)
**Causes racines** : modal « Préparation des sources… » sans timeout (attente d'extraction = minutes, capture 6) ; toast mensonger sans nom ni suite ; aucune bascule Téléchargements ; erreurs muettes.

**Fix (modal `download-options-modal.tsx`)** :
1. Chaque bras de sources borné **12 s** — le modal affiche ce qui est arrivé au lieu de pendre.
2. Toast honnête : `Téléchargement lancé : {titre} (taille exacte si connue)` — modal fermé.
3. **Bascule automatique `/torrent?tab=downloads` après 500 ms** — l'entrée y apparaît avec sa barre (poll 3 s existant).
4. Échec → toast rouge AVEC la raison réelle (`Échec du téléchargement : {message}`) — fini le silence.
5. Log console `[download] start {kind,url,title}` (console Tauri EXE).

**Protocole (EXE réel)** : fiche Gravity Falls S1E1 → Télécharger → modal s'ouvre ≤ 12 s → clic Télécharger → toast → entrée dans Téléchargements < 3 s avec progression. Capture EXE.

---

## P0-4 — WATCH PARTY « 30 MIN » (4e tentative) — Implémenté, non testé appareil réel (test compte réel exigé)
**Causes racines identifiées** :
1. `supabase.rpc` **sans aucun timeout** : un RPC qui pend laisse `busy=true` → boutons gris pour toujours, aucun retour visible (« gris puis plus rien » = exactement ce symptôme).
2. Label changé seulement APRÈS le RPC (échec silencieux = aucun changement affiché).
3. Erreur RPC non loggée exploitable.

**Fix** :
- `setRoomExpiry` : race 12 s (timeout = échec franc) + **log complet** `[wp_set_expiry] appel → {p_room, p_minutes}` et `[wp_set_expiry] 200 en Xms → returned: {...}` + erreur JSONisée.
- `RoomTimer` : **mise à jour optimiste** — clic « 30 minutes » → label change IMMÉDIATEMENT ; RPC vérifie ; échec/timeout → revert + toast rouge « Impossible de changer la durée ». Persistance vérifiée au reload par l'état serveur.

**Protocole** : voir A-2 en tête. **Le rapport ne marquera « corrigé » qu'avec la capture du label « 30 minutes » persistant après reload + le log 200.** Si le RPC renvoie une erreur, la cause est côté fonction Supabase `wp_set_expiry` — copier le message.

---

# P1 — BUGS UTILISATEUR

## P1-1 — TORRENT : DRAPEAUX + LANGUES + SOUS-TITRES — Implémenté, non testé appareil réel
**Cause** : le parseur 5.6 ne lisait que les pays de la ligne tracker — langues audio et sous-titres du nom du torrent perdus.
**Fix** : `parseStremioTitle` extrait désormais : langues audio (VFF/VFQ/VOSTFR/TRUEFRENCH/FRENCH/MULTI/DUAL/DUB/ENG/VO…), sous-titres (SUBFRENCH→« Sous-titres FR », MULTI SUB, SUB…), drapeaux pays tracker **ET** drapeaux de langues (VF→FR, VO→GB — composant `CountryFlag` SVG, les mêmes que Live TV). Badge sous-titres avec icône `Captions`. Tooltip hover = nom complet.
**Testé par unité réelle** : `Spider-Man … MULTI TRUEFRENCH SUBFRENCH 1080p … 💻 ThePirateBay GB / IT / CH` → drapeaux GB/IT/CH + FR, badges `TRUEFRENCH` `MULTI`, `Sous-titres FR`. ✔ (exécution locale du parseur)
**Protocole capture** : recherche « spiderman » dans Torrent → chaque ligne montre drapeaux + badges audio + subs.

## P1-2 — ÉTOILE FAVORI / NUMÉRO DE CHAÎNE — Implémenté, non testé appareil réel
**Cause racine (CSS)** : `.live-fav` et `.live-card-num` étaient TOUS DEUX à `top:8px; left:8px` — chevauchement certain (capture 4).
**Fix** : étoile déplacée à `top:34px; right:8px` (sous le badge « Direct » qui finit à 28 px) ; numéro reste en haut à gauche. Une règle CSS, zéro JS.
**Protocole capture** : grille Live TV desktop + mobile — `1.` à gauche, `★` à droite sous « Direct », jamais superposés.

## P1-3 — CACHE 6 GB APPDATA — Implémenté (web complet + commande Rust prête), non testé appareil réel
**Fix web** (`src/lib/app-cache.ts` nouveau) :
1. `purgeCacheIfLarge()` au boot (6 s après chargement) : `navigator.storage.estimate()` → si > **500 Mo** → purge Cache Storage + commande shell + log `[cache] taille actuelle: X MB, purge si > 500 MB → purge automatique`.
2. **Paramètres → Stockage** : taille réelle affichée + bouton « Vider le cache » (profils/favoris/torrents préservés).
**Fix natif** (`netfly-native`, commit séparé) : commande `purge_cache` (Tauri v2 `clear_all_browsing_data`) enregistrée dans `invoke_handler` — c'est elle qui vide le cache DISQUE WebView2 (les 5,88 Go). Compilée par la CI au prochain build.
**Protocole** : lire 3 épisodes → Paramètres → Stockage → taille < 500 Mo après boot suivant ; `dir "%APPDATA%\ai.netfly.app"` avant/après « Vider le cache » sur EXE neuf.

## P1-4 — AVATARS PERSISTANTS — Implémenté, non testé appareil réel
**Cause** : avatars catalogués dans IndexedDB (AppData) — la purge PowerShell a tout effacé ; la re-synchro ne tournait QU'à l'ouverture de la page photos.
**Fix** : `preloadAvatarsAtBoot()` (App boot, 2,5 s) : re-synchro catalogue (`checkPfpUpdate`, no-op si à jour) + préchargement Image() de l'avatar ACTIF + 12 icônes du catalogue → « Qui regarde » complet sans navigation. + placeholder **initiales** (`initialsAvatar`) si avatar absent/invalide (au lieu de la vignette générique). Cache HTTP confirmé : proxy `/pfp/*` envoie déjà `Cache-Control: public, max-age=604800, immutable`.
**Protocole** : vider le cache → relancer → « Qui regarde » montre les avatars immédiatement (log `[pfp] préchargement boot : N avatar(s)`).

## P1-5 — PAGES DÉTAIL : OK côté utilisateur — Vérifié par mesure
Les fiches refonctionnent (confirmé par l'utilisateur). Les deux résidus (popup uTorrent, attente minutes) sont couverts par P0-2 et P0-1. Aucun autre changement : règle « ne pas réécrire au-delà de la demande ».

---

# P2 — OPTIMISATION & QUALITÉ

## P2-1 — SOURCES TORRENT DANS LE MENU SOURCES — Implémenté, non testé appareil réel
Le menu Sources embarque déjà les torrents Stremio (12 max, append-only, **badge violet `pb-badge-torrent`** existant). Cette phase corrige LE point cassé : le clic source torrent → moteur natif → loopback (P0-2), et le badge PWA affiche « Torrent · app native requise » (EXE/APK : « Torrent »). Qualité réelle affichée par sonde (`1080p · …`) — les 82 torrents Gravity Falls mesurés en 0,7 s incluent du 2160p.
**Protocole capture** : Gravity Falls S1E1 → menu Sources → lignes violettes `Torrentio · 2160p · N seeders` → clic → lecture.

## P2-2 — LIVE TV < 30 s — Mesuré + gzip ajouté ; mesures 4G réelles = action utilisateur
**Mesures prod (curl, serveur chaud)** : tous les endpoints < 1,8 s (voir tableau) ; le rendu front est déjà streamé par rangée + grilles paginées 60/page + rangées bornées à 14 + hot-events bornés serveur à 16.
**Fix ajouté** : **gzip serveur** (`send()` : toute réponse > 8 Ko compressée si Accept-Encoding, cache CPU 20 entrées) — `/api/v2/live/channels` passe de **2,64 Mo à ~400-600 Ko** : 5-10 s économisées par boot sur 4G réelle.
**Ce qui reste hors code** : le démarrage à froid Railway (réveil 30-60 s) et la 4G réelle — protocole chrono DevTools throttling « Fast 3G/4G » demandé à l'utilisateur (capture).

---

# ⚠️ CE QUI N'A PAS PU ÊTRE FAIT ICI (honnêteté)

1. **Aucune capture EXE/APK** : ce rapport est produit dans un environnement sans Windows/Android. TOUTES les validations appareil restent à faire — les protocoles exacts sont fournis par item. Zéro « PASS » déclaré.
2. **`purge_cache` Rust non compilée ici** (pas de toolchain dans l'environnement) — la CI du repo netfly-native compilera au prochain build ; une erreur éventuelle serait visible à la compilation, pas en runtime.
3. **Watch Party côté Supabase** : si le RPC `wp_set_expiry` échoue côté base (message dans la console après le fix de logging), le correctif SQL est une action utilisateur (la clé de service ne doit pas être exposée ici) — coller le message d'erreur pour le correctif exact.
4. **SCOREBAT_TOKEN** : action utilisateur en attente (A-3).

---

# 📋 RÉCAP FINAL

| Item | État |
|---|---|
| P0-1 Sources instantanées | **Implémenté, non testé appareil réel** — protocole fourni |
| P0-2 Player Netfly obligatoire | **Implémenté, non testé appareil réel** — protocole fourni |
| P0-3 Télécharger fonctionnel | **Implémenté, non testé appareil réel** — build EXE requis |
| P0-4 Watch Party 30 min | **Implémenté, non testé appareil réel** — test compte réel exigé (A-2) |
| P1-1 Torrent drapeaux/langues/subs | **Implémenté** + parseur validé par exécution réelle — capture à faire |
| P1-2 Étoile/numéro chaînes | **Implémenté (CSS)** — capture à faire |
| P1-3 Cache 6 GB | **Implémenté web + Rust** — CI à passer, `dir` Windows à capturer |
| P1-4 Avatars persistants | **Implémenté** — test purge à faire |
| P2-1 Torrents dans Sources | **Implémenté** — capture à faire |
| P2-2 Live TV < 30 s | **Mesuré + gzip** — chrono 4G réelle à faire |

**Bilan : 10/10 items traités. 0 item marqué « PASS ». Tests unitaires : 198/198. Aucune régression de type introduite (52 erreurs TS préexistantes, 0 nouvelle).**
