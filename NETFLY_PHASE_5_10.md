# Netfly — Phase 5.10 : « APK réel ne marche pas » — rapport final

**Date : 28/12/2026 · Branches : netfly-native `9dd9891` · netfly-pwa `beee19a` · Playwright = faux-ami (voir Règle zéro)**

---

## 0. Actions utilisateur (faire ceci, dans cet ordre)

1. **Installer l'APK 0.1.288** (téléchargement §2) — désinstaller d'abord l'ancienne version (0.1.285 ou antérieure) pour repartir d'un état propre : *Paramètres → Applications → Netfly → Désinstaller*.
2. Vérifier le sha256 **avant** installation (protocole §4, étape 0).
3. Lancer les 5 tests appareil du §5 (B-1, B-2, B-3, B-4, B-6) et me renvoyer les logs `adb logcat` demandés en cas d'échec.
4. B-5 ne demande **aucune action code** : c'est une limite d'infrastructure (Railway Free, §6) — l'APK 0.1.288 rend le gel invisible côté utilisateur.

---

## 1. Ce qui a été fait (6 blocs)

| Bloc | Symptôme utilisateur | Cause racine réelle | Correctif livré | Statut |
|---|---|---|---|---|
| **B-1.1** | « 12 sources (0 directes, 12 externes) · Torrentio · 445 seeders · **flux direct** » | `isDirectStream()` (copie PlayerBridge) ne reconnaissait pas le loopback `127.0.0.1:port/torrents/…` déjà couvert par native-sources-pure.ts (P56) — deux implémentations divergentes | PlayerBridge.tsx : `isDirectStream` = `isLoopbackStream(url)` + garde `magnet:` → JAMAIS direct ; suffixe méta kind-aware (« torrent (moteur natif) » / « flux direct » / « lecteur externe ») | ✅ unitaire PASS — comportement réel : §5-T1 |
| **B-1.2** | Torrent ne joue pas / popup uTorrent | (déjà corrigé P57 : clic torrent → `invoke('torrent_add')` → librqbit) — mais le watchdog **15 s** tuait la lecture : librqbit met 20-30 s (métadonnées + pièces) | Watchdog torrent dédié **45 s** ; overlay honnête « Le moteur torrent démarre… » ; sonde diagnostic loopback `[torrent]` ; carte d'échec torrent spécifique | ✅ code + logs — lecture réelle : §5-T1 (**BLOQUÉ** appareil) |
| **B-1.3** | Écran noir 0:00/0:00 (APK seul) | `net::ERR_CLEARTEXT_NOT_PERMITTED` : le moteur sert `http://127.0.0.1` en clair, interdit par défaut Android ≥ API 28 | Cleartext **limité au loopback** : `usesCleartextTraffic="true"` + `network_security_config.xml` (base-config=false, domaines 127.0.0.1/localhost/10.0.2.2 uniquement), injecté par le patch CI sur le gen/android régénéré | ✅ **vérifié DANS l'APK** (§3) — lecture réelle : §5-T1 (**BLOQUÉ** appareil) |
| **B-1.4** | Erreur avant le player + écran noir | = B-1.3 + watchdog 15 s (cf. B-1.2) + aucun feedback pendant le démarrage moteur | Couvert par B-1.2 + B-1.3 ; diagnostic `[torrent]` sonde loopback → HTTP 206/échec en logcat | ✅ code — §5-T1 (**BLOQUÉ** appareil) |
| **B-2** | Clic « Télécharger » → rien | 4 couches : (a) `downloads_list`/`download_start`/… absentes du manifeste build.rs → permissions `allow-*` jamais générées → **invoke rejeté** ; (b) l'entrée n'existait nulle part tant que librqbit n'avait pas écrit le 1er octet ; (c) `downloads_list` renvoyait `[]` sur refus (mensonge « aucun téléchargement ») ; (d) erreur avalée sans toast | build.rs : 6 commandes déclarées (`downloads_list/delete`, `download_start/status`, `torrent_files`, `torrent_update_files`) **+ purge_cache (bug latent 5.7)** ; torrent.rs : registre `my-torrents.json` écrit dès `torrent_add`, `downloads_list` fusionne fichiers + torrents actifs, `downloads_delete` accepte `torrent:<id>` ; Torrent.tsx : toast honnête, liste relue immédiatement, barre indéterminée | ✅ unitaire + **vérifié DANS l'APK** (§3) — clic réel : §5-T2 (**BLOQUÉ** appareil) |
| **B-3** | Drapeaux/langues absents (Spider-Man `iT` → rien) | Parseur sans jetons `iT`/ITALIAN/GERMAN/SPANISH/PORTUGUESE/RUSSIAN ; MULTI ne dérivait qu'un drapeau FR | torrent-parse.ts : `iT` **casse-sensitive** (jamais le film « It »), ITALIAN/ITALIANO, GERMAN/DEUTSCH, SPANISH/ESPAÑOL, PORTUGUESE/PORTUGUÊS, RUSSIAN/RUS ; MULTI → FR+GB ; badges VF/VFF/VFQ/VOSTFR/TRUEFRENCH/SUB-FR conservés | ✅ **18/18 unitaires verts** (9 cas parseur dont 3 nouveaux, réels « spiderman ») |
| **B-4** | « Qui regarde ? » fond gris uni, zéro blur/chips | Tout le layer `.pf-bg` (backdrops + verre glacé blur 20px + chips dorées) vivait sous `{covers.length > 0 && …}` → démonté dès que le fetch hero échouait (Railway froid) | Layer rendu dès le montage ; dernier hero persisté localStorage (`netfly_hero_v1`) restauré instantanément ; cover statique SVG 16:9 embarquée en dernier repli | ✅ **déployé prod** (bundle vérifié) — visuel : §5-T3 |
| **B-5** | Catalogue gelé ~10 min | Railway Free s'endort (cold start 30-90 s) — **infrastructure, pas un bug code** | Hydratation immédiate du dernier catalogue (localStorage `netfly_catalog_cache_v1`, 30 j) ; échec fetch ne vide plus les rangées ; bannière « Démarrage du serveur en cours… [Réessayer] » | ✅ déployé prod — §6 (décision infra à prendre) |
| **B-6** | Coller un magnet : aucun popup OS | WebView Android bloque `navigator.clipboard.readText()` silencieusement | Pont natif `window.NetflyBridge.readClipboard()` (`@JavascriptInterface`, ClipboardManager direct) injecté via `onWebViewCreate` (hook wry vérifié dans la source) ; Torrent.tsx essaie le pont puis le repli web ; message d'action discret | ✅ **vérifié DANS l'APK** (classes.dex, §3) — réel : §5-T4 (**BLOQUÉ** appareil) |

### Incident de session (transparence)

- **Commit `f5dda97` (PLACEHOLDER)** : lors du push du PlayerBridge.tsx, le contenu a été écrasé par un placeholder — détecté par vérification sha256 dans la foulée, restauré intégralement (`b81e0e1` partiel puis `beee19a` complet), **sha256 final identique à la copie validée localement** (`4388e1af…`). main est sain.
- **10 runs CI rouges (28/12)** : cause racine = capabilities référençant 6 permissions jamais générées (absentes du `AppManifest::commands` de build.rs). Fix `9dd9891` — **build-apk #288 vert**, et bonus : bug latent 5.7 (`purge_cache` jamais invocable depuis la PWA distante) corrigé au passage.

---

## 2. Build APK livré (vérifié, pas promis)

| Champ | Valeur |
|---|---|
| **Version** | **0.1.288** (build-apk run #288, vert) |
| **Fichier** | `netfly_0.1.288_arm64.apk` (18 951 803 octets · 18,1 Mo · arm64-v8a) |
| **sha256** | `ba8d660d5abe8905c07d8f9c761ba018ad9a9dcece40499e7bda1a509f9c5232` |
| **Sources** | netfly-native `9dd9891` + netfly-pwa `beee19a` (bundle prod vérifié) |
| **Téléchargement (R2, primaire)** | https://pub-4f3b6cf109a84c4792dc21f663beede4.r2.dev/android/netfly_0.1.288_arm64.apk |
| **Miroir (GitHub Release)** | https://github.com/KayRed365/netfly-native/releases/download/native-latest/netfly_0.1.288_arm64.apk |
| **Manifeste signé** | https://pub-4f3b6cf109a84c4792dc21f663beede4.r2.dev/latest-android.json |

Preuves d'embedding vérifiées **dans ce binaire exact** (sha ci-dessus) :

- `AndroidManifest.xml` (AXML, pool UTF-16) contient `usesCleartextTraffic` **et** `networkSecurityConfig` → B-1.3 ✅ (ressource compilée, renommée par l'obfuscation aapt2 `res/XX.xml` — le lien aapt a réussi, la ressource existe).
- `classes.dex` contient `NetflyBridge` ×2 → B-6 ✅.
- `lib/arm64-v8a/libnetfly_native_lib.so` contient `my-torrents.json` ×2 → B-2 backend ✅.

---

## 3. Diffs principaux (per bloc)

- **netfly-pwa `beee19a`** (8 fichiers + 1 nouveau) :
  - `src/lib/torrent-parse.ts` — jetons B-3 (+ test 9 cas) ;
  - `src/lib/native-sources-pure.ts` — garde magnet ≠ direct ;
  - `src/components/player/PlayerBridge.tsx` — B-1.1 loopback=direct, B-1.4 watchdog 45 s/overlay/sonde/carte échec torrent ;
  - `src/pages/Torrent.tsx` — B-2 UI (toast honnête, refetch immédiat, entrées `[Torrent]`, suppression `torrent:<id>`) + B-6 pont natif d'abord ;
  - `src/components/account/profile-gate.tsx` — B-4 layer toujours rendu + cache + fallback SVG ;
  - `src/pages/Index.tsx` + `src/lib/catalog-cache.ts` — B-5 cache SWR + bannière ;
  - `src/lib/downloads-store.ts` — `null` honnête sur refus invoke.
- **netfly-native `9dd9891`** (4 fichiers) :
  - `src-tauri/build.rs` — 6 commandes + `purge_cache` dans AppManifest (root cause des 10 runs rouges) ;
  - `src-tauri/capabilities/default.json` — mêmes 6 permissions accordées à l'origine Railway ;
  - `src-tauri/src/torrent.rs` — registre `my-torrents.json` + fusion `downloads_list` + `downloads_delete("torrent:<id>")` ;
  - `scripts/android_gradle_patch.py` — injection manifest cleartext loopback + `network_security_config.xml` + pont `NetflyBridge` (idempotent, ré-appliqué après `tauri android init` et via le shim `--bump-only`).

---

## 4. Protocole appareil — étape 0 : installation vérifiée

```bash
# Sur PC (ou `sha256sum` via un gestionnaire de fichiers Android)
sha256sum netfly_0.1.288_arm64.apk
# attendu : ba8d660d5abe8905c07d8f9c761ba018ad9a9dcece40499e7bda1a509f9c5232
adb install -r netfly_0.1.288_arm64.apk    # ou installation manuelle
adb shell dumpsys package ai.netfly.app | grep versionName   # attendu : 0.1.288
```

Journal permanent pendant tous les tests (2e terminal) :

```bash
adb logcat -c && adb logcat | grep -E "\[torrent\]|\[download\]|\[downloads\]|netflyplayer|NetflyBridge|cleartext|CLEARTEXT"
```

---

## 5. Tests appareil (les seuls qui font foi pour le natif)

### T1 — B-1 Torrents (BLOQUÉ jusqu'à exécution)
1. Ouvrir une fiche (ex. « Spider-Man ») → bouton Sources → vérifier compteur cohérent (loopback = « Flux direct », magnets = badge violet « Torrent » — B-1.1).
2. Cliquer un torrent Torrentio → **overlay « Le moteur torrent démarre… »** pendant 20-30 s → la vidéo démarre, le timecode avance (jamais 0:00/0:00 figé).
3. Si échec : envoyer les 30 dernières lignes `[torrent]` du logcat — la sonde indique `HTTP 206` (moteur OK) ou `INJOIGNABLE` (cleartext encore bloqué → me le dire, c'est un signal précis).

### T2 — B-2 Télécharger (BLOQUÉ jusqu'à exécution)
1. Page Téléchargements → champ « spiderman » → Résultats (avec drapeaux/badges — cf. T3-bis B-3).
2. Clic « Télécharger » → toast `Téléchargement lancé : …` **sous 2 s** → bascule onglet → entrée `[…]` visible **immédiatement** avec barre indéterminée (pas de « rien ne se passe »).
3. Après ~1 min : taille croissante ; bouton « Supprimer » retire l'entrée ; « Lire » reste grisé tant que le fichier n'est pas lisible.

### T2-bis — B-3 drapeaux (déjà PASS unitaire, vérif visuelle)
- Résultat `Spider-Man…2160p.iT…` → badge **IT** + drapeau 🇮🇹 ; `MULTI.TRUEFRENCH.SUBFRENCH` → badges MULTI/TRUEFRENCH + « Sous-titres FR » + drapeaux FR/GB/IT.

### T3 — B-4 « Qui regarde ? » (déployé, vérif visuelle)
- Démarrage app (même serveur froid) : backdrop 16:9 OU dégradé repli **jamais gris uni** ; verre glacé visible ; chips dorées (★ note / année / genres) ; rotation 9 s.

### T4 — B-6 Presse-papiers (BLOQUÉ jusqu'à exécution)
1. Copier un lien magnet dans une autre app.
2. Netfly → Téléchargements → « Coller un magnet » → le champ se remplit **sans popup OS** ; si vide : message discret « appui long → Coller » (et logcat `NetflyBridge`).

### T5 — Bonus 5.7 : Paramètres → Stockage → « Vider le cache » → succès (purge_cache désormais invocable).

---

## 6. B-5 — décision d'infrastructure à prendre (hors code)

Railway Free suspend l'instance après ~5-10 min d'inactivité ; le réveil coûte 30-90 s : c'est tout le « gel ». Correctifs possibles : Railway Hobby ($5/mois, pas de sleep), ou cron externe `curl /health` toutes les 5 min, ou déplacement du BFF. La couche app (cache + bannière honnête) est livrée et atténue l'effet, mais ne remplacera jamais le serveur.

## 7. Règle zéro (rappel exécuté)

- **Aucun** PASS natif déclaré via Playwright/émulateur. Tout ce qui est marqué « BLOQUÉ » attend l'exécution du §5 sur l'appareil réel.
- Tout ce qui est marqué « vérifié DANS l'APK » l'a été sur le binaire sha256 `ba8d660d…` (pas sur un artefact antérieur).
- Unitaires B-3/B-1.1 : réels (vitest, 18/18, sorties visibles en session).
