# Manifeste : qui appelle quoi

Chaque route livrée par l'API déclare ici son **consommateur**. Ce n'est pas
une commodité : `docs/api/README.md` a pu annoncer « Livré » des routes que
personne n'appelait, pendant des mois, sans qu'aucune vérification ne s'en
aperçoive — six d'un coup au moment de l'audit du 3 septembre 2026.

Une route sans client n'est pas forcément un défaut. C'est toujours une
**décision**, et une décision doit être écrite, motivée et datée.

## Comment ce fichier est tenu

`apps/api/test/route-clients.e2e-spec.ts` engendre le document OpenAPI — la
même source que `/api/docs`, produite comme dans `main.ts` — et compare
l'ensemble méthode + chemin à ce tableau :

- une route livrée sans ligne ici **fait échouer le test** ;
- une ligne qui ne correspond plus à aucune route **fait échouer le test** ;
- une route déclarée deux fois **fait échouer le test**.

Ce que le test ne fait PAS : vérifier que le consommateur déclaré appelle
vraiment la route. Cela reste une lecture humaine, faite au moment où la ligne
est écrite ou modifiée. Quand tu ajoutes une route, ajoute sa ligne dans le
même commit ; quand tu branches un client sur une route orpheline, corrige sa
ligne dans le même commit.

Les chemins sont ceux que **déclarent les contrôleurs**, sans le préfixe
global `/api/v1` que `configureApp` ajoute à l'exécution (les routes de santé,
elles, vivent réellement hors préfixe). Les paramètres portent la notation
OpenAPI : `{id}`.

## Les consommateurs

| Étiquette | Ce que c'est |
| --- | --- |
| **mobile** | L'application Flutter (`apps/mobile`). |
| **admin** | Le back-office Next.js authentifié (`apps/admin`, `src/lib/admin-api.ts`). |
| **web-public** | Les pages ouvertes d'`apps/admin` (`src/app/(public)`), celles qu'un lien d'e-mail ouvre dans un navigateur. |
| **externe** | Un prestataire qui appelle Carlys, pas l'inverse (webhooks signés). |
| **supervision** | L'orchestrateur et la métrologie, jamais un écran. |
| **aucun** | Personne, aujourd'hui. La raison et la date sont dans la colonne de droite. |

## Le tableau

### Santé et supervision

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /health` | **supervision**, **admin** | orchestrateur / supervision ; et `apps/admin`, page d'accueil (`src/components/api-status.tsx`, toutes les 15 s, sans jeton) |
| `GET /health/live` | **supervision** | orchestrateur / supervision |
| `GET /health/ready` | **supervision** | orchestrateur / supervision |
| `GET /metrics` | **supervision** | Prometheus — exposition protégée par `MetricsAuthGuard`, hors préfixe de version |
| `GET /internal/ai/health` | **supervision** | exploitation — état de la passerelle du coach (workers, file, temps moyens, erreurs de la dernière heure, ADR 0013) ; même garde que `/metrics` |
| `GET /internal/ai/metrics` | **supervision** | Prometheus — les seules séries `carlys_api_ai_*` ; même garde que `/metrics` |

Trois routes manquent au test, et elles sont ci-dessus : `GET /metrics` et
les deux `GET /internal/ai/*` portent `@ApiExcludeController()`, donc elles ne
figurent PAS dans le document OpenAPI que `route-clients.e2e-spec.ts` compare à
ce tableau. Le test ne peut ni réclamer leur ligne ni la voir disparaître ;
celle de `/metrics` a manqué depuis sa livraison.
C'est le seul angle mort du mécanisme : une route exclue de Swagger se
déclare ici à la main.

`GET /health` a DEUX consommateurs, et c'est le seul cas du tableau :
l'orchestrateur, et l'accueil du back-office, qui l'interroge toutes les
15 secondes pour afficher « en service » ou « indisponible » par composant
(le détail d'une panne ne quitte plus l'API : un composant en panne y vaut
`{ status: 'down', error: 'injoignable' }`). La fermer au public dans Nginx,
ou la restreindre à l'orchestrateur, casserait cet indicateur.

### Authentification

| Route | Consommateur | Où |
| --- | --- | --- |
| `POST /auth/change-password` | **mobile** | apps/mobile |
| `POST /auth/forgot-password` | **mobile** | apps/mobile |
| `POST /auth/login` | **mobile** | apps/mobile |
| `POST /auth/logout` | **mobile** | apps/mobile |
| `POST /auth/refresh` | **mobile** | apps/mobile |
| `POST /auth/register` | **mobile** | apps/mobile |
| `POST /auth/resend-verification` | **mobile** | apps/mobile |
| `POST /auth/reset-password` | **web-public** | apps/admin (pages publiques) |
| `POST /auth/social` | **mobile** | apps/mobile (boutons Apple et Google) |
| `DELETE /auth/sessions` | **mobile** | apps/mobile |
| `GET /auth/sessions` | **mobile** | apps/mobile |
| `DELETE /auth/sessions/{id}` | **mobile** | apps/mobile |
| `POST /auth/verify-email` | **web-public** | apps/admin (pages publiques) |

### Utilisateur courant

| Route | Consommateur | Où |
| --- | --- | --- |
| `DELETE /users/me` | **mobile** | apps/mobile |
| `GET /users/me` | **mobile** | apps/mobile |
| `GET /users/me/training` | **mobile** | apps/mobile |
| `PATCH /users/me` | **mobile** | apps/mobile |

### Catalogue d’exercices

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /equipment` | **mobile** | apps/mobile — `equipmentCatalogProvider`, lu par l’écran de préparation d’entraînement (choix du matériel disponible). La ligne annonçait « aucun » depuis le 7 septembre 2026 : l’écran est arrivé après, et personne n’a corrigé le manifeste dans le même commit. Le back-office, lui, lit `/admin/equipment`. |
| `GET /exercises` | **mobile** | apps/mobile |
| `GET /exercises/{idOrSlug}` | **mobile** | apps/mobile |
| `GET /muscle-groups` | **mobile** | apps/mobile |

### Séances et séries

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /workout-sessions` | **mobile** | apps/mobile |
| `POST /workout-sessions` | **mobile** | apps/mobile |
| `GET /workout-sessions/{id}` | **mobile** | apps/mobile |
| `PATCH /workout-sessions/{id}` | **mobile** | apps/mobile — opération `session.update` (effort perçu donné au bilan, novembre 2026) |
| `POST /workout-sessions/{id}/abandon` | **mobile** | apps/mobile |
| `POST /workout-sessions/{id}/complete` | **mobile** | apps/mobile |
| `POST /workout-sessions/{id}/plan/skip` | **mobile** | apps/mobile |
| `POST /workout-sessions/{id}/sets` | **mobile** | apps/mobile |
| `DELETE /workout-sets/{id}` | **mobile** | apps/mobile |
| `PATCH /workout-sets/{id}` | **mobile** | apps/mobile — corriger une série d’une séance TERMINÉE. Distinct du POST, qui est un upsert idempotent par identifiant : rejoué, il rend la série sans la modifier. |

### Modèles de séance

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /workout-templates` | **mobile** | apps/mobile |
| `DELETE /workout-templates/{id}` | **mobile** | apps/mobile |
| `GET /workout-templates/{id}` | **mobile** | apps/mobile |
| `PUT /workout-templates/{id}` | **mobile** | apps/mobile |

### Programmes

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /programs` | **mobile** | apps/mobile |
| `DELETE /programs/{id}` | **mobile** | apps/mobile |
| `GET /programs/{id}` | **mobile** | apps/mobile |
| `PUT /programs/{id}` | **mobile** | apps/mobile |
| `GET /programs/{id}/calendar` | **mobile** | apps/mobile |
| `PUT /programs/{id}/calendar/days/{dayId}/session` | **mobile** | apps/mobile |
| `PUT /programs/{id}/generate` | **mobile** | apps/mobile |

### Progression et mesures

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /body-metrics` | **mobile** | apps/mobile |
| `POST /body-metrics` | **mobile** | apps/mobile |
| `PATCH /body-metrics/{id}` | **mobile** | apps/mobile |
| `DELETE /body-metrics/{id}` | **mobile** | apps/mobile |
| `GET /progress/timeline` | **mobile** | apps/mobile — la frise ; quatre sources fusionnées, curseur `(date, id)` |
| `POST /progress/milestones` | **mobile** | apps/mobile — reprise du journal de récompenses, la plus ancienne date gagne |
| `GET /progress/lifetime` | **mobile** | apps/mobile — compteurs de récompense, hors plafond des 60 séances rapatriées |
| `GET /progress/exercises/{exerciseId}` | **mobile** | apps/mobile — `ExerciseProgressionScreen`, poussé depuis une ligne de record ; charge OU cardio selon les faits servis |
| `GET /progress/overview` | **mobile** | apps/mobile |
| `GET /progress/records` | **mobile** | apps/mobile |

### Nutrition

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /nutrition/meals` | **mobile** | apps/mobile |
| `POST /nutrition/meals` | **mobile** | apps/mobile |
| `GET /nutrition/meals/{id}` | **mobile** | apps/mobile — écran « Modifier ce repas », composants compris (`NutritionRepository.meal`, `MealEditorController`) |
| `PATCH /nutrition/meals/{id}` | **mobile** | apps/mobile |
| `DELETE /nutrition/meals/{id}` | **mobile** | apps/mobile |
| `PUT /nutrition/meals/{id}/photo` | **mobile** | apps/mobile — bouton appareil photo de l'écran « Ajouter / Modifier ce repas » : la photo, redressée, réduite à 1 600 px et réencodée en JPEG sans métadonnées SUR L'APPAREIL, part à l'enregistrement, après l'écriture du repas (`NutritionRepository.replaceMealPhoto`, via `NutritionActions.applyMealPhoto`) |
| `GET /nutrition/meals/{id}/photo` | **mobile** | apps/mobile — vignette de l'écran de repas : octets lus par le dépôt (`NutritionRepository.mealPhoto`, 404 = pas de photo), gardés en mémoire sous (repas, `photo.updatedAt`) par `MealPhotoCache` |
| `DELETE /nutrition/meals/{id}/photo` | **mobile** | apps/mobile — « Retirer la photo » du même écran, appliqué à l'enregistrement (`NutritionRepository.removeMealPhoto`) |
| `GET /nutrition/foods` | **mobile** | apps/mobile — feuille « Ajouter un aliment » de l'écran de repas (`FoodSearchController` → `NutritionRepository.searchFoods`, anti-rebond, deux caractères au moins, réponses dépassées jetées) ; `meta.source` (mention CIQUAL et version) affichée en pied de feuille |
| `GET /nutrition/products/{barcode}` | **mobile** | apps/mobile — tuile « Code-barres » de l'onglet Nutrition (`FoodBarcodeScannerScreen` → `ScannedProductSheet` → `NutritionRepository.productByBarcode`) ; 404 = produit inconnu, la saisie à la main est proposée ; `meta.source` (mention Open Food Facts, ODbL) affichée sous les valeurs |
| `GET /nutrition/foods/{code}` | **mobile** | apps/mobile — fiche d'un aliment de la base, exposée par le dépôt (`NutritionRepository.food`) ; la feuille de recherche ne l'appelle pas : la recherche rend déjà les valeurs pour 100 g et la mention |
| `POST /nutrition/meal-scans` | **mobile** | apps/mobile — écran « Scanner mon assiette » (tuile « Scanner un aliment ») : la photo, réduite à 512 px sur l'appareil, part avec l'identifiant du scan né sur l'appareil (`NutritionRepository.startMealScan`, via `MealScanController`) ; 202 et scan `PENDING` |
| `GET /nutrition/meal-scans/{id}` | **mobile** | apps/mobile — le même écran relit le scan toutes les 2 s jusqu'à `DONE` ou `FAILED` (`NutritionRepository.mealScan`), puis ouvre « Nouveau repas » pré-rempli |
| `GET /nutrition/metabolism` | **mobile** | apps/mobile |

### Communauté

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /community/blocks` | **mobile** | apps/mobile |
| `DELETE /community/blocks/{userId}` | **mobile** | apps/mobile |
| `POST /community/blocks/{userId}` | **mobile** | apps/mobile |
| `GET /community/challenges` | **mobile** | apps/mobile |
| `GET /community/friend-challenges` | **mobile** | apps/mobile |
| `POST /community/friend-challenges` | **mobile** | apps/mobile |
| `GET /community/friend-challenges/{id}` | **mobile** | apps/mobile |
| `POST /community/friend-challenges/{id}/accept` | **mobile** | apps/mobile |
| `DELETE /community/friend-challenges/{id}/join` | **mobile** | apps/mobile |
| `GET /community/league` | **mobile** | apps/mobile |
| `POST /community/league/join` | **mobile** | apps/mobile |
| `DELETE /community/league/join` | **mobile** | apps/mobile |
| `DELETE /community/challenges/{id}/join` | **mobile** | apps/mobile |
| `POST /community/challenges/{id}/join` | **mobile** | apps/mobile |
| `POST /community/encouragements` | **mobile** | apps/mobile |
| `DELETE /community/encouragements/{id}` | **mobile** | apps/mobile |
| `GET /community/feed` | **mobile** | apps/mobile |
| `GET /community/friend-codes/{code}` | **mobile** | apps/mobile |
| `GET /community/friends` | **mobile** | apps/mobile |
| `DELETE /community/friends/{userId}` | **mobile** | apps/mobile |
| `GET /community/profile` | **mobile** | apps/mobile |
| `PATCH /community/profile` | **mobile** | apps/mobile |
| `POST /community/quiz-answers` | **mobile** | apps/mobile |
| `GET /community/quiz-answers` | **mobile** | apps/mobile |
| `POST /community/reports` | **mobile** | apps/mobile |
| `GET /community/requests` | **mobile** | apps/mobile |
| `POST /community/requests` | **mobile** | apps/mobile |
| `POST /community/requests/{id}/accept` | **mobile** | apps/mobile |
| `POST /community/requests/{id}/decline` | **mobile** | apps/mobile |

### Coach IA

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /coach/conversations` | **mobile** | apps/mobile |
| `POST /coach/conversations` | **mobile** | apps/mobile |
| `GET /coach/conversations/{id}` | **mobile** | apps/mobile |
| `POST /coach/conversations/{id}/messages` | **mobile** (versions d'avant le flux, déjà installées ; l'appli actuelle passe par `/stream`) | apps/mobile |
| `POST /coach/conversations/{id}/messages/stream` | **mobile** | apps/mobile |
| `POST /coach/conversations/{id}/messages/{messageId}/cancel` | **mobile** (« Arrêter ») | apps/mobile |
| `POST /coach/proposals/{id}/accepted` | **mobile** | apps/mobile |
| `POST /coach/program-proposals/{id}/accepted` | **mobile** | apps/mobile |

### Abonnements et droits

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /entitlements` | **mobile** | apps/mobile |
| `POST /subscriptions/checkout` | **mobile** | apps/mobile |
| `GET /subscriptions/me` | **mobile** | apps/mobile |
| `GET /subscriptions/offers` | **mobile** | apps/mobile |
| `POST /subscriptions/portal` | **mobile** | apps/mobile |

### Notifications

| Route | Consommateur | Où |
| --- | --- | --- |
| `DELETE /notifications/device-tokens` | **mobile** | apps/mobile |
| `POST /notifications/device-tokens` | **mobile** | apps/mobile |
| `GET /notifications/preferences` | **mobile** | apps/mobile |
| `PATCH /notifications/preferences` | **mobile** | apps/mobile |

### Webhooks de paiement

| Route | Consommateur | Où |
| --- | --- | --- |
| `POST /webhooks/revenuecat` | **externe** | prestataire de paiement |
| `POST /webhooks/stripe` | **externe** | prestataire de paiement |

### Administration

| Route | Consommateur | Où |
| --- | --- | --- |
| `GET /admin/audit-logs` | **admin** | apps/admin (back-office) |
| `POST /admin/auth/login` | **admin** | apps/admin (back-office) |
| `POST /admin/auth/totp` | **admin** | apps/admin (back-office) |
| `GET /admin/auth/me` | **admin** | apps/admin (back-office) |
| `POST /admin/auth/logout` | **admin** | apps/admin (back-office) |
| `GET /admin/community/reports` | **admin** | apps/admin (back-office) |
| `PATCH /admin/community/reports/{id}` | **admin** | apps/admin (back-office) |
| `POST /admin/community/reports/{id}/decision` | **admin** | apps/admin (back-office) |
| `GET /admin/equipment` | **admin** | apps/admin (back-office) |
| `GET /admin/exercises` | **admin** | apps/admin (back-office) |
| `DELETE /admin/exercises/{id}` | **admin** | apps/admin (back-office) |
| `PATCH /admin/exercises/{id}/categories` | **admin** | apps/admin (back-office) |
| `PUT /admin/exercises/{id}/image` | **admin** | apps/admin (back-office) |
| `PUT /admin/exercises/{id}/mesh` | **aucun** (constaté le 7 septembre 2026) | Rien n’affiche de maillage 3D, ni dans l’application ni dans le back-office : la route existe pour le jour où. |
| `PATCH /admin/exercises/{id}/publication` | **admin** | apps/admin (back-office) |
| `POST /admin/exercises/{id}/restore` | **admin** | apps/admin (back-office) |
| `GET /admin/media` | **admin** | apps/admin (back-office) |
| `POST /admin/media` | **admin** | apps/admin (back-office) |
| `DELETE /admin/media/{id}` | **admin** | apps/admin (back-office) |
| `GET /admin/muscle-groups` | **admin** | apps/admin (back-office) |
| `POST /admin/muscle-groups` | **admin** | apps/admin (back-office) |
| `DELETE /admin/muscle-groups/{id}` | **admin** | apps/admin (back-office) |
| `PATCH /admin/muscle-groups/{id}` | **admin** | apps/admin (back-office) |
| `GET /admin/overview` | **admin** | apps/admin (back-office) |
| `GET /admin/traffic/stream` | **admin** | apps/admin (back-office) : page « Flux en direct » (`src/lib/traffic-stream.ts`), flux SSE lu par `fetch` avec le jeton — ADR 0018 |
| `POST /admin/users/search` | **admin** | apps/admin (back-office) : recherche d’un membre, terme et curseur dans le corps, jamais dans l’URL |
| `GET /admin/users/{id}` | **admin** | apps/admin (back-office) |
| `DELETE /admin/users/{id}/entitlements/{key}` | **admin** | apps/admin (back-office) : « Rendre la main à l'abonnement » |
| `PUT /admin/users/{id}/entitlements` | **admin** | apps/admin (back-office) |
| `PATCH /admin/users/{id}/status` | **admin** | apps/admin (back-office) |
