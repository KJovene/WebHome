# WebHome — design

Date : 2026-12-17 · Statut : brouillon révisé, en attente de validation

## 1. Intention

Une page de démarrage Chrome personnelle pour Kevin (étudiant dev web, HETIC). En ouvrant le
navigateur, il doit savoir **en quelques secondes** :

- ce que font ses agents Claude en ce moment (quels projets, quelle tâche, s'ils attendent une
  réponse de sa part) ;
- si son VPS et ses sites vont bien ;
- les dernières nouvelles de ses trois sujets de veille : badminton, développement web,
  cybersécurité ;

et pouvoir sauter d'un clic vers ses sites.

Le but est le coup d'œil : un maximum d'information utile sur un seul écran, joli, sombre,
avec peu de mouvement.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**

1. Accessible depuis n'importe quelle machine (Mac, PC de l'école, téléphone), y compris sur le
   Wi-Fi HETIC qui bloque le VPN.
2. Activité des agents Claude Code **en direct** (moins de 2 s de délai), sans recharger la page.
3. État du VPS et des sites, veille en trois colonnes, liens directs.
4. Thème sombre noir profond, accents bleu / vert / mauve, esthétique « cyber / web ».
5. Tout tient sur un écran de portable (1440×900) et un écran 1920×1080 sans défilement ; sur
   téléphone, les panneaux s'empilent.

**Non-objectifs (v1)**

- Piloter les agents depuis la page (les arrêter, leur répondre) : lecture seule.
- Agir sur le serveur (redéployer, redémarrer) : on lit seulement.
- Plusieurs utilisateurs : un seul compte, celui de Kevin.
- Détecter si le VPN est actif pour griser les liens d'admin.
- Sessions Claude dans le cloud (claude.ai/code) : seules les sessions Claude Code locales
  (terminal et application de bureau) sont suivies.
- Autres machines que le Mac (le PC Windows ne sert qu'à des questions simples) : hook macOS
  seulement, un seul jeton agent.
- Historique ou liste des projets récents : seuls les agents en cours comptent.
- Extension Chrome « nouvel onglet » : la page s'ouvre au démarrage de Chrome (réglage
  « Au démarrage → Ouvrir une page spécifique ») ou en tapant l'adresse.

**Anti-objectifs (échec même si « ça marche »)**

- Les données des agents ou de l'état du serveur lisibles sans connexion.
- Un agent ralenti ou bloqué parce que la page est en panne ou injoignable.
- Une page qui clignote, bouge partout ou demande de défiler pour voir l'essentiel.
- Une page lente à s'afficher au démarrage de Chrome (objectif : contenu utile en < 1 s
  depuis le cache, données fraîches ensuite).

## 3. Contraintes

- **Hébergement** : VPS OVH existant (Ubuntu 24.04, Coolify v4, Traefik), budget serré :
  aucune ressource payante en plus. Déploiement comme CyberLab : application Coolify construite
  depuis un `Dockerfile`, dépôt `KJovene/WebHome`, déploiement auto par webhook GitHub sur `main`.
- **Pas de port publié** sur l'hôte (Traefik route vers le port du conteneur). Pas de socket
  Docker dans le conteneur.
- **Agents** : ils tournent sur le Mac. Le VPS ne peut pas les voir ; c'est le Mac qui pousse.
- **Uptime Kuma** (status.kevinjovene.fr) est réservé au VPN, mais les conteneurs du serveur le
  joignent (ils apparaissent comme 10.0.1.1, autorisé par la règle Traefik `vpn-only`).
- **Secrets** : Kevin les génère et les saisit lui-même (Coolify, fichier local) ; jamais dans
  le dépôt ni dans le chat.
- Langue de l'interface : français.

## 4. Approches envisagées

| | Approche | Pour | Contre |
|---|---|---|---|
| **A (choisie)** | Application maison : un conteneur Node (API + SSE + RSS + auth) qui sert un front React/Vite | Contrôle total du design, panneau agents sur mesure et en direct, un seul service à surveiller | Le plus de code à écrire et maintenir |
| B | Étendre Homepage (gethomepage) existant | Rapide, sites + ressources + RSS déjà là | Pas de vraie connexion, look limité au CSS, pas de temps réel : le panneau agents serait un bricolage en iframe |
| C | n8n agrège RSS et état du VPS dans un fichier lu par une page statique | Réutilise n8n | Pas de temps réel, trois pièces à surveiller, n8n en panne = page vide |

Kevin a choisi **A** le 2026-12-17.

## 5. Ce qui a été décidé avec Kevin

- La page tourne **sur le VPS** (pas sur le Mac), pour être joignable partout.
- Elle est **publique, protégée par une connexion** (pas réservée au VPN, à cause d'HETIC).
- L'activité des agents est envoyée par des **hooks Claude Code** installés sur le Mac.
- Approche A.
- Panneau agents : uniquement les agents en cours au moment où la page est ouverte, sinon
  rien ; le panneau passe au premier plan quand il y en a.
- Ouverture : au démarrage de Chrome ou en tapant l'URL (pas d'extension).
- Mac uniquement pour les hooks.
- 2026-12-18 : panneau latéral avec Vue d'ensemble (par défaut), Veille, Agents et VPS (§7.1).

## 6. Architecture

```
 Mac (Claude Code)                         VPS (Coolify / Traefik)
 ┌──────────────────────┐   HTTPS POST     ┌──────────────────────────────────────┐
 │ hooks Claude Code    │ ───────────────▶ │ webhome (Node, 1 conteneur)          │
 │  → webhome-hook.sh   │  Bearer token    │  /api/events   (ingestion agents)    │
 └──────────────────────┘                  │  /api/stream   (SSE vers la page)    │
                                           │  /api/*        (veille, état, auth)  │
 Navigateur ◀──── HTTPS + cookie ───────── │  /             (front React buildé)  │
                                           │  SQLite  /app/data/webhome.db        │
                                           │  tâches : RSS /15 min, Kuma /30 s,   │
                                           │           métriques VPS /10 s        │
                                           └───────────────┬──────────────────────┘
                                                           │ HTTP interne
                                                           ▼
                                                 Uptime Kuma (/metrics)
```

**Décision du constructeur sur la pile** (à confirmer, voir §11) : TypeScript partout ;
serveur **Hono** sur Node 24 (même image que CyberLab) ; front **React + Vite** ; **SQLite** via `better-sqlite3` (comme
CyberLab) ; tests **Vitest**. Un seul `package.json` (ou workspace simple `server/` + `web/`),
au choix du constructeur.

### 6.1 Connexion

- Un seul compte. Le mot de passe n'est pas stocké en clair : variable d'environnement
  `LOGIN_PASSWORD_HASH` (argon2id), générée par Kevin avec un script fourni
  (`npm run hash-password`).
- Après connexion : cookie de session signé, `HttpOnly`, `Secure`, `SameSite=Lax`, durée
  **30 jours** glissante (renouvelée à chaque visite), pour que Chrome n'ait pas à redemander le
  mot de passe à chaque ouverture. Sessions stockées en base pour pouvoir toutes les révoquer
  (bouton « Déconnecter partout »).
- **Case « Ordinateur partagé »** sur le formulaire (choix du concepteur, pour les PC de l'école) :
  cookie de session de navigateur (perdu à la fermeture), session serveur de 12 h max, aucune
  donnée gardée dans le navigateur. Plus généralement, **aucune donnée agents / VPS n'est
  stockée côté navigateur** (pas de service worker ni d'IndexedDB) : la rapidité d'affichage
  vient d'un serveur qui renvoie l'état complet en une seule requête au chargement. La
  déconnexion efface la session serveur.
- Limitation des tentatives : 5 échecs par IP sur 15 min → 429 (même logique que CyberLab, IP
  lue dans `X-Real-IP` posé par Traefik).
- Tout sauf `/login`, `/api/login`, `/api/health` et `/api/events` exige la session.
- En-têtes de sécurité : CSP stricte (`default-src 'self'`, images des flux RSS autorisées si on
  les affiche — v1 : pas d'images de flux), `X-Frame-Options: DENY`, `Referrer-Policy:
  no-referrer`, HSTS.

### 6.2 Activité des agents (le cœur)

**Côté Mac.** Un script `hooks/webhome-hook.sh` (+ `hooks/install.sh` qui l'ajoute à
`~/.claude/settings.json` sans écraser les hooks existants). Il est appelé par Claude Code sur
les événements : `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`,
`Notification`, `Stop`, `SubagentStop`, `SessionEnd`.

Règles impératives du script :

- Il **ne bloque jamais** l'agent : il lit le JSON sur stdin, lance l'envoi en arrière-plan
  (`curl --max-time 3 … &`) et sort immédiatement avec le code 0, même si le réseau est coupé.
  Il n'écrit rien sur stdout (sinon Claude Code pourrait l'interpréter).
- Il **réduit** les données avant envoi (on n'envoie jamais le contenu des fichiers ni les
  réponses d'outils) :

| Champ envoyé | Source |
|---|---|
| `session_id`, `event`, `ts` | hook |
| `project` | nom du dossier de `cwd` ; `cwd` complet aussi (pour regrouper) |
| `branch` | `git -C "$cwd" branch --show-current` si c'est un dépôt (au `SessionStart` et au `UserPromptSubmit` seulement) |
| `prompt` | `UserPromptSubmit` : 200 premiers caractères, première ligne mise en avant |
| `tool` | `PreToolUse` / `PostToolUse` : nom de l'outil |
| `target` | cible courte : chemin de fichier relatif au projet (Read/Edit/Write), 80 premiers caractères de la commande (Bash), motif (Grep/Glob), hôte (WebFetch) ; sinon vide |
| `message`, `notification_type` | `Notification` : texte et type de la notification (`permission_prompt`, `elicitation_dialog`, `idle_prompt`…, noms à vérifier dans la doc des hooks Claude Code au moment de construire) |

- **Masquage des secrets** (choix du concepteur) : avant envoi, le script remplace par `[masqué]`
  tout ce qui ressemble à un secret dans `prompt` et `target` (motifs `sk-…`, `ghp_…`,
  `github_pat_…`, `AKIA…`, `Bearer …`, `password=…`, `token=…`, longues chaînes hexadécimales ou
  base64 de plus de 32 caractères).

- Jeton : lu dans `~/.config/webhome/token` (droits 600), créé par Kevin. URL lue dans
  `~/.config/webhome/url`.
- Dépendances : `jq` et `curl` (présents ou installables via Homebrew sur macOS).

**Côté serveur.** `POST /api/events` : `Authorization: Bearer <AGENT_TOKEN>` (comparaison à
temps constant), corps JSON ≤ 8 Ko, validé par schéma (zod), un ou plusieurs événements par
requête. L'événement est enregistré puis **diffusé** aux pages ouvertes par SSE
(`GET /api/stream`, réservé aux sessions connectées, ping toutes les 25 s pour que Traefik ne
coupe pas la connexion ; reconnexion automatique côté navigateur avec reprise par
`Last-Event-ID`).

**État d'une session agent**, calculé à partir des événements :

| État | Règle | Affichage |
|---|---|---|
| `working` | dernier événement = `UserPromptSubmit` / `PreToolUse` / `PostToolUse` | pastille verte qui pulse |
| `waiting` | dernier événement = `Notification` de type demande d'autorisation ou question (`permission_prompt`, `elicitation_dialog`) : l'agent est **bloqué en pleine tâche** (un `idle_prompt` reçu pendant l'attente ne change rien) ; sans nouvel événement d'état pendant 60 min, repasse `idle` (session sans doute tuée pendant la question) | pastille orange fixe + message : « attend ta réponse » |
| `idle` | dernier événement = `Stop`, ou `Notification` de type `idle_prompt` (le rappel « Claude attend ton message » envoyé ~60 s après chaque fin de tour), ou rien depuis 10 min : c'est **à toi de jouer**, mais rien n'est bloqué | pastille bleue atténuée |
| `ended` | `SessionEnd`, ou rien depuis 2 h | n'est plus affichée |

**Rétention** : l'interface n'a besoin que des sessions en cours ; les événements sont gardés
**48 h** (utile pour déboguer), puis purgés. Moins de données gardées = moins à protéger.

### 6.3 État du VPS et des sites

- **Sites** : lus dans Uptime Kuma via son endpoint Prometheus `/metrics` (clé API Kuma créée
  par Kevin dans Kuma → Paramètres → Clés API, passée en `KUMA_API_KEY`). On en tire, par sonde :
  en ligne / hors ligne, temps de réponse, jours restants du certificat. Rafraîchi toutes les
  30 s. Si Kuma est injoignable, la barre l'indique (« état inconnu ») au lieu de tout passer
  au rouge.
- **VPS** : le conteneur lit `/proc/loadavg`, `/proc/stat` (CPU % par différence), `/proc/meminfo`,
  `/proc/uptime` (ce sont les valeurs de l'hôte, Docker ne les isole pas) et `statfs` sur
  `/app/data` (même disque que l'hôte). Toutes les 10 s, historique de 1 h en mémoire pour
  de petites courbes (sparklines).
- **Liste des sites et liens** : fichier `config/links.json` dans le dépôt (pas de secret). v1 :

| Groupe | Lien | Sonde Kuma |
|---|---|---|
| Mes sites | Portfolio — kevinjovene.fr | oui |
| | CyberLab — cyberlab.kevinjovene.fr | à ajouter dans Kuma (en attente côté Kevin) |
| | Recettes (Mealie) — recettes.kevinjovene.fr | oui |
| Admin (VPN) | Coolify, n8n, Uptime Kuma, wg-easy | oui (sauf wg-easy) |
| Outils | GitHub (KJovene), Claude, OVH console | non |

Les liens d'admin portent un petit badge « VPN ».

### 6.4 Veille

- Une tâche récupère les flux RSS/Atom toutes les **15 min** (en série, `User-Agent` générique,
  délai 10 s par flux, respect de `ETag` / `Last-Modified`), les normalise
  (titre, lien, source, date) et les met en cache en base. Un flux en erreur garde ses derniers
  articles et affiche une petite icône d'avertissement sur sa source.
- Les sources sont dans `config/feeds.json`. Flux vérifiés le 2026-12-17 (BWF, Badminton
  Planet, Badminton Europe, L'Équipe et FFBaD n'ont pas de flux utilisable : vide, 403 ou
  absent ; remplacés par des recherches Google Actualités) :

| Colonne (couleur) | Sources |
|---|---|
| Badminton (vert) | Badzine, Google Actualités « badminton » (FR), Google News « badminton BWF » (EN) |
| Dev web (bleu) | Smashing Magazine, CSS-Tricks, web.dev, Chrome for Developers, Hacker News (≥ 150 points via hnrss.org), Korben |
| Cyber (mauve) | CERT-FR (alertes + avis), The Hacker News, BleepingComputer, Zataz |

- Affichage : les 8 derniers titres par colonne, toutes sources mélangées par date, avec le
  nom de la source et l'âge (« il y a 2 h »). Les articles de moins de 6 h ont un petit point
  de couleur « nouveau ». Clic = ouvre l'article dans un nouvel onglet.

## 7. La page

Un seul écran, grille sans défilement à partir de 1440×900. La page a **deux dispositions**,
selon qu'un agent travaille ou non (décision de Kevin : on ne montre que les agents en cours,
sinon rien, et le panneau agents passe au premier plan quand il y en a).

**Avec des agents en cours** : le panneau agents prend la moitié haute.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ▍kevin@hub  mer. 17 déc. 14:32:07   ● portfolio ● cyberlab ● recettes   VPS cpu 12% ▁▂▁ ram 41% disk 31% │
├──────────────────────────────────────────────┬───────────────────────────────┤
│ AGENTS CLAUDE                    2 en cours  │ FIL D'ACTIVITÉ                │
│ ┌──────────────────┐ ┌──────────────────┐    │ 14:32 WebHome  Edit  App.tsx  │
│ │● WebHome  design │ │◐ CyberLab main   │    │ 14:31 WebHome  Bash  npm test │
│ │ « écrire le …»   │ │ attend ta réponse│    │ 14:30 CyberLab autorisation   │
│ │ Edit · App.tsx   │ │ 12 min           │    │ …                             │
│ │ 4 min · 37 outils│ │                  │    │                               │
│ └──────────────────┘ └──────────────────┘    │                               │
├───────────────────┬──────────────────────────┴───┬───────────────────────────┤
│ BADMINTON         │ DEV WEB                      │ CYBER                     │
│ • titre…  BWF 2h  │ • titre…  Smashing 1h        │ • titre…  CERT-FR 30min   │
├───────────────────┴──────────────────────────────┴───────────────────────────┤
│ [Portfolio] [CyberLab] [Recettes]   [Coolify ᵛᵖⁿ] [n8n ᵛᵖⁿ] [Kuma ᵛᵖⁿ]   [GitHub] … │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Sans agent en cours** : pas de panneau agents ni de fil d'activité, seulement une ligne
discrète « aucun agent en cours » dans l'en-tête ; la veille prend toute la hauteur (plus de
titres par colonne, ~14).

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ▍kevin@hub  mer. 17 déc. 14:32:07   ○ aucun agent   ● portfolio ● …   VPS … │
├──────────────────────────┬──────────────────────────┬────────────────────────┤
│ BADMINTON                │ DEV WEB                  │ CYBER                  │
│ • …                      │ • …                      │ • …                    │
│   (≈14 titres)           │                          │                        │
├──────────────────────────┴──────────────────────────┴────────────────────────┤
│ [liens…]                                                                     │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Agents « en cours »** = sessions à l'état `working` ou `waiting` (§6.2). Une session
  `idle` (tour terminé) ou `ended` n'est pas affichée. Pas de liste de projets récents ni
  d'historique dans l'interface.
- Passage d'une disposition à l'autre : transition douce (fondu + glissement de ~300 ms) quand
  le premier agent démarre ou que le dernier s'arrête ; pour éviter que la page saute à chaque
  fin de tour, un agent reste affiché **60 s** après être passé `idle`, en atténué.
- **Carte agent** : projet + branche, première ligne de la dernière demande, dernier outil et
  sa cible, durée de la session, nombre d'appels d'outils.
- **Fil d'activité** : les 50 derniers événements des sessions en cours, les nouveaux en haut.
- **Titre de l'onglet** : « ● 2 agents » quand des agents travaillent, « ◐ 1 attend » quand
  un agent attend une réponse : visible même quand la page n'est pas au premier plan.
- Hors connexion du serveur (SSE coupé) : bandeau discret « reconnexion… », les données
  restent affichées.

### 7.1 Panneau latéral et rubriques (ajout du 2026-12-18, décision de Kevin)

Un panneau latéral fixe, à gauche, donne accès à quatre entrées :

| Entrée | Adresse | Contenu |
|---|---|---|
| Vue d'ensemble (ouverte par défaut) | `/` | Le tableau décrit ci-dessus, inchangé : tout d'un coup d'œil, deux dispositions selon les agents |
| Veille | `/veille` | Badminton, Dev web et Cyber en trois colonnes pleine hauteur, jusqu'à 30 titres chacune |
| Agents | `/agents` | Les agents en cours en grandes cartes + le fil d'activité complet (50 lignes visibles) ; « aucun agent en cours » sinon |
| VPS | `/vps` | État du serveur en grand (CPU, RAM, disque, charge, durée de fonctionnement, courbes sur 1 h), chaque site avec son état, son temps de réponse et les jours restants de son certificat, et tous les liens d'accès (sites, admin VPN, outils) |

- Le panneau montre en haut la marque (`▍kevin@hub`), puis les entrées avec une icône et un
  badge discret : Agents = nombre en cours, vert qui pulse lentement si un agent travaille,
  orange si un agent attend ; VPS = rouge si un site est hors ligne, gris si l'état est
  inconnu ; Veille = nombre de titres « nouveaux » (moins de 6 h).
- L'en-tête (horloge, résumé agents, barre d'état) reste visible en haut de toutes les pages.
- Navigation sans rechargement (adresses réelles, retour arrière du navigateur qui marche) ;
  le flux en direct reste le même pour toutes les pages.
- Le panneau est étroit (≈ 200 px, icônes + libellés) ; en dessous de 900 px de large il se
  replie en icônes seules, et sur mobile il devient une barre d'onglets en bas.
- Mêmes règles qu'ailleurs : aucune défilement de page sur ordinateur pour la vue d'ensemble
  (les pages détaillées peuvent défiler à l'intérieur de leurs panneaux), peu d'animations.

### Direction visuelle

- Fond noir profond (`#05070a`), panneaux à peine plus clairs (`#0b0f14`) avec bordure fine
  (`#18202a`), coins légèrement arrondis.
- Accents : bleu électrique / cyan (dev web, liens, état idle), vert néon (badminton, en ligne,
  agent actif), mauve (cyber), orange (attente, avertissement), rouge (hors ligne).
- Typographie : une police monospace (ex. JetBrains Mono) pour les données, heures, chemins et
  titres de panneaux façon terminal ; une sans-serif lisible pour les titres d'articles. Polices
  servies par l'application (pas de CDN, CSP stricte).
- Mouvement, **peu et utile** : pulsation lente des agents actifs, apparition en fondu des
  nouvelles lignes du fil, secondes de l'horloge, très légère grille/lueur de fond statique.
  Rien d'autre. `prefers-reduced-motion` coupe toutes les animations.
- Le constructeur affine le rendu (skill `frontend-design`) et montre des captures à Kevin
  avant de déployer.

## 8. Déploiement et exploitation

- **Domaine : `hub.kevinjovene.fr`** (choix du concepteur). Raison : `home.kevinjovene.fr` est
  pris par Homepage, il est dans la règle `vpn-only` **et** dans `/etc/hosts` du Mac (pointé vers
  10.8.0.1, donc injoignable VPN coupé). Le joker DNS `*` couvre le nouveau sous-domaine sans
  modifier la zone. Homepage pourra être retiré ensuite (tâche séparée, sur accord de Kevin).
- Coolify : projet « Mes apps », application depuis `KJovene/WebHome`, build `Dockerfile`, port
  conteneur exposé sans mapping, volume `/app/data`, healthcheck sur `/api/health`. Variables
  **runtime seulement** : `SESSION_SECRET`, `LOGIN_PASSWORD_HASH`, `AGENT_TOKEN`, `KUMA_URL`,
  `KUMA_API_KEY`, `PUBLIC_URL`. Webhook GitHub → Coolify pour le déploiement auto sur `main`.
- **Ne pas** l'ajouter à la règle `vpn-only`.
- Sauvegarde : comme CyberLab, script cron nocturne qui fait une copie SQLite cohérente dans
  `/app/data/backups` (7 gardées). Les données sont reconstruisibles (cache RSS, événements
  agents) : la perte serait gênante, pas grave.
- Sonde Uptime Kuma sur `https://hub.kevinjovene.fr/api/health` + notification Discord.
- Ressources visées : < 150 Mo de RAM, CPU négligeable au repos.
- Journal du VPS (`~/.claude/skills/ovh-vps/JOURNAL.md`) mis à jour à la mise en ligne.
- Un `docs/DEPLOIEMENT.md` dans le dépôt, sur le modèle de celui de CyberLab.
- Les modèles à copier (limitation des connexions, script de sauvegarde, `DEPLOIEMENT.md`,
  `Dockerfile`) sont dans le dépôt CyberLab : `~/Desktop/Projets/CyberLab`.
- `install.sh` doit **ajouter** les hooks WebHome à `~/.claude/settings.json` sans toucher aux
  hooks déjà présents (il y en a d'autres outils), avec une sauvegarde du fichier avant
  modification.

## 9. Tests

- Unitaires (Vitest) : validation et réduction des événements, calcul de l'état d'une session,
  parsing RSS/Atom (fichiers d'exemple), parsing `/metrics` de Kuma, calcul CPU, auth (hash,
  cookie, limitation des tentatives), calcul « en cours / pas en cours » et délai de 60 s
  avant de retirer un agent.
- Intégration : `POST /api/events` sans jeton → 401, avec jeton → diffusé sur le SSE d'une
  session connectée ; `/api/stream` sans cookie → 401.
- Script de hook : testé avec des JSON d'exemple sur stdin ; vérifie qu'il sort en < 100 ms
  même quand l'URL ne répond pas.
- Vérification visuelle dans le navigateur à 1440×900, 1920×1080 et en mobile.

## 10. Laissé au constructeur

Structure exacte du dépôt, bibliothèques secondaires (parser RSS, zod, etc.), schéma SQLite,
détails visuels fins dans la direction du §7, découpage en composants, format exact des
messages SSE, mise en cache côté navigateur.

## 11. Choix du concepteur à vérifier par Kevin

- Pile : Hono + React/Vite + SQLite + Vitest.
- Domaine `hub.kevinjovene.fr` plutôt que `home`.
- Sources de veille du §6.4.
- Ce que les hooks envoient (§6.2) : 200 premiers caractères de chaque demande, chemins de
  fichiers, début des commandes.
- Session de 30 jours.
- Masquage automatique des secrets dans ce que les hooks envoient.
- Case « Ordinateur partagé » à la connexion, et aucune donnée stockée côté navigateur.
- Un agent reste affiché 60 s après la fin de son tour, pour éviter que la page saute.
- Événements gardés 48 h côté serveur.
