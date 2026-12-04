# Conventions d'API

Ce document définit les conventions HTTP de l'API Carlys : versioning,
enveloppes de réponse, codes d'erreur, corrélation des requêtes, pagination,
endpoints techniques et endpoints cibles du MVP. Les schémas Zod des
enveloppes vivent dans `packages/api-contracts` et sont partagés entre l'API
et les clients TypeScript.

Architecture de l'API : [`docs/architecture/backend.md`](../architecture/backend.md).

**Qui appelle quoi** : chaque route livrée déclare son consommateur dans
[`route-clients.md`](./route-clients.md), et un test e2e
(`apps/api/test/route-clients.e2e-spec.ts`) refuse une route sans ligne comme
une ligne sans route. Une route orpheline reste possible — mais elle devient
une décision écrite et datée, plus un oubli.

## URL de base et versioning

Toutes les routes métier sont versionnées par URI sous le préfixe :

```text
/api/v1
```

Préfixe (`api`) et version (`1`) sont des constantes de
`@carlys/shared-config` (`API_GLOBAL_PREFIX`, `API_VERSION`). Une rupture de
contrat entraînera un `/api/v2` — jamais de rupture silencieuse dans `v1`.

Les endpoints techniques (`/health`, `/health/live`, `/health/ready`,
`/metrics`) sont volontairement **hors** préfixe et **hors** enveloppe : ils
s'adressent aux orchestrateurs et à la supervision, pas aux clients métier.

## En-tête `x-request-id`

Chaque requête est corrélée par un identifiant :

- si le client envoie un en-tête `x-request-id` valide (1 à 64 caractères
  parmi `[A-Za-z0-9_-]`), il est repris tel quel ;
- sinon, l'API génère un UUID.

L'identifiant est systématiquement **renvoyé dans l'en-tête de réponse**
`x-request-id`, inclus dans chaque enveloppe (`requestId`) et présent dans
chaque ligne de log. C'est la clé à fournir dans tout signalement de bug.

## Enveloppe de succès

Toute réponse de succès d'une route `/api/v1/…` a exactement cette forme :

```json
{
  "data": {
    "id": "e5b6…",
    "name": "Développé couché"
  },
  "meta": {},
  "requestId": "6f1cbb3e-6c1e-4b6e-9e2d-b7f3a1c0d942"
}
```

- `data` — la charge utile (objet, tableau ou `null`) ;
- `meta` — métadonnées de la réponse (`{}` si aucune ; pagination le cas
  échéant, voir plus bas) ;
- `requestId` — l'identifiant de corrélation de la requête.

L'enveloppement est appliqué globalement par un intercepteur : les
contrôleurs retournent leurs données brutes, l'API garantit le format.

## Enveloppe d'erreur

Toute erreur a exactement cette forme :

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Exercice introuvable.",
    "details": [],
    "requestId": "6f1cbb3e-6c1e-4b6e-9e2d-b7f3a1c0d942"
  }
}
```

Une erreur de validation (DTO rejeté par `class-validator` — champs inconnus
refusés, contraintes non respectées) détaille chaque problème :

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Certaines données sont invalides.",
    "details": [
      { "field": "email", "message": "Adresse e-mail invalide." },
      { "field": "isAdmin", "message": "property isAdmin should not exist" }
    ],
    "requestId": "6f1cbb3e-6c1e-4b6e-9e2d-b7f3a1c0d942"
  }
}
```

Chaque entrée de `details` est de la forme `{ field?, message }`, et **`field`
est posé** : un champ imbriqué porte son chemin complet (`days.0.label`), une
règle par entrée — un champ qui viole deux contraintes en produit deux, pour
qu'on n'en corrige pas une afin de découvrir l'autre au renvoi.

`field` a longtemps figuré au contrat sans jamais être émis. `ValidationPipe`
ne rendait que des phrases aplaties, que le filtre relayait telles quelles :
les messages écrits pour un humain restaient donc inatteignables derrière le
`message` générique, qui ne dit pas quoi corriger. Une fabrique d'exception
dédiée (`apps/api/src/common/validation/validation-exception.factory.ts`) les
rattache maintenant à leur champ, et le client mobile — qui savait déjà les
ranger — les affiche.

### Codes d'erreur

Le champ `code` est un enum fermé (`apiErrorCodeSchema` dans
`packages/api-contracts`) :

| Code | Statut HTTP | Signification |
| --- | --- | --- |
| `BAD_REQUEST` | 400 | Requête malformée (hors validation de DTO). |
| `VALIDATION_ERROR` | 400 | DTO invalide ; `details` liste les problèmes. |
| `UNAUTHORIZED` | 401 | Authentification absente ou invalide. |
| `FORBIDDEN` | 403 | Authentifié mais non autorisé. |
| `NOT_FOUND` | 404 | Ressource inexistante. |
| `PRODUCT_NOT_FOUND` | 404 | Code-barres inconnu d'Open Food Facts, ou sans énergie lisible (`GET /nutrition/products/:barcode`) : le client propose la saisie à la main. Un autre 404 sur cette route reste une erreur. |
| `CONFLICT` | 409 | Conflit d'état (doublon, version obsolète…). |
| `IDENTIFIER_CONFLICT` | 409 | Identifiant né sur l'appareil déjà porté par un autre contenu (question au coach) : un défaut du client, renvoyer ne servira à rien. À distinguer du `CONFLICT` « le coach répond encore », qui passe en réessayant. |
| `PAYLOAD_TOO_LARGE` | 413 | Corps trop lourd : JSON > 1 Mo (`MAX_JSON_BODY_SIZE`), mesuré APRÈS décompression (un gzip de 2 Ko qui gonfle à 2 Mo est refusé ici, plus en 500), webhooks compris ; fichier déposé au-delà de son plafond, coupé pendant la réception (photo de repas : 5 Mio, `MEAL_PHOTO_MAX_BYTES` ; média du back-office : `MEDIA_MAX_UPLOAD_BYTES`, 20 Mio par défaut). |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | `Content-Encoding` inconnu du parseur de corps ; type de fichier refusé : type déclaré autre que celui attendu, ou octets qui ne le prouvent pas (photo de repas : un JPEG, signature et structure vérifiées). |
| `RATE_LIMITED` | 429 | Limite de débit dépassée (100 req / 60 s par défaut). |
| `INTERNAL_ERROR` | 500 | Erreur interne. Message générique : aucun détail technique ne fuite au client ; tout est dans les logs, corrélé par `requestId`. |
| `SERVICE_UNAVAILABLE` | 503 | Dépendance critique indisponible. |
| `SERVICE_BUSY` | 503 | Service debout mais saturé : posé par l'API (file du coach pleine, attente trop longue) ou par Nginx (aucun exemplaire libre ou joignable, avec `Retry-After`). Rien n'a été exécuté : le client rejoue d'office une lecture ou un envoi de la file de synchronisation, et propose de réessayer pour le reste. Message écrit pour la personne. |
| `GATEWAY_TIMEOUT` | 504 | Posé par Nginx (`snippets/carlys-api-surcharge.conf`) : l'API a reçu la requête sans répondre à temps, ou s'est coupée en la traitant. Elle a pu aboutir : vérifier avant de recommencer — pas de nouvel essai automatique, sauf pour un envoi idempotent de la file de synchronisation (identifiant né sur l'appareil), qui se rejoue sans rien doubler. |

## Pagination par curseur

Convention posée à l'Étape 1, appliquée à partir des premières listes
(Étape 3 — exercices). Jamais de pagination par offset.

Requête :

| Paramètre | Rôle | Valeur |
| --- | --- | --- |
| `limit` | taille de page | défaut `20`, maximum `100` (`DEFAULT_PAGE_SIZE` / `MAX_PAGE_SIZE`) |
| `cursor` | curseur opaque retourné par la page précédente | absent pour la première page |

Réponse — la pagination vit dans `meta` (`cursorPaginationMetaSchema`) :

```json
{
  "data": [
    { "id": "ex_01", "name": "Squat" },
    { "id": "ex_02", "name": "Soulevé de terre" }
  ],
  "meta": {
    "nextCursor": "eyJpZCI6ImV4XzAyIn0",
    "hasMore": true
  },
  "requestId": "6f1cbb3e-6c1e-4b6e-9e2d-b7f3a1c0d942"
}
```

- `nextCursor` — curseur opaque à renvoyer pour la page suivante, `null` sur
  la dernière page ;
- `hasMore` — `true` s'il reste des éléments.

Le curseur est **opaque** : les clients ne doivent ni le décoder ni le
construire.

## Endpoints techniques (Étape 1 — en place)

| Endpoint | Méthode | Description |
| --- | --- | --- |
| `/health` | GET | État complet : `status`, `uptimeSeconds`, composants `database` et `redis` avec latence. `200` si tout est `up`, `503` sinon. Un composant en panne rend `{ "status": "down", "error": "injoignable" }` et rien de plus : la route est publique, et le message du pilote (hôte et port internes) part au journal, en `warn`, corrélé au `requestId`. |
| `/health/live` | GET | Liveness : le processus répond. Toujours `200`, sans dépendance externe — prouvé par le projet Jest `sans-infra`, qui n'amorce que le contrôleur de santé et fait lever les sondes si on les consulte. |
| `/health/ready` | GET | Readiness : PostgreSQL + Redis joignables. `200` ou `503`. Pilote la bascule de trafic au déploiement. |
| `/metrics` | GET | Métriques Prometheus. Métriques par défaut de prom-client, **plus** le débit et la latence HTTP (par processus, à sommer sur les exemplaires) et les utilisateurs en ligne (`carlys_api_online_users`, comptés dans Redis donc **globaux** — jamais à sommer). Libre hors production ; en production, exige `Authorization: Bearer <METRICS_TOKEN>` (`401` sinon) et répond `404` si le token n'est pas configuré. |
| `/api/docs` | GET | Swagger UI. Jamais servi sur un serveur (`NODE_ENV=production`, recette comprise) ; en développement, actif sauf `SWAGGER_ENABLED=false`. |

Exemple de réponse `/health` :

```json
{
  "status": "ok",
  "timestamp": "2026-08-06T10:00:00.000Z",
  "uptimeSeconds": 128,
  "components": {
    "database": { "status": "up", "latencyMs": 3 },
    "redis": { "status": "up", "latencyMs": 1 }
  }
}
```

Ces endpoints ne sont ni enveloppés ni soumis au rate limiting, et ne sont
pas auto-journalisés.

## Le périmètre livré, domaine par domaine

Ce tableau a commencé comme la **cible** de la spécification produit,
sous un titre qui annonçait « non implémentés » et une phrase qui disait
« aucune de ces routes n'existe encore ». Les tranches verticales l'ont
rattrapé ligne à ligne sans que ni le titre ni la phrase ne bougent : un
lecteur qui s'arrêtait à l'en-tête concluait que l'API était vide.

Le titre dit donc maintenant ce que le tableau montre. **Chaque ligne porte
son état** : `Livré` ouvre le résumé de ce qui existe vraiment, et l'étape
d'origine ferme la ligne. Une ligne sans `Livré` est une cible, et ne se lit
pas autrement. Les tableaux détaillés qui suivent donnent les signatures
exactes, domaine par domaine.

| Domaine | Routes cibles (indicatives) | Étape |
| --- | --- | --- |
| Authentification | **Livré** — voir le tableau détaillé ci-dessous ; connexion sociale Apple/Google incluse (`POST /auth/social`) | Étape 2 ✅ |
| Utilisateur courant | **Livré** — `GET/PATCH/DELETE /api/v1/users/me`, sessions | Étape 2 ✅ |
| Exercices | **Livré** — `GET /api/v1/exercises` (recherche `search`, filtres `muscleGroup`/`equipment`/`difficulty`/`type`, pagination `cursor`+`limit`, `meta.nextCursor`/`hasMore`/`total`), `GET /api/v1/exercises/:idOrSlug`, `GET /api/v1/muscle-groups` (groupes NON VIDES seulement), `GET /api/v1/equipment` — catalogue seedé (190 exercices, dont 156 illustrés : pectoraux, biceps, dos, triceps, épaules et abdominaux), cache Redis tolérant aux pannes, exercices non publiés jamais servis | Étape 3 ✅ |
| Modèles de séance | **Livré** — `GET /api/v1/workout-templates` (curseur), `GET /workout-templates/:id`, `PUT /workout-templates/:id` (**unique écriture**, create-or-replace, 201/200), `DELETE /workout-templates/:id` (suppression logique rejouable) — voir le tableau détaillé ci-dessous. Programmes multi-semaines : voir la ligne dédiée | Étape 4 ✅ |
| Séances | **Livré** — `POST /workout-sessions` (création idempotente, id appareil, `templateId`/`templateName`/`programDayId` facultatifs et jamais bloquants — un jour de programme inconnu se perd en silence, la séance jamais), `GET /workout-sessions` (curseur), `GET/PATCH /workout-sessions/:id` (le PATCH porte `name`, `notes` et `perceivedEffort` — effort perçu Borg CR10, entier de 1 à 10 ou `null` pour l'effacer, modifiable après la clôture ; un rejeu à valeur égale ne touche aucune ligne, donc ne fait pas monter la révision ; le détail le sert), `POST …/:id/complete` et `…/:id/abandon` (rejouables, 409 si clôture croisée ; `endedAt` futur → 400, antérieur au début → ramené au début ; durée ramenée à 24 h au plus plutôt que refusée ; `startedAt` et `completedAt` d'une série ni futurs ni antérieurs à 2020). Ce qu'une séance verse aux défis et à la ligue est borné (`creditedEffort` : une série au moins pour compter comme séance, temps et distance bornés par le créneau, 300 km au plus, 3 séances créditées par jour) | Étape 4 ✅ |
| Séries | **Livré** — `POST /workout-sessions/:id/sets` (upsert idempotent, nom d'exercice résolu depuis le catalogue, `plannedReps`/`plannedWeightKg`/`planItemId` facultatifs), `PATCH /workout-sets/:id` (corrige le fait réalisé, jamais la cible), `DELETE /workout-sets/:id` (suppression logique rejouable). Chaque séance servie, en liste comme en détail, porte `revision` : un entier que PostgreSQL fait monter (déclencheurs, migration `20260927400000_revision_des_seances_en_base`) dans la transaction de toute écriture de la séance, de l'une de ses séries (suppression comprise) ou de son plan, jamais sur une lecture ni sur un rejeu sans effet ; une valeur opaque, à comparer par égalité, qui permet au rapatriement mobile de sauter une séance inchangée (migration `20260927300000_revision_des_seances`, voir `docs/synchronization/offline-first.md`) | Étape 4 ✅ |
| Progression | **Livré** — `GET /api/v1/progress/overview?period=week\|month\|year` (totaux + volume par intervalle, **découpé dans le fuseau de la personne** : `UserProfile.timezone`, validé IANA à l'écriture et replié sur UTC s'il est illisible — un `date_trunc` en UTC coupait les soirées d'entraînement en deux barres, dont une datée de la veille), `GET /api/v1/progress/records` (records personnels), `GET /api/v1/progress/timeline` (la frise : séances, mesures, leçons groupées par jour et franchissements, fusionnés, curseur `(date, id)`), `POST /api/v1/progress/milestones` (reprise du journal de récompenses d'un appareil ; la plus ANCIENNE date gagne), `GET /api/v1/progress/lifetime` (séances terminées et semaines actives sur la VIE ENTIÈRE — des faits, jamais une règle : le moteur de récompenses du mobile reste seul à décider ce qu'est une meilleure série), `GET /api/v1/progress/exercises/:exerciseId` (progression par séance : charge maximale, volume, et depuis le 22 septembre 2026 `distanceMeters`/`durationSeconds` SOMMÉS, qui rendent la courbe cardio possible ; les 50 séances les plus RÉCENTES, rendues dans l'ordre chronologique — avant le 26 septembre 2026, les 50 premières, et la courbe se figeait dans le passé), `GET/POST /api/v1/body-metrics` (création idempotente, id appareil ; `metricType` vaut `WEIGHT_KG`, `BODY_FAT_PERCENT` ou, depuis le 3 novembre 2026, une mensuration en cm — `WAIST_CM`, `HIPS_CM`, `CHEST_CM`, `ARM_CM`, `THIGH_CM`, `CALF_CM`, `NECK_CM` —, à une décimale et dans les bornes de sa zone, `BODY_METRIC_BOUNDS` de `@carlys/api-contracts` : hors bornes, `400 VALIDATION_ERROR` sur le champ `value` ; le filtre `?metricType=` et la frise les servent comme le poids, et le rapport métabolique ne lit que `WEIGHT_KG`), `PATCH /api/v1/body-metrics/:id` (correction de la valeur, de la date, ou des deux — le type ne se corrige pas), `DELETE /api/v1/body-metrics/:id` (suppression logique rejouable) | Étape 5 ✅ |
| Nutrition | **Livré** — `GET /api/v1/nutrition/metabolism` : rapport métabolique calculé **côté serveur** (BMR Mifflin-St Jeor, TDEE par niveau d'activité, objectif calorique selon le but, macros protéines/lipides/glucides, IMC + catégorie OMS, hydratation) ; le poids provient de la **dernière mesure corporelle** (la plus récente par `measuredAt`, suppressions exclues) — corriger une mesure avec `PATCH /body-metrics/:id` déplace donc ce rapport, et corriger la seule **date** suffit à changer quelle mesure fait foi ; couplage tenu par un test e2e dans `apps/api/test/progress.e2e-spec.ts`. Le profil (sexe, naissance, taille, activité, objectif) se complète via `PATCH /users/me` ; profil incomplet → `metabolism: null` + liste `missing` | Post-Étape 7 ✅ |
| Abonnements | **Livré** — `GET /api/v1/subscriptions/me` (plan effectif + abonnement projeté), `GET /subscriptions/offers` (catalogue, prix côté serveur), `POST /subscriptions/checkout` (page de paiement Stripe, identifiant appareil comme clé d'idempotence, client Stripe réutilisé s'il est connu, n'accorde aucun droit), `POST /subscriptions/portal` (portail de gestion Stripe → `{ url }`, 409 sans client Stripe connu), `GET /api/v1/entitlements` (droits évalués **côté serveur**, expiration réévaluée à chaque lecture) ; le catalogue applique `premium_exercises` (fiche premium → 403 sans droit) — voir `docs/product/subscription-purchase.md` | Étape 6 ✅ |
| Webhooks paiement | **Livré** — `POST /api/v1/webhooks/stripe` (signature `Stripe-Signature` HMAC-SHA256 sur corps brut, tolérance anti-rejeu 5 min), `POST /api/v1/webhooks/revenuecat` (`Authorization: Bearer`) — **idempotents** (journal `SubscriptionEvent`, unicité `(provider, externalEventId)`), 503 tant que le secret n'est pas configuré, échec de traitement journalisé et retraitable | Étape 6 ✅ |
| Administration | **Livré** — `POST /api/v1/admin/auth/login` (comptes séparés, jeton à audience dédiée 12 h, révocable par l'époque de session, 429 après `AUTH_MAX_LOGIN_ATTEMPTS` échecs : même verrouillage que le mobile, compteur distinct), `GET /admin/auth/me`, `POST /admin/auth/logout` (204 : révoque toutes les sessions du compte), `GET /admin/overview`, `POST /admin/users/search` (terme, curseur et limite dans le CORPS, jamais dans l'URL : la recherche porte souvent une adresse e-mail ; `GET /admin/users?search=` est supprimée depuis le 27 septembre 2026 ; les comptes SUPPRIMÉS, anonymisés en attente de purge, n'y figurent que sur `includeDeleted: true`), `GET /admin/users/:id` (pour un compte supprimé, `purgeAfter` : la date à partir de laquelle la purge quotidienne l'efface, suppression + `CARLYS_ACCOUNT_PURGE_DAYS`), `PATCH /admin/users/:id/status` (suspension = sessions révoquées), `PUT /admin/users/:id/entitlements` (décision manuelle auditée : offrir, ou COUPER — la coupure survit au paiement et bloque les achats ; `reason` journalisée, facultative pour offrir, OBLIGATOIRE pour couper : 400 sans elle, 1 à 500 caractères) ; la fiche `GET /admin/users/:id` dit l'ORIGINE de chaque droit (`source` : `SUBSCRIPTION` + `provider`, `MANUAL_GRANT`, `MANUAL_REVOCATION`, `NONE`) et l'abonnement qui ouvre l'accès (`paidSubscription`), `DELETE /admin/users/:id/entitlements/:key` (rend la main à l'abonnement : retire la décision manuelle puis recalcule les droits depuis les abonnements ; permission `entitlement:grant`, audité `admin.entitlement_released`), `GET /admin/audit-logs`, `GET /admin/exercises` (catalogue **publiés ET non publiés**, recherche, curseur), `PATCH /admin/exercises/:id/publication` — RBAC par permission (`user:read`, `user:update`, `entitlement:grant`, `exercise:read`, `exercise:publish`, `exercise:write`, `media:read`, `media:write`, `audit:read`, `community:moderate`) ; catalogue : `DELETE /admin/exercises/:id` (suppression DOUCE) + `POST /admin/exercises/:id/restore`, `PATCH /admin/exercises/:id/categories`, CRUD `/admin/muscle-groups`, `GET /admin/equipment` | Étape 7 ✅ |
| Programmes | **Livré** — `GET /api/v1/programs` (curseur), `GET /programs/:id`, `PUT /programs/:id` (**unique écriture**, create-or-replace, 201/200, `startsOn` = jour civil `AAAA-MM-JJ` facultatif — absent vaut « pas de calendrier »), `GET /programs/:id/calendar?week=` (**semaine DATÉE** : sept jours, chacun avec sa date et son état — `done`, `missed`, `before`, `upcoming`, `rest`, `free` — tous DÉDUITS, aucun stocké ; 400 tant que le programme n'a pas de date de début), `DELETE /programs/:id` (suppression logique rejouable) — plafond du plan gratuit à la création (`unlimited_programs`), voir le tableau détaillé ci-dessous | Post-Étape 7 ✅ |
| Médias | **Livré** — `POST /api/v1/admin/media` (dépôt multipart rejouable), `GET /admin/media`, `DELETE /admin/media/:id`, `PUT /admin/exercises/:id/image`, `PUT /admin/exercises/:id/mesh` — voir le tableau détaillé ci-dessous | Post-Étape 7 ✅ |
| Coach IA | **Livré** — `GET /api/v1/coach/conversations` (LECTURE ouverte à l'auteur, abonné ou non, coach configuré ou non), `POST /coach/conversations` (identifiant fourni par l'appareil, rejouable), `GET /coach/conversations/:id`, `POST /coach/conversations/:id/messages` (identifiant de message fourni par l'appareil, rejouable dans SON fil : un message déjà répondu rend la même réponse, sans tour de quota ni appel au modèle ; même identifiant avec un autre contenu → 409 ; identifiant déjà porté par un autre fil ou fil d'autrui → 404 opaque, sans tour de quota), `POST /coach/conversations/:id/messages/stream` (mêmes règles, réponse en flux SSE `delta` puis `done` ou `error`, un seul tour à la fois par message : 409 pendant qu'il s'écrit, ADR 0012 ; fermer la connexion ne l'arrête pas, la réponse s'archive), `POST /coach/conversations/:id/messages/:messageId/cancel` (204, « Arrêter » : la seule façon d'arrêter une réponse, ADR 0013), `POST /coach/proposals/:id/accepted` (204, n'écrit AUCUNE séance, ouvert à l'auteur), `POST /coach/program-proposals/:id/accepted` (204, n'écrit AUCUN programme : le programme proposé ne porte que des réglages, engendrés par `PUT /programs/:id/generate`) — droit `ai_coaching` décidé côté serveur, exigé pour OUVRIR un fil et ÉCRIRE (403 sans lui, 503 coach coupé) ; relire ses fils reste possible sans lui, quota quotidien par utilisateur en Redis (429), voir `docs/product/coach-ia.md` | Post-Étape 7 ✅ |
| Communauté | **Livré** — `GET /community/feed`, `POST /community/encouragements` (201 ; 429 au-delà de 20 au même ami sur 24 h glissantes, ou de 10/min par adresse), `GET /community/friends`, `DELETE /community/friends/:userId` (204), `GET/POST /community/requests` (202 opaque, refus opposable 30 jours, seau dédié 10 demandes/min par adresse → 429), `POST /community/requests/:id/accept` et `…/decline` (204), `GET /community/challenges` (crée le jeu du mois à la première lecture, catalogue en code, idempotent sous concurrence), `POST` et `DELETE /community/challenges/:id/join`, `POST /community/quiz-answers` (204 ; `lessonId` parmi `ACADEMY_LESSON_IDS` du pack, sinon 400 ; 3 bonnes réponses créditées par jour, les suivantes enregistrées sans points), `GET/PATCH /community/profile` (confidentialité), `GET /community/friend-codes/:code` (aperçu du nom avant une demande, 404 opaque) ; défis entre amis : `GET /community/friend-challenges` (en cours d'abord, fin la plus proche en tête, puis les 10 terminés les plus récents), `POST /community/friend-challenges` (identifiant fourni par l'appareil, rejeu d'une création réussie → le même défi, même identifiant chez un autre compte → 409 ; 1 à 9 invités, tous amis du créateur, sinon 403 ; 5 défis ouverts au plus par créateur, sinon 403), `GET /community/friend-challenges/:id` (membres seulement : nom, statut et contribution de chacun), `POST …/:id/accept`, `DELETE …/:id/join` ; ligue : `GET /community/league` (classement du groupe de 20 de la semaine, sans les membres bloqués ni ceux qui ont quitté la ligue ; vide pour qui n'y est pas entré), `POST` et `DELETE /community/league/join` (entrer, sortir : le geste est le consentement) ; modération : `POST`/`DELETE /community/blocks/:userId` (204, blocage opaque dans les deux sens), `GET /community/blocks`, `DELETE /community/encouragements/:id` (204, auteur ou destinataire, rejouable), `POST /community/reports` (201 ; une personne, un encouragement reçu d'elle ou un défi entre amis qu'elle a créé, jamais les deux cibles à la fois ; seau dédié 10/min par adresse → 429) ; back-office : `GET /admin/community/reports?status=&reason=&reportedUserId=`, `PATCH /admin/community/reports/:id` et `POST /admin/community/reports/:id/decision` (retrait du contenu, suspension — `user:update` en plus et note obligatoire —, ou classement ; permission `community:moderate`, audité), consommées par la page Signalements de `apps/admin` (`/reports`) — voir `docs/product/community.md` | Post-Étape 7 ✅ |
| Repas | **Livré** — `POST /api/v1/nutrition/meals` (201, création idempotente par id appareil, date refusée dans le futur, quantité facultative **descriptive** — `quantity` + `quantityUnit` vont par paire et ne multiplient NI les kcal NI les macros), `GET /nutrition/meals` (journal entre deux instants, plage plafonnée à 366 jours et 10 000 lignes), `PATCH /nutrition/meals/:id` (correction sur place : un champ absent reste tel quel, un champ à `null` efface ce qu'on croyait savoir ; `name`, `kcal` et `eatenAt` refusent `null`), `DELETE /nutrition/meals/:id` (204) — alimente les kcal consommées de l'accueil ; `GET /nutrition/meals/:id` (un repas, composants compris, 404 indiscernable) ; `moment` (`BREAKFAST`, `LUNCH`, `DINNER`, `SNACK` ou `null`) ; repas **composé** : `components: [{ id, foodCode, quantityG }]` (`id` UUID de l'appareil, stable d'une correction à l'autre et unique dans le journal, 409 sinon ; 30 au plus, 1 à 5 000 g), le serveur prend l'instantané des aliments et **calcule** kcal, macros (`null` dès qu'un aliment l'ignore) et quantité en grammes, 400 si le corps porte aussi un total, 400 pour corriger à la main un repas composé (des totaux renvoyés à l'identique sont ignorés), une ligne désignée par son `id` garde son instantané même si l'aliment a quitté la base, `components: []` retire la composition en gardant les totaux ; toute correction se décide sous le verrou de la ligne du repas ; `components[].sourceVersion` et `meta.source` (mention CIQUAL) dès qu'un repas rendu porte des aliments — voir `docs/product/nutrition.md` | Post-Étape 7 ✅ |
| Photo d'un repas | **Livré** — `PUT /api/v1/nutrition/meals/:id/photo` (multipart, champ `file`, un seul fichier, `image/jpeg` déclaré ET prouvé par les octets sinon 415, 5 Mio au plus sinon 413, 20 dépôts par minute ; EXIF et position GPS, XMP, IPTC et commentaires retirés avant stockage ; rend le repas), `GET …/photo` (octets bruts `image/jpeg`, `Cache-Control: private, no-cache`, ETag fort, 304 sur `If-None-Match`), `DELETE …/photo` (204 idempotent) ; le repas expose `photo: { updatedAt } \| null`. Propriétaire seulement (404 indiscernable sinon). Stockage dans un bucket PRIVÉ distinct (`S3_PRIVATE_BUCKET`), jamais servi sans l'API ; effacée avec le repas et avec le compte, y compris quand la suppression croise le dépôt (404, objet neuf repris) ; orphelins repris par `dist/cli/meal-photos-sweep`, lancé chaque jour par la supervision — voir `docs/product/nutrition.md`, « Photo d'un repas » | Post-Étape 7 ✅ |
| Aliments | **Livré, base à charger** — `GET /api/v1/nutrition/foods?q=&limit=` (chaque mot doit figurer dans le nom normalisé, retirés exclus, « commence par » puis nom court ; valeurs pour 100 g ; `meta.source` = mention CIQUAL obligatoire et version), `GET /nutrition/foods/:code` (404 inconnu ou retiré) — table CIQUAL de l'Anses (Licence Ouverte Etalab 2.0) chargée par `dist/cli/ciqual-import`, validée sur le vrai fichier (3 092 aliments, dont 794 à l'énergie calculée depuis leurs macros, `kcalComputed: true`, ADR 0016), pas encore branchée dans le déploiement — voir `docs/product/nutrition.md`, « Base d'aliments » | Post-Étape 7, import sur le serveur à faire |
| Scan d'assiette | **Livré, modèle à poser** — `POST /api/v1/nutrition/meal-scans` (multipart : `file` JPEG, mêmes règles que la photo d'un repas, et `id` UUID né sur l'appareil ; JPEG de base ou progressif en 8 bits, 4 096 px de côté au plus, 415 sinon ; 202, idempotent : rejoué, il rend le même scan sans nouvelle analyse), `GET /nutrition/meal-scans/:id` (`{ id, status: PENDING \| DONE \| FAILED, items: [{ seen, grams, food \| null }], error }`, `meta.source` = mention CIQUAL ; 404 inconnu ou d'un autre compte) — le modèle de vision des workers du coach (`COACH_VISION_MODEL`, 503 sans lui) reconnaît aliments et grammes, la table CIQUAL donne les valeurs ; entitlement `ai_coaching`, `COACH_MEAL_SCANS_PER_DAY` par jour (429 au-delà, rendu si le scan échoue de notre fait, gardé si le modèle refuse l'image), 10 envois par minute ; résultat gardé une heure dans Redis, jamais la photo — voir ADR 0015 et `docs/product/nutrition.md`, « Scan d'assiette » | Post-Étape 7 ✅ |
| Produits scannés | **Livré** — `GET /api/v1/nutrition/products/:barcode` (EAN-13, EAN-8, UPC-A, GTIN-14, chiffre de contrôle vérifié sinon 400 ; lu dans Open Food Facts PAR L'API, jamais par l'appareil, réponse gardée dans Redis : un mois si trouvé, un jour si inconnu ; UPC-A ramené à l'EAN-13 ; 404 `PRODUCT_NOT_FOUND` inconnu, sans énergie lisible ou fiche inexploitable ; 429 au-delà de 10 codes jamais vus par minute et par personne ; 503 base injoignable, pause de 30 s si elle se dit saturée (429, 503) ou après 3 pannes dans la minute ; plafond commun de 80 lectures par minute chez Open Food Facts ; réponse bornée à 256 Kio ; 60 requêtes par minute ; `meta.source` = mention ODbL) — voir `docs/product/nutrition.md`, « Code-barres d'un produit » | Post-Étape 7 ✅ |
| Notifications | **Livré** — `POST /api/v1/notifications/device-tokens` (204, enregistrement rejouable ; le jeton est rattaché à la session qui l'enregistre et supprimé quand elle est révoquée — appareil déconnecté, mot de passe changé ou réinitialisé, compte repris par la connexion sociale, suspension ; une session expirée ne reçoit plus rien), `DELETE /notifications/device-tokens` (204, à la déconnexion), `GET /notifications/preferences` (toutes les familles ; jamais réglée = acceptée), `PATCH /notifications/preferences` (204, refus respecté À L'ENVOI côté serveur) ; l'envoi part via FCM, voir `docs/product/notifications.md` | Post-Étape 7 ✅ |

Pour une ligne `Livré`, la signature fait foi dans le tableau détaillé de son
domaine, plus bas, et dans Swagger (`/api/docs`, hors production) ; le résumé
de la ligne cadre le périmètre, il ne remplace pas la signature. Pour une
ligne qui reste une cible, chemins, DTO et réponses se fixeront à
l'implémentation.

### Endpoints livrés — authentification (Étape 2)

Tous enveloppés (`{ data, meta, requestId }` / enveloppe d'erreur) et
authentifiés par le guard global sauf mention `public`. Les endpoints
sensibles à l'abus (`register`, `login`, `verify-email`, `forgot-password`,
`reset-password`) portent un throttle renforcé (10 requêtes / 60 s) en plus du
rate limiting global.

**Où mènent les liens des e-mails.** `register` et `resend-verification`
envoient un lien `${PUBLIC_APP_URL}/verify-email?token=…`, `forgot-password`
un lien `${PUBLIC_APP_URL}/reset-password?token=…`. Ces deux pages sont des
**pages web publiques** servies par l'application Next.js (`apps/admin`,
groupe de routes `src/app/(public)`, sans coquille d'administration) : la
première poste le jeton sur `POST /auth/verify-email` dès son ouverture, la
seconde affiche le formulaire de nouveau mot de passe et poste sur
`POST /auth/reset-password`. `PUBLIC_APP_URL` doit donc désigner l'URL
publique de cette application web (en local `http://localhost:3001`), jamais
celle de l'API. Voir [`docs/architecture/admin.md`](../architecture/admin.md).

| Endpoint | Statuts | Notes |
| --- | --- | --- |
| `POST /api/v1/auth/register` (public) | 201, 400, 409 | Ouvre une session ; envoie l'e-mail de vérification |
| `POST /api/v1/auth/login` (public) | 200, 401, 429 | 401 générique (anti-énumération) ; 429 en cas de verrouillage. L'essai est réservé AVANT la vérification (`LockoutService.reserveAttempt`) : une rafale simultanée, même venue de mille adresses IP, n'obtient pas plus de `AUTH_MAX_LOGIN_ATTEMPTS` vérifications |
| `POST /api/v1/auth/social` (public) | 200, 400, 401, 429, 503 | Connexion Apple/Google. Le jeton d'IDENTITÉ est vérifié côté serveur (signature du fournisseur, émetteur, audience, expiration) ; la session émise est celle de la connexion par e-mail. Identité connue → connexion ; adresse **vérifiée par le fournisseur** d'un compte existant → rattachement ; sinon création sans mot de passe. 401 si l'adresse n'est pas garantie vérifiée. 503 tant que le fournisseur n'est pas configuré (`GOOGLE_OAUTH_CLIENT_IDS`, `APPLE_OAUTH_AUDIENCES`) — voir `docs/deployment/connexion-sociale.md` |
| `POST /api/v1/auth/refresh` (public) | 200, 401 | Rotation ; réutilisation détectée → session révoquée |
| `POST /api/v1/auth/logout` | 204, 401 | Révoque la session courante |
| `POST /api/v1/auth/verify-email` (public) | 204, 401 | Jeton à usage unique ; **consommateur : page web `/verify-email`** (aucun écran mobile) |
| `POST /api/v1/auth/resend-verification` | 204, 429 | Sans effet si déjà vérifié ; **cadence par compte** : rien ne part si un lien est parti il y a moins de 60 s, ni au-delà de 5 liens en 24 h (toujours 204, rien à apprendre en insistant) ; chaque nouveau lien invalide les précédents ; limite par adresse IP : 3 appels / 10 min (429) ; **consommateur : mobile** (rappel « Adresse e-mail non vérifiée » du profil) |
| `POST /api/v1/auth/forgot-password` (public) | 202 | Réponse identique que le compte existe ou non, et que le lien parte ou non ; **cadence par compte** : rien ne part si un lien est parti il y a moins de 60 s, ni au-delà de 5 liens par fenêtre égale à la validité d'un lien (`PASSWORD_RESET_TTL_MINUTES`) ; les liens ne s'invalident pas entre eux, ils tombent tous dès que l'un sert |
| `POST /api/v1/auth/reset-password` (public) | 204, 401 | Révoque **toutes** les sessions ; **consommateur : page web `/reset-password`** (aucun écran mobile) |
| `POST /api/v1/auth/change-password` | 204, 401, 429 | Révoque les autres sessions et leurs jetons push ; **429 après `AUTH_MAX_LOGIN_ATTEMPTS` mots de passe actuels erronés**, pendant `AUTH_LOCKOUT_MINUTES` (compteur de re-authentification propre au compte, distinct de celui de la connexion) ; limite par IP 10/min ; **consommateur : mobile** (Profil → Réglages → Compte → « Changer mon mot de passe ») |
| `GET /api/v1/auth/sessions` | 200 | Appareils connectés (`current` sur la session appelante) |
| `DELETE /api/v1/auth/sessions/:id` | 204, 404 | Déconnexion d'un appareil — ses jetons push sont supprimés avec la session |
| `DELETE /api/v1/auth/sessions` | 204 | Déconnexion de tous les autres appareils (et de leurs jetons push) |
| `GET /api/v1/users/me` | 200, 401 | Profil de l'utilisateur connecté |
| `PATCH /api/v1/users/me` | 200, 400 | `displayName`, `locale`, `timezone` |
| `DELETE /api/v1/users/me` | 200, 401, 409, 429, 503 | **Consommateur : mobile** (Profil → Réglages → Compte → « Supprimer mon compte », geste exigé par Google Play et l'App Store). Mot de passe requis. **D'abord**, l'abonnement Stripe qui prélève encore (actif, en essai, en retard de paiement) est résilié chez Stripe ; s'il ne l'est pas, **503** `SERVICE_UNAVAILABLE` au message écrit pour la personne (« On n’a pas pu arrêter ton abonnement, réessaie dans un instant ; ton compte n’est pas supprimé. ») et RIEN n'est supprimé. Puis, en une transaction : sessions supprimées avec leurs refresh tokens (adresse IP, user-agent et nom d'appareil partent avec le compte), compte `DELETED`, adresse et code ami réécrits en valeurs tombales, profil personnel effacé, jetons d'appareil et identités externes (Apple, Google) supprimés, abonnements résiliés passés `CANCELED`, retrait immédiat de la ligue, des défis entre amis et du fil d'encouragements (`CommunityWithdrawalService`). L'adresse redevient disponible pour une nouvelle inscription. **200** `{ data: { storeSubscriptionStillActive } }` (`AccountDeletionResult`, 204 avant le 27 septembre 2026) : `true` quand un abonnement de magasin (App Store, Play Store) court encore, que seul le magasin peut résilier — l'appli le dit. Même verrouillage de re-authentification que `change-password` (429), limite par IP 10/min. **409** pour un compte sans mot de passe (créé par une connexion Apple ou Google) : le message renvoie à « Mot de passe oublié », qui en pose un. L'historique du compte est ensuite effacé définitivement par la purge quotidienne (`dist/cli/deleted-accounts-purge`, 30 jours par défaut), ou tout de suite sur demande écrite (`--compte-actif`, `--compte`) |

### Endpoints livrés — modèles de séance (Étape 4)

Un **modèle de séance** est un document *prescriptif* réutilisable (« ce qui
est prévu »), distinct de la séance *réalisée*. Contrat complet et décisions
argumentées : [`docs/product/workout-templates.md`](../product/workout-templates.md).

| Endpoint | Statuts | Notes |
| --- | --- | --- |
| `GET /api/v1/workout-templates` | 200, 401 | Mes modèles, `updatedAt DESC, id DESC`, pagination `cursor` + `limit` ; `meta.nextCursor`/`hasMore` |
| `GET /api/v1/workout-templates/:id` | 200, 401, 404 | Détail complet, exercices et séries prévues ordonnés. **404 dans les trois cas** : inconnu, supprimé, ou appartenant à autrui |
| `PUT /api/v1/workout-templates/:id` | 200, 201, 400, 401, 404, 409 | **Unique écriture** : le corps décrit l'état complet, le serveur y fait converger la base en une transaction. **201** à la création, **200** au remplacement |
| `DELETE /api/v1/workout-templates/:id` | 204, 401, 404 | Suppression **logique**, rejouable : modèle inconnu ou déjà supprimé → 204 ; modèle d'autrui → 404 |

Ce que le `PUT` garantit, et pourquoi le mobile peut le rejouer sans état :

- **Tous les identifiants viennent de l'appareil** (modèle, lignes d'exercice,
  séries prévues) et sont conservés tels quels : rejouer le même corps redonne
  exactement le même état, sans journal de clés d'idempotence côté serveur.
- **Les positions ne sont jamais transmises** : l'ordre des tableaux JSON fait
  foi, le serveur écrit `position = index`. Un client ne peut donc produire ni
  trou ni doublon de position.
- **Le nom d'exercice est résolu comme pour les séries** : si `exerciseId`
  désigne un exercice **publié**, son nom du catalogue gagne ; sinon la ligne
  devient un exercice libre porté par `exerciseName` trimé. Les deux absents →
  `400 VALIDATION_ERROR`.
- **Le contenu est remplacé physiquement** (lignes et séries prévues) dans la
  transaction : ce n'est pas de l'historique. `lastUsedAt` et `deletedAt` ne
  sont jamais touchés par un `PUT` — et un modèle supprimé ne ressuscite pas
  (404).
- Erreurs : `400` (bornes, `exercises` vide ou > 30, > 20 séries par exercice,
  identifiant dupliqué dans le corps), `404` (modèle supprimé logiquement),
  `409` (`:id` appartient à un autre compte).

Effets sur les endpoints de séance existants, **additifs et non cassants** :

| Route | Ajout | Règle |
| --- | --- | --- |
| `POST /workout-sessions` | `templateId`, `templateName` (facultatifs) | La création **n'échoue jamais** à cause du modèle : `templateId` inconnu, supprimé ou à autrui est ignoré (`templateId: null`) et le `templateName` du client est conservé. Sinon, le nom **serveur** est retenu et `lastUsedAt` est daté dans la même transaction |
| `POST /workout-sessions` | `plan[]` (facultatif, ≤ 600 entrées) | Le **plan copié du modèle au lancement**, écrit dans la transaction de création : un rejeu l'annule avec elle, donc jamais de doublon. Un `exerciseId` inconnu dégrade la prévision en exercice libre (`exerciseId: null`, nom conservé) plutôt que de refuser la séance. Transmis à la création **seulement** — le plan est figé |
| `GET /workout-sessions/:id` | `plan[]` | Le plan stocké, trié par (exercice, série), avec `doneSetId` et `skipped`. C'est ce qui permet de reprendre la séance sur un autre appareil avec ses cibles |
| `POST /workout-sessions/:id/sets` | `plannedReps`, `plannedWeightKg` (facultatifs) | La cible **affichée** au moment de la validation. La déviation est normale : une série faite à 7 reps pour 8 prévues s'enregistre sans erreur |
| `POST /workout-sessions/:id/sets` | `planItemId` (facultatif) | Apparie la série à la prévision qu'elle honore. Inconnu, déjà honoré ou d'une autre séance : **ignoré**, jamais bloquant — la série est le fait, l'appariement un confort d'affichage |
| `POST /workout-sessions/:id/plan/skip` | *(nouvelle route)* | Passe des prévisions (`planItemIds[]`). Idempotent, et sans effet sur celles déjà honorées par une série : un fait acquis ne se « saute » pas après coup. `404` si la séance appartient à autrui |
| `PATCH /workout-sets/:id` | — | **Ne les accepte pas** (400) : corriger une série corrige le fait réalisé, la cible affichée à l'instant de la validation n'est pas réécrivable |

Journalisation : un log Pino `info` par écriture (`workout_template.saved`,
`workout_template.deleted`) avec `templateId`, `exercisesCount`,
`plannedSetsCount`, corrélé au `requestId` — **jamais** le contenu des notes.
Pas d'entrée `AuditLog` : ce journal est réservé aux événements de sécurité et
aux actions d'administration.

### Endpoints livrés — programmes multi-semaines

Un programme dit **quand** s'entraîner ; le modèle de séance dit **quoi**
faire. Le programme ne duplique donc aucun exercice : chaque jour renvoie à un
modèle existant, ou n'annonce qu'un intitulé (repos, activité libre).

| Endpoint | Statuts | Notes |
| --- | --- | --- |
| `GET /api/v1/programs` | 200, 401 | Mes programmes, `updatedAt DESC`, pagination `cursor` + `limit` |
| `GET /api/v1/programs/:id` | 200, 401, 404 | Jours triés (semaine, puis jour). **404 dans les trois cas** : inconnu, supprimé, ou à autrui |
| `PUT /api/v1/programs/:id` | 200, 201, 400, 401, 403, 404, 409 | **Unique écriture** : le corps décrit l'état complet. **201** à la création, **200** au remplacement. **409** si le corps change le jour d'une case honorée par une séance TERMINÉE : sa place dans la grille (« Cette séance est déjà faite… ») ou, pour un programme daté, sa DATE par un `startsOn` déplacé dans une autre semaine (« … son premier jour ne peut plus changer que dans la même semaine. »). Donner sa première date au programme, ou la retirer, reste permis |
| `DELETE /api/v1/programs/:id` | 204, 401, 404 | Suppression **logique**, rejouable ; programme d'autrui → 404 |

Ce que le `PUT` garantit :

- **Les identifiants viennent de l'appareil** (programme et jours) : rejouer le
  même corps redonne exactement le même état, sans journal d'idempotence — et
  un programme se crée hors ligne.
- **Le contenu est remplacé physiquement** dans la transaction. Un programme
  supprimé ne ressuscite pas (404).
- **Un seul programme actif** par compte : activer le suivant désactive le
  précédent dans la MÊME transaction, sinon deux plans « en cours »
  coexisteraient le temps d'un aller-retour.
- **Un modèle inconnu, supprimé ou appartenant à autrui ne fait pas échouer
  l'enregistrement** : la case garde son intitulé et perd son lien. Le plan
  reste lisible, ce qui compte plus que le lien.
- Erreurs : `400` (semaine hors du plan, deux entrées sur la même case — refusé
  ici pour donner un message lisible plutôt qu'un 500 de PostgreSQL), `403`
  (plafond du plan gratuit), `409` (identifiant pris par un autre compte).

Le plafond du plan gratuit (`PROGRAM_FREE_LIMIT`) ne s'applique **qu'à la
création** : un compte redevenu gratuit garde ses programmes et peut les
modifier, il ne peut simplement plus en ajouter. C'est une **décision
serveur**, réévaluée à chaque écriture — le client ne fait jamais ce calcul.

### Endpoints livrés — médias (administration)

**Tout fichier servi par l'application entre par ici.** Photo d'exercice
aujourd'hui, maillage 3D demain : même dépôt, même stockage objet, même URL.
Rien n'est embarqué dans l'application, donc ajouter une illustration ne
demande aucune livraison. Décision et alternatives écartées :
[ADR 0009](../decisions/0009-use-object-storage-for-media.md).

Toutes ces routes exigent un **jeton d'administration** (audience dédiée) et la
permission indiquée.

| Endpoint | Permission | Statuts | Notes |
| --- | --- | --- | --- |
| `GET /api/v1/admin/exercises` | `exercise:read` | 200, 403 | Catalogue du back-office : **publiés ET non publiés**, recherche `search` sur nom/slug, pagination par curseur. Chaque ligne porte le média **entier** (nom du fichier, dimensions), pas seulement son URL |
| `POST /api/v1/admin/media` | `media:write` | 201, 400, 403, 413, 415 | `multipart/form-data` : `id` (**UUID fourni par l'admin**), `kind` (`IMAGE`/`MESH_3D`/`VIDEO`), `file`. **Rejouable** : le même `id` renvoie le média existant sans second dépôt |
| `GET /api/v1/admin/media` | `media:read` | 200, 403 | Bibliothèque, du plus récent au plus ancien, filtrable par `kind` |
| `DELETE /api/v1/admin/media/:id` | `media:write` | 204, 400, 403, 404 | Suppression **logique** ; **400 tant qu'un exercice référence le média** |
| `PUT /api/v1/admin/exercises/:id/image` | `exercise:write` | 204, 400, 403, 404 | `{ "mediaId": "<uuid>" }` — `null` détache |
| `PUT /api/v1/admin/exercises/:id/mesh` | `exercise:write` | 204, 400, 403, 404 | Idem pour le maillage 3D |

Ce que ces routes garantissent :

- **L'identifiant vient de l'administration**, et c'est lui qui fait la clé de
  stockage (`image/<uuid>.webp`) — jamais le nom du fichier déposé. Un envoi
  relancé après une coupure réseau ne crée donc ni doublon en base ni second
  objet.
- **Le genre et le type MIME doivent concorder** : un `model/gltf-binary`
  annoncé `IMAGE` est refusé en `415`, et un média `MESH_3D` ne peut pas être
  rattaché comme photo (`400`). Une fiche cassée ne s'installe pas par erreur.
- **Deux plafonds** : `MEDIA_MAX_UPLOAD_BYTES` (métier, configurable, `413`) et
  un plafond de transport coupé pendant la réception.
- **Le rattachement invalide le cache du catalogue** : la photo apparaît à la
  requête suivante, pas une heure plus tard.
- **Toutes ces actions sont auditées** (`admin.media_uploaded`,
  `admin.media_deleted`, `admin.exercise_media_attached`,
  `admin.exercise_media_detached`).

Côté mobile, le catalogue expose l'URL publique et **jamais** la clé de
stockage : `imageUrl` sur `ExerciseSummary` (donc aussi sur le détail),
`meshUrl` sur `ExerciseDetail`. Les deux valent `null` tant qu'aucun média
n'est rattaché — l'écran retombe alors sur son repli.

`imageUrl` est **consommé** par l'application (vignette de la carte et en-tête
de la fiche), avec cache disque et repli hors ligne — voir
[`docs/architecture/mobile.md`](../architecture/mobile.md). `meshUrl` est servi
mais pas encore affiché : rien ne rend de maillage 3D aujourd'hui.

## Swagger et client typé

- **Swagger / OpenAPI** : l'API expose sa documentation interactive sur
  `/api/docs` (`@nestjs/swagger`, schéma d'auth Bearer déjà déclaré pour
  l'Étape 2). Désactivée en production par défaut.
- **Contrats partagés (aujourd'hui)** : les clients TypeScript (admin)
  consomment directement les schémas Zod de `packages/api-contracts`
  (enveloppes, contrats `/health`) — mêmes types des deux côtés du réseau.
- **Client typé généré (cible)** : à mesure que les routes métier arrivent,
  un client TypeScript sera généré depuis le document OpenAPI produit par
  Swagger (export JSON en CI, puis génération type `openapi-typescript`),
  afin que l'admin — et tout futur consommateur — soit typé de bout en bout
  sans duplication manuelle des contrats.
