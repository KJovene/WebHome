# Mettre WebHome en ligne (Docker + Coolify)

WebHome (`https://hub.kevinjovene.fr`) se déploie sur le VPS OVH avec Coolify, à partir du `Dockerfile`
du dépôt, comme CyberLab. Rien n'est déployé automatiquement : chaque étape est une action que tu fais
toi-même.

## Ce que contient le kit

| Fichier | Rôle |
|---|---|
| `Dockerfile` | Image en trois étapes (dépendances de production, build, exécution) : Node 24 (Debian slim), front Vite dans `dist/web`, serveur compilé dans `dist/server` (pas de `tsx` à l'exécution), `config/` copié à côté, utilisateur non privilégié `node`, base SQLite dans `/app/data`, contrôle de santé sur `/api/health`, port 3000. |
| `.dockerignore` | Garde hors de l'image les secrets, la base locale, `node_modules`, `docs/` et l'historique git. |
| `ops/webhome-backup.sh` | Sauvegarde en ligne de la base (7 copies gardées), à lancer sur le VPS. |
| `hooks/install.sh` | Installe le hook Claude Code sur une machine (Mac, Windows, Linux/WSL). |

L'image est **configurée au démarrage** : aucune variable n'est lue pendant le build. Le serveur refuse
de démarrer (message `Missing env: …` ou `Invalid LOGIN_PASSWORD_HASH …`, code 1) si une variable
obligatoire manque ou si le hash n'est pas un hash `argon2id`.

## Variables d'environnement

| Variable | Obligatoire | Comment l'obtenir |
|---|---|---|
| `SESSION_SECRET` | oui | `openssl rand -hex 32`. Le changer déconnecte tout le monde. |
| `LOGIN_PASSWORD_HASH` | oui | Sur ton Mac, dans le dépôt : `npm run hash-password` (le mot de passe est demandé sans écho), qui affiche un hash `$argon2id$v=19$…`. **Voir l'avertissement sur `$` ci-dessous.** |
| `AGENT_TOKEN` | oui | `openssl rand -hex 32`. Le même jeton sert au hook du Mac (voir plus bas). |
| `PUBLIC_URL` | oui | `https://hub.kevinjovene.fr` : l'adresse exacte du site. Connexion et déconnexion refusent (403) une requête dont l'en-tête `Origin` est un autre site. |
| `KUMA_URL` | non | URL d'Uptime Kuma joignable **depuis le conteneur** (WebHome lit `<KUMA_URL>/metrics`). Sans elle, la barre d'état affiche « état inconnu ». |
| `KUMA_API_KEY` | non | Uptime Kuma → *Paramètres* → *Clés API* → nouvelle clé. |
| `FETCH_DENY` | non (recommandée) | Hôtes et adresses que WebHome ne doit **jamais** télécharger quand il suit une URL venue d'un flux (page d'article, image), séparés par des virgules : `hote.exemple` (exactement), `*.exemple.fr` (le domaine et tous ses sous-domaines) ou une adresse IP. Le domaine parent de `PUBLIC_URL` (`*.kevinjovene.fr`) est **toujours** refusé, sans rien régler, car les services réservés au VPN (Coolify, n8n, Uptime Kuma…) acceptent l'adresse sous laquelle les conteneurs appellent les noms publics. Valeur recommandée : les adresses publiques du VPS, `51.91.206.163,2001:41d0:304:300::3a66`. Une entrée mal formée empêche le démarrage. |
| `DATA_DIR`, `PORT` | non | Déjà réglés par l'image (`/app/data`, `3000`) : ne les change pas. |

Ce sont des variables d'**exécution seulement** : dans Coolify, laisse décochée l'option *Build Variable*
(ou coche *Available at Runtime* et décoche *Available at Buildtime*). L'image n'en a pas besoin pour se
construire, et un secret disponible au build risquerait de finir dans les couches de l'image.

### Attention aux `$` du hash

Un hash argon2id contient des `$` (`$argon2id$v=19$m=19456,t=2,p=1$…`). Les outils qui font de
l'interpolation de variables (Docker Compose, certains réglages de Coolify) lisent `$argon2id` ou
`$v` comme des noms de variables et les **remplacent par du vide** : le hash arrive tronqué et plus
aucun mot de passe ne passe. WebHome détecte le cas à l'exécution (il refuse de démarrer si la valeur ne
commence pas par `$argon2id$`), mais une corruption plus en aval peut subsister, donc vérifie toujours.

Dans Coolify (les intitulés varient selon la version) :

1. Colle le hash tel quel dans la variable `LOGIN_PASSWORD_HASH`, et **coche « Is Literal? »** si l'option
   existe (elle désactive l'interpolation de cette variable).
2. Si ta version n'a pas cette option, double chaque `$` (`$$argon2id$$v=19$$…`) : Docker Compose lit `$$`
   comme un `$` littéral. Ne le fais que si la vérification ci-dessous montre un hash tronqué ; avec
   l'option « literal » active, doubler les `$` produirait au contraire un hash faux.
3. **Vérifie ce que voit le conteneur**, après le déploiement, sur le VPS :
   ```bash
   docker exec $(docker ps -qf name=^<uuid> | head -1) printenv LOGIN_PASSWORD_HASH
   ```
   La sortie doit être **identique, caractère pour caractère**, au hash affiché par `npm run hash-password`
   (même longueur : une centaine de caractères, commençant par `$argon2id$v=19$m=19456,t=2,p=1$`).
   Ne colle pas cette sortie dans un message ou un ticket : c'est un secret.

Les autres secrets (`openssl rand -hex 32`) ne contiennent pas de `$` : aucun souci.

## Déployer avec Coolify

1. **Créer l'application.** Dans ton projet Coolify : *+ New* → *Private Repository (with GitHub App)*
   (ou *Public Repository*), dépôt `KJovene/WebHome`, branche `main`.
2. **Choisir le Dockerfile.** *Build Pack* : **Dockerfile** (emplacement `/Dockerfile`, contexte à la
   racine). *Ports Exposes* : **3000**. Laisse **vide** le champ *Ports Mappings* : publier le port sur
   le serveur permettrait de joindre l'application sans passer par Traefik, donc de choisir soi-même
   l'en-tête `X-Real-IP` et de contourner la limitation des tentatives de connexion.
3. **Domaine et HTTPS.** Dans *Domains* : `https://hub.kevinjovene.fr` (avec `https://`). L'enregistrement
   DNS `A` du sous-domaine doit déjà pointer vers le VPS. Traefik demande le certificat Let's Encrypt
   tout seul. **N'ajoute pas l'application à la règle Traefik `vpn-only`** : la page doit rester
   joignable depuis n'importe quelle machine, protégée par son mot de passe.
4. **Variables d'environnement.** Ajoute les variables du tableau ci-dessus (en suivant l'avertissement
   sur `$`).
5. **Volume persistant.** *Persistent Storage* → *+ Add* → *Volume*, nom `webhome-data`, destination
   **`/app/data`**. Sans lui, chaque redéploiement efface les sessions de connexion et l'historique des
   agents.
6. **Contrôle de santé : laisse celui de Coolify désactivé.** Il lance `curl` ou `wget` dans le
   conteneur, absents de l'image (Debian slim) : il échouerait toujours. L'image déclare son propre
   `HEALTHCHECK` Docker (`node` interroge `/api/health`) ; Docker et Coolify affichent `healthy` /
   `unhealthy` et Traefik n'envoie le trafic qu'à un conteneur `healthy`.
7. **Déployer.** *Deploy*, puis suis les journaux : un démarrage réussi affiche
   `WebHome listening on :3000`. La ligne `Kuma poll failed: no Kuma URL configured` est normale tant que
   `KUMA_URL` n'est pas renseignée.
8. **Déploiement automatique.** Dans Coolify, onglet *Webhooks* de l'application, copie l'URL « GitHub »
   et le secret ; dans GitHub (*Settings* → *Webhooks* → *Add webhook* du dépôt) : cette URL, type
   `application/json`, événement *push* uniquement, même secret. Chaque `push` sur `main` redéploie.
9. **Surveillance.** Dans Uptime Kuma, ajoute un moniteur HTTP sur `https://hub.kevinjovene.fr/api/health`
   (réponse attendue `{"ok":true}`). Le nom du moniteur doit correspondre au champ `monitor` du lien
   concerné dans `config/links.json` pour que le point d'état s'affiche.

## Vérifications après la mise en ligne

1. **Page de connexion depuis l'extérieur du VPN** (4G, autre réseau) : `https://hub.kevinjovene.fr`
   affiche le formulaire, certificat valide, et la connexion fonctionne.
2. **Les données exigent une session** :
   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://hub.kevinjovene.fr/api/state    # 401
   curl -s https://hub.kevinjovene.fr/api/health                                     # {"ok":true}
   ```
3. **En-têtes de sécurité** :
   ```bash
   curl -sI https://hub.kevinjovene.fr/ | grep -iE 'content-security-policy|x-frame-options|referrer-policy|x-content-type-options|strict-transport-security'
   ```
   Les cinq doivent apparaître (CSP `default-src 'self'; …`, `X-Frame-Options: DENY`,
   `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security: max-age=31536000`).
4. **Aucun port de l'application publié sur le serveur**, sur le VPS :
   ```bash
   sudo ss -ltnp | grep -E ':3000\b' || echo "3000 non publié (bon)"
   ```
   Seuls Traefik (80/443) et SSH doivent écouter à l'extérieur ; `curl -m 5 http://<IP du VPS>:3000/api/health`
   doit échouer.
5. **La limitation des tentatives ne se contourne pas** : WebHome lit l'IP dans `X-Real-IP`, que Traefik
   remplace par l'adresse réelle du client. Depuis ta machine, six connexions ratées en annonçant à
   chaque fois une IP différente :
   ```bash
   for i in 1 2 3 4 5 6; do
     curl -s -o /dev/null -w '%{http_code} ' -X POST https://hub.kevinjovene.fr/api/login \
       -H 'Content-Type: application/json' -H "X-Real-IP: 203.0.113.$i" \
       --data '{"password":"mauvais-mot-de-passe"}'
   done; echo
   ```
   Attendu : `401 401 401 401 401 429` (5 échecs par IP réelle en 15 minutes, puis blocage).
   `401` six fois signifie que l'en-tête envoyé par le client est cru : vérifie que *Ports Mappings* est
   vide et que le site passe bien par Traefik. Le blocage dure 15 minutes pour **ton** IP : attends ou
   redémarre l'application (la limite est en mémoire) avant de te reconnecter.
6. **Mémoire** : `docker stats --no-stream $(docker ps -qf name=^<uuid>)` doit afficher moins de
   **150 Mo** au repos.
7. **Le hash est intact** : voir « Attention aux `$` du hash », point 3.

## Brancher le hook Claude Code (sur le Mac)

Le hook envoie en tâche de fond (sans jamais ralentir Claude Code) les événements des sessions vers
`/api/events`. Depuis une copie du dépôt sur le Mac :

```bash
hooks/install.sh https://hub.kevinjovene.fr
```

Le script copie le hook dans `~/.claude/hooks/`, ajoute ses entrées à `~/.claude/settings.json` (une
sauvegarde est faite, tes autres hooks sont conservés) et enregistre l'URL. Il reste à écrire le jeton, à
faire toi-même : copie la valeur de `AGENT_TOKEN` (Coolify → variables) dans le presse-papiers, puis

```bash
pbpaste > ~/.config/webhome/token && chmod 600 ~/.config/webhome/token
```

Lance ensuite une session Claude Code : elle doit apparaître dans le panneau des agents de la page.

### Sur une autre machine (PC fixe Windows)

Le hook s'installe **une fois par machine** : chacune envoie ses propres sessions, avec le même
`AGENT_TOKEN`. Sous Windows, il lui faut Git Bash (Git for Windows) et `jq` ; dans PowerShell :

```powershell
winget install Git.Git
winget install jqlang.jq
```

Puis, dans **Git Bash** ouvert après ces installations :

```bash
git clone -b dev https://github.com/KJovene/WebHome.git && cd WebHome
hooks/install.sh https://hub.kevinjovene.fr
```

Copie `AGENT_TOKEN` dans le presse-papiers, puis :

```bash
cat /dev/clipboard > ~/.config/webhome/token && chmod 600 ~/.config/webhome/token
```

Redémarre Claude Code. Si Claude Code tourne dans WSL, fais l'installation **dans WSL**
(`sudo apt install jq curl git`) : WSL a son propre `~/.claude`.

## Page de démarrage de Chrome

*Paramètres* → *Au démarrage* → *Ouvrir une page ou un ensemble de pages spécifiques* → *Ajouter une
page* → `https://hub.kevinjovene.fr`. Pense à enregistrer le mot de passe dans le gestionnaire de Chrome
(ou choisis « Ordinateur partagé » sur une machine qui n'est pas la tienne).

## Sauvegarder la base

Toutes les données (sessions de connexion, historique des agents sur 48 h, articles) sont dans un seul
fichier SQLite, `/app/data/webhome.db`, en mode WAL : pas de `cp` à chaud, utilise la sauvegarde en
ligne de SQLite. Le script `ops/webhome-backup.sh` l'automatise : il retrouve le conteneur par le préfixe
de l'**uuid de l'application Coolify** (visible dans l'URL de l'application dans Coolify, ou en tête du
nom du conteneur dans `docker ps`), écrit `/app/data/backups/webhome-AAAA-MM-JJ.db` dans le volume et
ne garde que les 7 plus récentes.

Sur le VPS, une fois :

```bash
sudo install -m 755 ops/webhome-backup.sh /usr/local/sbin/webhome-backup.sh      # depuis une copie du dépôt
sudo crontab -e
# toutes les nuits à 03:30 (UUID = uuid Coolify de WebHome) :
30 3 * * * WEBHOME_UUID=<uuid> /usr/local/sbin/webhome-backup.sh >> /var/log/webhome-backup.log 2>&1
```

Essai à la main : `sudo WEBHOME_UUID=<uuid> /usr/local/sbin/webhome-backup.sh` (le script accepte aussi
l'uuid en argument). Les copies sont **dans le volume, donc sur le même disque** : récupère-les
régulièrement hors du serveur (`docker cp <conteneur>:/app/data/backups/webhome-AAAA-MM-JJ.db .`).

**Restaurer** : arrête l'application dans Coolify, puis sur le VPS (volume sous
`/var/lib/docker/volumes/<volume>/_data/`) :

```bash
cd /var/lib/docker/volumes/<volume>/_data/
rm -f webhome.db-wal webhome.db-shm
cp backups/webhome-AAAA-MM-JJ.db webhome.db
chown 1000:1000 webhome.db      # 1000 = utilisateur `node` de l'image
```

puis redémarre l'application. Sans le `chown`, SQLite ouvre la base en lecture seule.

## Cache d'images et accès réseau sortant

Les images des articles de la veille sont relayées par le serveur et gardées dans `/app/data/media` :
un cache de **300 Mo au plus**, purgé automatiquement (fichiers de plus de 7 jours, puis les plus
anciens au-delà du plafond). Il se reconstruit tout seul : **inutile de le sauvegarder**. Le conteneur
doit pouvoir **sortir en HTTP/HTTPS (ports 80 et 443)**, pour lire les flux et télécharger les images ;
sans cela la veille reste vide, ou sans vignettes.

## Mettre à jour et revenir en arrière

Un `push` sur `main` redéploie (webhook). Coolify démarre le nouveau conteneur avant d'arrêter l'ancien,
tous deux sur le même volume pendant quelques secondes : sans danger pour WebHome (sessions et
événements seulement). Pour revenir en arrière : onglet *Deployments* → un déploiement réussi →
*Rollback*.

## Points connus

- **Une seule instance** : SQLite dans un volume, la limitation des tentatives de connexion est en
  mémoire et repart de zéro à chaque redémarrage.
- **Architecture** : `better-sqlite3` et `@node-rs/argon2` utilisent leurs binaires précompilés pour
  Linux glibc x64/arm64 ; l'image ne contient que ceux de l'architecture sur laquelle elle est
  construite (construis-la sur la même architecture que le serveur ; le VPS est en x86_64).
- **Essai local** : en production les cookies sont `Secure` ; Chrome et Firefox les acceptent sur
  `http://localhost`, pas Safari.
