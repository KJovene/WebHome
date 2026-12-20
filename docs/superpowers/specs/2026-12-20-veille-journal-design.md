# Veille « journal de bord » — design

Date : 2026-12-20 · Statut : brouillon, en attente de validation · Complète
`2026-12-17-webhome-design.md` (§6.4, §7, §7.1).

## 1. Intention

Kevin veut que sa veille ressemble à un journal de bord : voir en dix secondes ce qui compte
aujourd'hui en développement web et en cybersécurité, avec des images et les faits importants mis en
avant, au lieu d'une liste plate de titres. Le badminton sort de la page.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
1. Retirer le badminton partout (flux, colonnes, page Veille, badge, types).
2. Page Veille en « journal du jour » : une **une** de 3 à 5 faits marquants avec grande image, puis
   deux colonnes Web et Cyber avec vignette, titre, chapeau, source, heure, étiquettes.
3. Les faits importants sont choisis par des **règles fixes et explicables** (décision de Kevin :
   pas d'IA sur le tableau de bord).
4. Des images pour (presque) chaque article, sans affaiblir la sécurité de la page.

**Non-objectifs**
- Aucun appel à un modèle d'IA, nulle part dans la chaîne de la veille.
- Pas de lecture de l'article complet dans la page : un clic ouvre l'article d'origine.
- Pas de réglage des règles depuis l'interface (elles vivent dans le code, testées).

**Anti-objectifs**
- La page charge des images ou des scripts directement depuis des sites tiers (fuite d'activité,
  CSP affaiblie).
- Le serveur devient une passerelle qu'un flux piégé peut utiliser pour atteindre le réseau interne
  du VPS (SSRF via une URL d'image).
- Une une remplie de faits banals parce que les règles sont trop larges, ou vide tous les jours.
- La vue d'ensemble se met à défiler.

## 3. Contraintes

- CSP inchangée (`img-src 'self' data:`) : les images passent par le serveur.
- Flux actuels (vérifiés le 2026-12-20) : images fournies par Smashing Magazine (`media:content` /
  `enclosure`), Korben (`enclosure` + `<img>` dans le contenu), The Hacker News et Zataz
  (`media:content`) ; aucune pour CSS-Tricks, web.dev, Chrome for Developers, Hacker News, CERT-FR,
  BleepingComputer. Presque tous ont un résumé (`description`/`summary`/`content:encoded`).
  Hacker News (hnrss) met dans la description « Points: N » et « # Comments: N ».
- Mêmes règles qu'avant : textes non fiables rendus en texte seul, liens http(s) seulement.

## 4. Approches envisagées (choix de l'importance)

| | Approche | Pour | Contre |
|---|---|---|---|
| **A (choisie par Kevin)** | Règles fixes : alertes CERT-FR, mots-clés, sujet repris par plusieurs sources, popularité Hacker News, fraîcheur | Gratuit, instantané, prévisible, explicable, pas d'IA | Plus mécanique, à régler au fil de l'eau |
| B | Claude lit titres et chapeaux et choisit les faits du jour | Plus pertinent, résumés rédigés | Refusé par Kevin (pas d'IA sur le tableau de bord), clé API, coût |

## 5. Données ajoutées par article

Colonnes ajoutées à `feed_items` (migration au démarrage si absentes) :

| Champ | Source |
|---|---|
| `summary` | `description` / `summary` / `content:encoded` → texte brut (balises retirées, entités décodées, espaces repliés), 280 caractères max coupés au mot. Pour Hacker News : vide (la description n'est que des liens), mais `points`/`comments` extraits |
| `image_url` | ordre : `media:content` / `media:thumbnail` (type ou extension image), `enclosure` de type `image/*`, première `<img src>` du contenu ; sinon, plus tard, l'image d'aperçu de l'article (§7) ; http(s) seulement |
| `points`, `comments` | Hacker News uniquement (entiers, sinon null) |
| `image_checked` | l'image d'aperçu de l'article a déjà été cherchée (oui/non) |

## 6. Importance (règles fixes)

Calculée à la volée dans le snapshot (pas stockée), pour les articles des 72 dernières heures.

**Étiquettes** (une ou plusieurs, en français, affichées sur l'article) — détection insensible à la
casse dans titre + chapeau, en français et en anglais :

| Étiquette | Règle | Poids |
|---|---|---|
| « Alerte CERT-FR » | article du flux CERT-FR alertes | 10 |
| « Exploitée » | `zero-day`, `0-day`, `0day`, `activement exploitée`, `actively exploited`, `exploited in the wild`, `exploitée` | 8 |
| « Critique » | `critical`, `critique`, `CVSS 9`, `CVSS 10`, `CVSS: 9.x/10.0`, `RCE`, `remote code execution`, `exécution de code à distance` | 6 |
| « Rançongiciel » | `ransomware`, `rançongiciel` | 5 |
| « Fuite de données » | `data breach`, `breach`, `fuite de données`, `leak`, `fuite` | 5 |
| « CVE-AAAA-NNNN » | identifiant CVE trouvé (le premier, affiché tel quel) | 3 |
| « Avis CERT-FR » | article du flux CERT-FR avis | 2 |
| « Sortie » (web) | `release`, `released`, `sortie`, `disponible`, `launch`, `lance`, `stable`, `vX.Y` / `X.Y` suivi d'un nom connu (Chrome, Firefox, Safari, Node.js, Deno, Bun, React, Vue, Svelte, Angular, TypeScript, Vite, Next.js, Astro, Tailwind) | 4 |
| « Populaire » | Hacker News avec `points` ≥ 300 | 4 (≥ 600 : 6) |
| « N sources » | même sujet repris par N ≥ 2 sources différentes (voir regroupement) | 3 × (N − 1) |

**Regroupement** (« même sujet ») : deux articles de sources différentes sont le même sujet s'ils
partagent un identifiant CVE, ou si l'indice de Jaccard sur leurs mots significatifs du titre
(minuscules, sans accents, sans mots vides FR/EN, mots ≥ 4 lettres) est ≥ 0,5 **et** qu'ils
partagent au moins 3 mots significatifs (ajout du 2026-12-20 : évite de fusionner des titres courts
comme « Release notes »). Deux titres contenant des numéros sans aucun numéro commun, ou des CVE
différentes, ne fusionnent jamais. Un sujet regroupé
s'affiche **une seule fois** (l'article le plus ancien sert de titre principal, les autres sources
sont listées), avec l'étiquette « N sources ».

**Score** = somme des poids × fraîcheur (1 si < 24 h, 0,6 si < 48 h, 0,3 si < 72 h).

**À la une** : les sujets de score ≥ 6, triés par score puis date, au plus 5, au moins 1 de chaque
catégorie si un candidat existe ; s'il y en a moins de 3, compléter avec les meilleurs scores ≥ 3 ;
si aucun, la une n'affiche rien (pas de faux fait marquant). Les articles « importants » (score ≥ 6)
hors une ont un liseré de couleur dans leur colonne.

Les seuils et listes de mots sont des constantes dans un seul fichier, testées avec des titres
réels (fixtures).

### 6.1 Précisions (choix du concepteur après relecture)

- **Portée des étiquettes** : « Alerte/Avis CERT-FR », « Exploitée », « Critique », « Rançongiciel »,
  « Fuite de données » et « CVE » ne s'appliquent qu'à la colonne **Cyber** ; « Sortie » et
  « Populaire » qu'à la colonne **Web** (évite « critical CSS » ou « critical rendering path » à la
  une).
- **Mots entiers** : toutes les règles sont des mots entiers (`\b`), insensibles à la casse et aux
  accents. `leak` couvre `leak|leaks|leaked` ; `breach` seul ne suffit pas, il faut `data breach`
  ou `breach` + (`data|données|records|customers|clients|users`). « Sortie » exige un mot de
  sortie (`release(d)?`, `sortie`, `launch(es|ed)?`, `lance`, `now stable`, `version stable`,
  `est disponible`, `is available`) **ou** un nom de techno connu suivi d'un numéro de version
  (`Chrome 143`, `Node.js 26`, `TypeScript 7.1`…) — `stable` et `disponible` seuls ne comptent pas.
  Les mots de sortie ne comptent que dans le **titre** (un résumé « lance un nouveau MacBook » n'est pas
  une sortie) ; « techno connue + version » reste cherché dans le titre et le résumé.
- **Regroupement** : uniquement **dans une même catégorie**. Il **remplace** le dédoublonnage
  actuel (lien + titre normalisé) : les doublons d'une même source fusionnent aussi, mais seules
  les **sources distinctes** comptent pour « N sources ». « CERT-FR alertes » et « CERT-FR avis »
  comptent comme **une seule source** (« CERT-FR »).
- **Affichage d'un sujet regroupé** : titre et lien de l'article le plus ancien (l'original) ;
  heure affichée = la plus récente du groupe ; image et chapeau = ceux du premier membre (du plus
  ancien au plus récent) qui en a un ; liste des autres sources sous le titre ; étiquettes = union.
- **Qui calcule** : le **serveur** calcule tout (sujets, étiquettes, score, une) ; le client ne fait
  qu'afficher. `/api/state` et le message `news` transportent, par catégorie, la liste des sujets
  triés par date (30 max) et la liste ordonnée de la une (calculée sur tous les sujets des 72 h,
  avant la coupe à 30).
- **Une et colonnes** : sur la page Veille, un sujet de la une n'est **pas répété** dans sa
  colonne ; sur la vue d'ensemble (sans une), les colonnes montrent tout.
- **Articles sans date** : on utilise l'heure de récupération (`fetched_at`) pour la fraîcheur et
  pour les séparateurs « Aujourd'hui / Hier » (les dates futures sont déjà ramenées à l'heure de
  récupération).
- **Premier élément de la vue d'ensemble** : le sujet de meilleur score de moins de 24 h de la
  catégorie (à défaut, le plus récent). Sa ligne avec vignette compte pour **deux** places : 7 sujets
  par colonne avec agents, 13 sans (au lieu de 8 / 14), à revérifier sans défilement.
- **Relais d'images** : servi sous `/api/media/:id` (passe par le proxy de dev et la protection
  par session existants) ; ce chemin seul remplace `Cache-Control: no-store` par `private,
  max-age=604800` (les images d'articles publics ne sont pas sensibles).
- **Lignes déjà en base** : la migration ajoute les colonnes vides ; le prochain rafraîchissement
  remplit chapeau, image et points des articles encore présents dans les flux.

## 7. Images

- **Image d'aperçu de l'article** (pour les articles sans image dans le flux) : pendant le
  rafraîchissement, au plus 15 articles par cycle, les plus récents d'abord, le serveur télécharge
  la page de l'article (http(s), 5 s, 1 Mo max, `User-Agent` générique) et lit `og:image` puis
  `twitter:image` (URL résolue par rapport à la page). Résultat (ou absence) mémorisé
  (`image_checked`) : chaque article n'est cherché qu'une fois.
- **Relais d'images** : la page n'affiche que `/media/<id>` (même origine). `GET /media/:id`
  (session requise) cherche l'article, télécharge l'image une fois, la garde sur disque
  (`DATA_DIR/media/`, 7 jours, purge quotidienne), la sert avec `Cache-Control: private,
  max-age=604800` et le bon `Content-Type`. Refus si : type non image (`image/jpeg|png|webp|gif|
  avif` seulement, vérifié sur l'en-tête **et** la signature des premiers octets), taille > 3 Mo,
  délai > 8 s. SVG refusé (scriptable).
- **Protection SSRF** (pour la page d'article comme pour l'image) : http/https uniquement, ports 80
  et 443, résolution DNS faite par le serveur et refus de toute adresse privée, de bouclage, locale,
  ULA, lien-local, multicast ou métadonnées (127/8, 10/8, 172.16/12, 192.168/16, 169.254/16,
  100.64/10, 0/8, ::1, fc00::/7, fe80::/10…), connexion à l'adresse vérifiée (pas de seconde
  résolution), redirections suivies à la main (3 max) avec la même vérification à chaque saut.
- **Sans image** : vignette générée en CSS (initiales de la source sur fond de la couleur de la
  catégorie), jamais d'image cassée.

## 8. La page

**Veille (`/veille`)** — un journal du jour :

```
┌ À LA UNE ──────────────────────────────────────────────────────────────────┐
│ ┌──────────────┐ ┌───────────┐ ┌───────────┐ ┌───────────┐                  │
│ │  [image]     │ │ [image]   │ │ [image]   │ │ [image]   │                  │
│ │ Alerte CERT  │ │ Exploitée │ │ Sortie    │ │ 3 sources │                  │
│ │ Titre…       │ │ Titre…    │ │ Titre…    │ │ Titre…    │                  │
│ │ chapeau 2 l. │ │ chapeau   │ │ chapeau   │ │ chapeau   │                  │
│ │ CERT-FR · 2h │ │ THN · 4h  │ │ web.dev   │ │ BC + 2    │                  │
│ └──────────────┘ └───────────┘ └───────────┘ └───────────┘                  │
├ WEB ─────────────────────────────┬ CYBER ────────────────────────────────────┤
│ Aujourd'hui                      │ Aujourd'hui                               │
│ [vig] Titre…           Sortie    │▌[vig] Titre…              Critique CVE…   │
│       chapeau sur deux lignes…   │▌      chapeau…                            │
│       Smashing · il y a 2 h      │▌      BleepingComputer · il y a 1 h       │
│ Hier                             │ Hier                                      │
│ …                                │ …                                         │
└──────────────────────────────────┴───────────────────────────────────────────┘
```

- La première carte de la une est plus large (le fait le plus important).
- Colonnes : jusqu'à 30 sujets chacune, séparateurs « Aujourd'hui », « Hier », « Plus ancien »
  (fuseau Europe/Paris), défilement à l'intérieur de la colonne.
- Étiquettes en petites capsules : rouge (Alerte CERT-FR, Exploitée, Critique), orange
  (Rançongiciel, Fuite, CVE), bleu (Sortie), vert (Populaire), gris (N sources, Avis CERT-FR).
- Les images se chargent en différé (`loading="lazy"`), taille réservée (pas de saut de mise en page).

**Vue d'ensemble (`/`)** — deux colonnes Web et Cyber au lieu de trois ; le premier élément de
chaque colonne est le meilleur sujet du jour de la catégorie, avec vignette et étiquettes ; les
suivants restent des lignes compactes avec étiquette éventuelle. Toujours sans défilement à
1440×900 et 1920×1080 (8 lignes avec agents, 14 sans, comme aujourd'hui).

**Panneau latéral** : le badge Veille compte les sujets importants du jour (score ≥ 6, < 24 h) au
lieu des « nouveaux ».

## 9. Laissé au constructeur

Structure exacte des fichiers, nom des fonctions, schéma de migration, découpe des composants,
détails visuels dans la direction existante (skill `frontend-design`), bibliothèque éventuelle pour
lire les métadonnées HTML (sans dépendance native).

## 10. Choix du concepteur à vérifier par Kevin

- Les listes de mots et les poids du §6, et les seuils (une ≥ 6, au plus 5 faits).
- Chercher l'image d'aperçu sur la page de l'article quand le flux n'en donne pas (15 par cycle).
- Le badge Veille = faits importants du jour.
- Les précisions du §6.1 (portée des étiquettes, mots entiers, regroupement par catégorie, CERT-FR
  compté une fois, une non répétée dans les colonnes, 7/13 sujets sur la vue d'ensemble).
