# Architecture — API NestJS (`apps/api`)

L'API Carlys est un **monolithe modulaire** NestJS 11 en TypeScript strict :
une seule application déployable, découpée en modules aux frontières nettes.
Ce document décrit la structure réellement en place à l'Étape 1 (fondation)
et la structure cible vers laquelle les étapes suivantes convergent.

Vue d'ensemble de la plateforme : [overview.md](./overview.md).
Conventions HTTP (enveloppes, pagination, codes d'erreur) :
[`docs/api/README.md`](../api/README.md).

## Arborescence `src/` — état actuel (Étape 1)

```text
apps/api/src
├── main.ts                        # bootstrap : logger, body parser 1 Mo, Swagger, listen
├── app/
│   ├── app.module.ts              # module racine : Pino, Throttler, filtres/intercepteurs globaux
│   └── configure-app.ts           # config HTTP partagée bootstrap ⇄ tests e2e
├── config/
│   ├── env.schema.ts              # schéma Zod des variables d'environnement
│   ├── app-config.module.ts       # ConfigModule global (validate: validateEnv)
│   └── app-config.service.ts      # accès typé à la configuration validée
├── common/
│   ├── filters/
│   │   └── all-exceptions.filter.ts        # → enveloppe { error: … }
│   ├── interceptors/
│   │   └── response-envelope.interceptor.ts # → enveloppe { data, meta, requestId }
│   ├── types/
│   │   └── request-with-id.ts
│   └── utilities/
│       └── with-timeout.ts
├── database/
│   └── prisma/
│       ├── prisma.module.ts       # module global
│       └── prisma.service.ts      # unique point d'accès PrismaClient
├── infrastructure/
│   └── cache/
│       ├── redis.module.ts        # module global
│       └── redis.service.ts       # client ioredis partagé (lazyConnect)
└── modules/
    ├── health/                    # /health, /health/live, /health/ready
    │   ├── health.controller.ts
    │   ├── health.service.ts
    │   └── probes/                # database.probe.ts, redis.probe.ts
    └── metrics/                   # /metrics (prom-client)
        ├── metrics.controller.ts
        ├── metrics.service.ts
        └── metrics-auth.guard.ts  # Bearer METRICS_TOKEN en production
```

Rôle de chaque dossier racine :

| Dossier | Rôle |
| --- | --- |
| `app/` | Assemblage de l'application : module racine et configuration HTTP commune. |
| `config/` | Configuration validée par Zod, exposée uniquement via `AppConfigService` (aucun module ne lit `process.env` directement). |
| `common/` | Transverse HTTP : filtre d'exceptions, intercepteur d'enveloppe, types et utilitaires partagés. |
| `database/` | Accès aux données : `PrismaService` (et, à terme, les repositories transverses). |
| `infrastructure/` | Adaptateurs techniques transverses : `cache/` (Redis), `email/` (SMTP), `presence/`, `storage/` (S3/MinIO, buckets public et privé), `throttling/` (limitation de débit dans Redis). Pas de files de tâches : les travaux de fond sont des commandes `src/cli` lancées par la supervision du serveur. |
| `modules/` | Modules fonctionnels, un par domaine métier — 18 aujourd'hui (`ls apps/api/src/modules \| wc -l`). |

## Les modules livrés

Les modules métier arrivent par **tranches verticales** : chaque étape livre
une fonctionnalité complète, jamais une couche isolée. Les sept étapes de
CLAUDE.md sont faites, et voici ce qu'elles ont laissé — l'état réel, pas une
cible. Cette section a longtemps annoncé l'inverse (« aucun de ces modules
n'existe encore, sauf `health` et `metrics` ») tout en nommant neuf dossiers
qui n'ont jamais été construits sous ce nom, et en en omettant quatre qui
existent ; la liste se relit donc, elle ne se recopie pas :

```bash
ls apps/api/src/modules
```

```text
src/modules/
├── admin/                # Étape 7 — comptes séparés, RBAC par permissions
├── audit/                # Étape 7 — journal append-only
├── auth/                 # Étape 2 — JWT access court + refresh rotatif hashé,
│                         #   Argon2id, sessions par appareil, détection de
│                         #   réutilisation, connexion Apple et Google
├── coach/                # coach conversationnel et propositions de séance
├── community/            # amis, encouragements, défis, signalements
├── exercises/            # Étape 3 — catalogue, seed 30+ exercices, cache Redis
├── health/               # Étape 1 — sonde de vivacité
├── media/                # Étape 3 — dépôt de fichiers via StorageProvider
├── metrics/              # Étape 1 — export Prometheus
├── notifications/        # jetons d'appareil + envoi FCM
│                         #   (docs/product/notifications.md)
├── nutrition/            # profil métabolique, journal alimentaire, aliments
│                         #   CIQUAL, photos de repas (les recettes sont un
│                         #   pack local du mobile, sans API)
├── programs/             # plan multi-semaines, jours reliés aux modèles
├── progress/             # Étape 5 — records, statistiques, mesures corporelles
├── subscriptions/        # Étape 6 — entitlements côté serveur, Stripe web
├── traffic/              # flux en direct de la console : collecte par
│                         #   diagnostics_channel, lots par Redis pub/sub,
│                         #   SSE `/admin/traffic/stream` (ADR 0018)
├── users/                # Étape 2 — profil et compte
├── webhooks/             # Étape 6 — Stripe et RevenueCat, signés et idempotents
├── workout_sessions/     # Étape 4 — synchronisation offline-first idempotente
└── workout_templates/    # Étape 4 — modèles de séance
```

Les domaines restés HORS de cette liste — intégrations santé (pas, sommeil),
coachs humains — n'ont pas de module : ils n'ont pas encore de tranche
verticale. Un domaine sans écran n'a pas d'API dans ce dépôt.

Quelques regroupements méritent d'être dits, parce qu'un lecteur pourrait
chercher un dossier qui n'existe pas : le profil vit dans `users/`, les groupes
musculaires dans `exercises/`, les séries dans `workout_sessions/`, les mesures
corporelles dans `progress/`, les entitlements dans `subscriptions/`, et les
signalements dans `community/`. Un module par DOMAINE, pas par table.

## Structure interne d'un module métier (réelle)

La forme que les modules suivent vraiment : **contrôleur mince → service →
dépôt concret**.

```text
modules/<module>/
├── application/           # services : les cas d'usage, la logique métier
│                          #   (orchestrent domaine + infrastructure)
├── domain/                # règles pures, testées sans Nest ni base
│                          #   (barèmes, calculs, validations)
├── infrastructure/        # dépôts Prisma CONCRETS (`*.repository.ts`),
│                          #   SQL brut isolé (`*.sql.ts`), clients externes
└── presentation/
    └── http/              # contrôleurs, `dto/` (class-validator), présentateurs
```

Ce que ce découpage ne comporte PAS, et qu'on ne doit pas « rétablir » :

- **Pas d'interface de dépôt dans `domain/`** : les services importent et
  reçoivent par injection les classes de dépôt concrètes
  (`account.service.ts` importe `UsersRepository`). Un PORT n'existe que là
  où une implémentation doit se substituer pour de bon : le modèle du coach
  (`coach/domain/coach-model.port.ts`), le stockage privé
  (`infrastructure/storage/private-object-store.ts`), le registre des
  comptes supprimés lu par la commande de purge
  (`users/application/deleted-accounts-purge.ts`).
- **Pas de dossier `infrastructure/persistence/`** : les dépôts sont
  directement sous `infrastructure/`.
- **`domain/` importe les énumérations de `@prisma/client`** (une vingtaine
  de fichiers, par exemple `community/domain/league-ladder.ts` ou
  `programs/domain/generation/`). C'est assumé : les enums Prisma sont des
  types TypeScript sans effet de bord, et les recopier créerait une seconde
  source de vérité. Le domaine n'importe JAMAIS `PrismaClient` ni
  `PrismaService` : il ne lit ni n'écrit la base.
- Pas de sous-dossiers `commands/`, `queries/`, `entities/`,
  `value-objects/` : un module les créera le jour où ils paieront leur
  complexité, pas avant.

Les modules `health` et `metrics` de l'Étape 1 gardent une forme aplatie
(`controller + service`), qui suffit quand il n'y a ni règle métier ni
données propres.

## Règles d'architecture

1. **Les contrôleurs ne contiennent aucune logique métier** : ils valident
   l'entrée (DTO), délèguent au service, retournent le résultat. Jamais
   d'accès Prisma direct depuis un contrôleur.
2. **Prisma n'est accessible que via `PrismaService`** (`src/database/prisma`),
   et uniquement depuis les dépôts de `infrastructure/` du module (les
   commandes `src/cli`, hors de Nest, ouvrent leur propre `PrismaClient`).
   Un service qui a besoin d'une transaction la reçoit d'un dépôt, jamais en
   appelant Prisma lui-même. Les écarts, à relire avec la commande qui les
   rend (elle voit `PrismaService` ET `PrismaClient`, la seconde forme
   échappait à la première) :

   ```bash
   grep -rlnE 'PrismaService|PrismaClient' apps/api/src/modules/*/application \
     | grep -v '\.spec\.ts$'
   ```

   - **À résorber** : `progress/application/progress.service.ts` lit encore
     `exercise` par `PrismaService`, au cœur d'un service Nest.
   - **Exceptions assumées** : les synchronisations de référentiels, des
     fonctions qui reçoivent un `PrismaClient` NU en paramètre et écrivent
     en base, parce qu'elles servent hors de Nest, aux commandes `src/cli`
     et au seed (`prisma/seed.ts`), qui ouvrent leur propre client :
     `admin/application/admin-rbac.ts` (`syncAdminRbac` : seed,
     `admin-bootstrap`), `exercises/application/catalog-sync.ts`
     (`syncCatalog` : seed, `catalog-seed`),
     `subscriptions/application/subscription-catalog-sync.ts`
     (`syncSubscriptionCatalog` : seed, `subscription-catalog`),
     `media/application/catalog-media-sync.ts` et
     `media/application/catalog-media-sweep.ts` (`syncExerciseMedia`,
     `sweepSupersededSeedMedia` : `catalog-seed`). Le seed et la commande
     rejouent ainsi le MÊME code ; leur place naturelle serait
     `infrastructure/`, et un nouveau venu de ce genre y va.
   - `workout_templates/application/workout-templates.service.ts` n'importe
     de Prisma que des TYPES (`Prisma.…CreateManyInput`) et la classe
     d'erreur `PrismaClientKnownRequestError` : il ne touche pas la base, la
     commande le rend pourtant, c'est attendu.
3. **Le domaine ne touche jamais la base** : `domain/` peut importer les
   énumérations et les types de `@prisma/client`, jamais `PrismaClient` ni
   `PrismaService`. Les dépôts sont des classes concrètes ; une interface
   (port) n'est écrite que pour une implémentation réellement substituable
   (modèle du coach, stockage, commande de purge).
4. **Transactions courtes** : une transaction Prisma englobe le strict
   nécessaire (écritures cohérentes), jamais d'appel réseau externe (HTTP,
   e-mail, stockage) à l'intérieur d'une transaction.
5. **Aucun module ne lit `process.env`** : toute configuration passe par
   `AppConfigService` (donc par le schéma Zod).
6. **Les contrats publics vivent dans `packages/api-contracts`** (schémas Zod
   des enveloppes, contrats `/health`) et sont partagés avec les clients
   TypeScript.

## Pipeline d'une requête

Ordre effectif des étapes pour une requête `/api/v1/…` :

```text
requête HTTP
  │
  1. trust proxy (réglage Express posé avant helmet, TRUST_PROXY_HOPS
     sauts de confiance — 0 par défaut, 2 sur le serveur déployé : le proxy
     réseau qui termine le TLS, puis le Nginx de l'hôte) : req.ip vaut
     l'adresse réelle du client ; c'est elle que lisent le throttler, les
     sessions et l'audit. Le compteur ne protège pas à lui seul — il lit
     l'en-tête par la droite —, c'est le proxy de tête qui doit y poser
     l'adresse qu'il voit (docs/security/reverse-proxy.md)
  2. requestId, POSÉ EN PREMIER par configureApp (common/utilities/
     request-id.ts) — reprend l'en-tête x-request-id entrant s'il est
     valide ([\w-]{1,64}), sinon génère un UUID ; l'en-tête est renvoyé sur
     la réponse. pino-http (nestjs-pino, intergiciel de module, donc posé
     après les parseurs) reprend ce même `req.id` : une requête refusée par
     un parseur porte donc, elle aussi, un requestId réel
  3. helmet + CORS (origines issues de CORS_ORIGINS)
  4. body parser brut des webhooks, puis JSON/urlencoded, limités à 1 Mo
     (MAX_JSON_BODY_SIZE) — posés par configureApp, donc les MÊMES en e2e
     qu'en production ; une erreur de parseur (413 corps trop lourd, gzip
     qui gonfle compris ; 415 encodage inconnu ; 400 gzip corrompu ou JSON
     malformé) devient un 4xx enveloppé, journalisé en warn — jamais un 500
  5. ThrottlerGuard global : 100 requêtes / 60 s par défaut → 429 sinon
  6. ValidationPipe global : whitelist + forbidNonWhitelisted + transform
     → 400 VALIDATION_ERROR si le DTO est invalide
  7. contrôleur → service applicatif → domaine → repository (Prisma)
  8. ResponseEnvelopeInterceptor : enveloppe { data, meta, requestId }
     (routes /api/… uniquement ; /health et /metrics restent bruts)
  9. AllExceptionsFilter (en cas d'exception, à n'importe quelle étape) :
     enveloppe { error: { code, message, details, requestId } } ;
     les 5xx sont journalisées et leur message est masqué au client,
     sauf un UserFacingUnavailableException (503 écrit pour la personne)
  │
réponse HTTP (+ en-tête x-request-id)
```

`configure-app.ts` regroupe cette configuration HTTP et est utilisé à
l'identique par `main.ts` et par les tests e2e : les tests exercent la même
application que la production.

## Configuration : Zod refuse de démarrer

`src/config/env.schema.ts` valide **toutes** les variables d'environnement au
bootstrap via `ConfigModule`. Si une variable essentielle est absente ou
invalide, `validateEnv` lève une erreur listant chaque problème et **le
serveur refuse de démarrer** :

```text
Configuration invalide — démarrage refusé.
  - DATABASE_URL: DATABASE_URL doit être une URL de connexion PostgreSQL (postgresql://…)
```

Variables validées (Étape 1) :

| Variable | Contrainte | Défaut |
| --- | --- | --- |
| `NODE_ENV` | `development \| test \| staging \| production` | `development` |
| `PORT` | entier 1–65535 | `3000` |
| `DATABASE_URL` | URL `postgresql://` ou `postgres://` | **requis** |
| `REDIS_URL` | URL `redis://` ou `rediss://` | **requis** |
| `CORS_ORIGINS` | liste d'origines séparées par des virgules | `http://localhost:3001` |
| `LOG_LEVEL` | niveau Pino | `info` |
| `TRUST_PROXY_HOPS` | entier ≥ 0 — proxys de confiance devant l'API, jamais « tout » ; `2` sur le serveur déployé (`docs/security/reverse-proxy.md`) | `0` |
| `RATE_LIMIT_TTL_SECONDS` / `RATE_LIMIT_MAX_REQUESTS` | entiers positifs | `60` / `100` |
| `SWAGGER_ENABLED` | `true \| false` | activé hors production |
| `METRICS_TOKEN` | ≥ 16 caractères | optionnel (requis pour `/metrics` en production) |
| `PRESENCE_WINDOW_SECONDS` | entier, 60 à 3600 | `300` |

Les secrets d'étapes futures (JWT, Stripe, S3…) seront ajoutés **dans ce
schéma** au moment où le code qui les consomme arrive — jamais avant.

## Observabilité

- **Logs structurés Pino** (`nestjs-pino`) : JSON en production,
  `pino-pretty` en développement. Chaque ligne porte le `requestId` ; les
  en-têtes `authorization` et `cookie` sont expurgés ; les requêtes
  `/health*` et `/metrics` ne sont pas auto-journalisées. Une exception 5xx
  est journalisée avec sa stack, mais le client ne reçoit qu'un message
  générique.
- **`/metrics`** (prom-client) : métriques Prometheus par défaut du process
  Node. Libre hors production ; en production, exige `Bearer METRICS_TOKEN`
  (comparaison à temps constant) et répond 404 si le token n'est pas
  configuré — l'endpoint se comporte comme inexistant.
- **Sondes** : `/health/live` (le processus répond, sans dépendance) et
  `/health/ready` (PostgreSQL + Redis joignables, avec latence par
  composant) pilotent les orchestrateurs et la bascule de trafic au
  déploiement.
- **Flux en direct** (ADR 0018, recette seulement : `LIVE_TRAFFIC_ENABLED`) :
  les points de mesure publient sur le canal interne `carlys:trafic`
  (`common/traffic/traffic-channel.ts`, `node:diagnostics_channel`) —
  l'intergiciel des métriques HTTP, le client Redis partagé
  (`instrumentRedisTraffic`, au seul point `sendCommand`), Prisma (une
  extension de requête, `database/prisma/prisma-traffic.ts` : chaque
  opération, réussie ou non), et `tracked` / `trackedFetch` autour des appels
  sortants (e-mails, Stripe, Open Food Facts, workers du coach, FCM, jetons
  Google et Apple, S3 par un intergiciel du SDK). Le module `traffic` ne
  mesure QUE pendant qu'une console regarde : chaque exemplaire demande
  toutes les deux secondes à Redis si le relais est abonné au canal des lots
  (`PUBSUB NUMSUB`), et ne s'abonne au canal interne que dans ce cas, jusqu'à
  dix secondes après la dernière console. Il regroupe alors par quart de
  seconde et publie dans Redis ; l'exemplaire qui sert la console relaie à
  la page `/flux`. Motifs de route, durées, statuts : jamais une donnée
  d'utilisateur. Personne ne regarde, ou coupé : aucun abonné, et chaque
  point de mesure s'arrête à un test de `hasSubscribers`.
- **Sentry (cible)** : le suivi d'erreurs applicatif sera branché avec sa
  configuration réelle (DSN validé dans `env.schema.ts`) — aucune dépendance
  morte n'est installée en attendant.

## Performances

- **Pagination par curseur** partout où une liste peut grandir : jamais
  d'`OFFSET` profond. Limites `20` par défaut, `100` maximum
  (`@carlys/shared-config`), méta `nextCursor`/`hasMore` — voir
  [`docs/api/README.md`](../api/README.md).
- **Cache Redis ciblé** (cible, dès l'Étape 3). On ne met en cache que des
  données partagées, peu changeantes et invalidables proprement :
  exercices publics, groupes musculaires, programmes publics, configuration
  distante. **Jamais** : séance active d'un utilisateur, données de paiement
  ou d'entitlement — le serveur reste l'unique source d'autorité et ces
  données ne tolèrent aucune obsolescence. Les agrégats PARTAGÉS des défis
  collectifs (somme, participants présents) y sont aussi, 30 s, sous une
  clé VERSIONNÉE montée après chaque participation ou contribution validée :
  chacun voit aussitôt l'effet de son geste, sans relire toutes les
  participations à chaque ouverture de l'onglet.
- **Travaux non attendus** (`common/async/travaux-en-vol.ts`) : audit,
  e-mails, mémoire du coach et notifications de la communauté partent sans
  faire attendre la réponse, et finissent avant l'arrêt du processus.
- **BullMQ (cible)** pour les tâches lourdes ou différables : traitement de
  médias, envoi d'e-mails/notifications, traitement asynchrone de webhooks.
  Le client Redis partagé (`infrastructure/cache`) servira de connexion.
  Jamais de travail lourd dans le cycle requête/réponse.
- **Graceful shutdown** : `enableShutdownHooks()` est actif ; à l'arrêt,
  Prisma se déconnecte (`onModuleDestroy`) et le client Redis fait un `quit`
  propre. L'API démarre même si PostgreSQL ou Redis est indisponible
  (connexions paresseuses/tolérantes) : c'est `/health/ready` qui signale la
  panne, pas un crash au boot.
- **Migrations hors du boot** : `prisma migrate deploy` s'exécute comme étape
  de déploiement distincte, avant la bascule du trafic — jamais au démarrage
  du conteneur.

## Stockage des médias (livré)

**Tout média du catalogue entre par l'administration et sort du stockage
objet** — photo d'exercice, maillage 3D, vidéo. Rien n'est embarqué dans
l'application ni écrit en dur : ajouter une illustration ne demande donc
aucune livraison. Décision et alternatives écartées :
[ADR 0009](../decisions/0009-use-object-storage-for-media.md).

| Brique | Rôle |
| --- | --- |
| `infrastructure/storage/storage.service.ts` | **Seul endroit qui connaît S3** (`@aws-sdk/client-s3`). MinIO en développement et en CI, S3 ou compatible (R2…) en production : même protocole, même code. |
| `modules/media/` | Dépôt, bibliothèque, cycle de vie, rattachement aux exercices. |
| `MediaAsset` (Prisma) | Une ligne par objet : clé de stockage unique, type MIME, taille, dimensions, empreinte SHA-256, suppression logique. |
| `Exercise.imageId` / `Exercise.meshId` | Références en `ON DELETE SET NULL` — supprimer un média ne supprime jamais un exercice. |

Les règles que le code applique, et leurs raisons :

- **La clé de stockage est `<genre>/<id>.<extension>`**, dérivée de
  l'identifiant du média et du type MIME — **jamais** du nom déposé. Deux
  fichiers `photo.jpg` ne peuvent donc pas se recouvrir, et un nom fourni par
  un tiers ne décide jamais d'un chemin.
- **L'objet part au stockage AVANT la ligne en base.** Une ligne sans objet
  servirait une URL morte à toutes les applications ; un objet sans ligne n'est
  qu'un fichier orphelin, invisible et rattrapable.
- **Le dépôt est rejouable** : l'identifiant vient de l'administration, donc un
  envoi relancé après une coupure ne crée ni second objet ni seconde ligne.
- **La suppression est logique et refusée tant qu'un exercice référence le
  média** : une photo ne disparaît pas des applications déjà installées par
  accident.
- **Le rattachement invalide le cache Redis du catalogue**, sinon une nouvelle
  photo attendrait une heure avant d'apparaître.
- **La lecture ne passe pas par l'API** : le bucket est lisible en anonyme
  (`mc anonymous set download`), l'application charge l'URL telle quelle.
  L'API n'expose donc jamais la clé de stockage, seulement `imageUrl` /
  `meshUrl`.
- **Un stockage injoignable ne rend pas l'API « non prête »** : seuls les dépôts
  d'administration en dépendent. `StorageService` vérifie le bucket au
  démarrage et se contente d'un avertissement.

Écart assumé par rapport à la cible initiale (URL présignées, upload direct
depuis le client) : les octets transitent par l'API. Les fichiers sont déposés
par une poignée d'administrateurs, pas par les utilisateurs ; faire transiter
quelques centaines de fichiers par an ne justifie pas un second chemin
d'authentification côté stockage. Le garde-fou reste explicite —
`MEDIA_MAX_UPLOAD_BYTES` (plafond métier, configurable) et un plafond de
transport coupé pendant la réception.

## Stockage des données privées (livré le 25 septembre 2026)

La photo qu'une personne joint à SON repas est une donnée personnelle : elle
ne suit AUCUNE des règles de lecture ci-dessus. Tout ce qui la concerne passe
par un port, `PRIVATE_OBJECT_STORE`
(`src/infrastructure/storage/private-object-store.ts`), implémenté sur S3 par
`S3PrivateObjectStore` et fourni par `PrivateStorageModule`.

- **Un bucket à part**, `S3_PRIVATE_BUCKET` (`carlys-private`), jamais le
  même que `S3_BUCKET` : Zod refuse de démarrer sinon. Le bucket des médias
  est lisible en anonyme, et une politique S3 vaut pour tout le bucket : un
  préfixe « privé » y aurait laissé chaque photo à une clé près d'internet.
  `minio-init` crée le bucket privé sans politique et retire, à chaque
  déploiement, celle qu'on y aurait posée à la main ; au démarrage,
  `PrivateBucketCheck` journalise en ERREUR toute politique qu'il y trouve.
- **Aucune URL** : l'API lit l'objet avec ses identifiants et ne le rend qu'au
  propriétaire du repas (`GET /api/v1/nutrition/meals/:id/photo`,
  `Cache-Control: private, no-cache`, ETag = SHA-256 des octets). Nginx ne
  sert pas ce bucket.
- **Clé `meal-photos/<userId>/<uuid>.jpg`**, un UUID neuf par dépôt : jamais
  le nom envoyé ni l'identifiant du repas. Le préfixe par personne permet
  d'effacer tout un compte, orphelins compris.
- **Les métadonnées sont retirées avant stockage** par un filtre de segments
  JPEG écrit à la main (`src/common/images/jpeg-metadata.ts`) : EXIF et sa
  position GPS, XMP, IPTC, commentaires, octets après la fin d'image. Liste
  blanche : ce qui décode l'image, JFIF (sans vignette), le profil ICC et le
  segment Adobe de douze octets. Aucune dépendance de traitement d'image.
  Les images du back-office (bucket public) passent par le même principe,
  `src/common/images/image-metadata.ts` : JPEG par ce filtre, PNG et WebP
  par un parcours de leurs blocs (liste blanche, drapeaux VP8X recalculés) ;
  taille et somme de contrôle se calculent sur les octets nettoyés ; une
  image illisible est refusée (415), et l'AVIF n'est plus accepté.
- **Ordre des écritures** : l'objet neuf AVANT la ligne `MealPhoto`, l'ancien
  effacé APRÈS. La ligne s'écrit sous le verrou du compte et du repas, après
  avoir revérifié qu'aucun des deux n'a été supprimé pendant l'envoi (sinon
  404 et l'objet neuf est repris). Un effacement raté est journalisé en
  erreur avec le `requestId` et ne fait jamais échouer la suppression ;
  l'objet, que plus aucune ligne ne cite, est repris par
  `dist/cli/meal-photos-sweep`, lancé chaque jour par la supervision.
- **Suppression du compte** (`AccountService`) : les lignes des photos dans la
  transaction, puis tout le préfixe de la personne dans le bucket. La même
  suppression résilie d'abord l'abonnement Stripe (`subscriptions/`,
  `AccountBillingService`) et retire la personne de la communauté dans sa
  transaction (`community/`, `CommunityWithdrawalService`) : `auth` importe
  ces deux modules, qui exportent ces services.
- **Tests** : `test/support/in-memory-object-store.ts` remplace le port dans
  `nutrition-photos.e2e-spec.ts`, qui tourne sans MinIO ;
  `nutrition-photos-minio.e2e-spec.ts` éprouve en CI le vrai bucket et son
  refus de la lecture anonyme.
