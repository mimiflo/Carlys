# Flux en direct — la ville Carlys branchée sur l'API

> Spécification (décembre 2026). Décisions d'architecture : ADR 0018.

## Objectif

La « Carte des flux » existait en Artifact privé sur claude.ai : une ville 3D
où chaque île est une partie de l'application et chaque pont un chemin de
requête. Ses lumières **illustraient** le chemin prévu par le code ; elles ne
mesuraient rien. Le propriétaire veut voir **ce qui passe réellement** dans
l'application, depuis l'admin de recette.

Un Artifact claude.ai ne peut joindre aucun serveur (bac à sable, pas de
réseau) ; la console d'administration, elle, parle déjà à l'API. La ville
devient donc une page de l'admin : **`/flux` — Flux en direct**.

### Ce que voit l'administrateur

- La ville (îles, tours des modules, ponts, monuments des services), avec les
  ambiances Jour / Soir / Nuit / Auto.
- Une lumière par **vraie** requête : de l'appli mobile ou de l'admin vers la
  porte Nginx puis la Cité API, et la réponse qui revient (blanche si tout va
  bien, orange pour un refus 4xx, rouge pour une panne 5xx).
- Les appels de l'API vers ses services, chacun sur son pont : PostgreSQL,
  Redis, stockage S3, phare de l'IA, banque Stripe, antenne FCM, poste SMTP,
  marché Open Food Facts, poste d'identité Google/Apple. Les webhooks Stripe
  arrivent de la banque.
- La tour du module API qui a servi la requête s'illumine.
- Un panneau : état de la connexion, requêtes par minute, erreurs, temps de
  réponse médian, et le fil des dernières requêtes (`GET /api/v1/exercises/:id
  → 200 · 34 ms`).

## Ce qui est transmis (et ce qui ne l'est jamais)

Un évènement porte : le genre (`http`, `db`, `cache`, `storage`, `llm`,
`payment`, `push`, `email`, `food`, `identity`), sa durée, s'il a réussi, et
pour une requête entrante : la méthode, le **motif** de route
(`/api/v1/users/:id`, jamais le chemin réel), le statut HTTP et l'origine
(`mobile`, `admin`, `web`, `webhook`).

Jamais : identifiant d'utilisateur, adresse IP, chaîne de requête, corps,
en-têtes, hôte d'un service tiers, texte d'une requête SQL ou d'une commande
Redis. Les sondes de santé et la collecte Prometheus sont écartées : elles ne
sont pas du trafic.

## Règles

1. **Désactivé par défaut.** `LIVE_TRAFFIC_ENABLED=true` dans
   `infrastructure/server/config/staging.conf` seulement. Désactivé, rien
   n'écoute : les points de mesure ne coûtent rien et la route rend 404.
2. **Permission `traffic:read`**, accordée au super-administrateur (migration
   de données : rien à taper sur le serveur). Le contrôle d'accès reste
   côté serveur ; le menu masque l'entrée à qui ne l'a pas.
3. **Plusieurs exemplaires d'API** : chaque exemplaire publie ses évènements
   dans Redis (pub/sub), l'exemplaire qui sert l'administrateur les relaie.
   Aucune donnée n'est stockée.
4. **Volume borné** : par exemplaire, des lots toutes les 250 ms ; les
   COMPTES sont exacts, les évènements détaillés sont échantillonnés (au plus
   une quarantaine par lot) et le lot dit combien il en a laissé de côté.
5. **Flux de deux minutes** : la connexion se ferme d'elle-même et le
   navigateur se reconnecte avec le jeton du moment. Une session révoquée ou
   expirée ne garde donc pas le flux plus de deux minutes.
6. **On ne mesure que ce qu'on regarde** (demande du propriétaire, 18
   décembre 2026, pour pouvoir l'allumer un jour en production). Allumé, un
   exemplaire ne mesure rien tant qu'aucune console n'est ouverte : il demande
   seulement à Redis, toutes les deux secondes, si quelqu'un regarde. Une
   console s'ouvre : la mesure démarre en deux secondes au plus, sur tous les
   exemplaires. La dernière se ferme : elle s'arrête dix secondes après. Un
   onglet caché plus de trente secondes ferme son flux (et le rouvre au
   retour) : un onglet oublié ne fait pas tourner la mesure sans fin.

## Contrat

`GET /api/v1/admin/traffic/stream` — Server-Sent Events (`common/http/sse.ts`).

| Évènement | Données |
| --- | --- |
| `ready` | `{}`, à l'ouverture du flux |
| `batch` | `TrafficBatch` (`packages/api-contracts/src/traffic.ts`) |
| `: ping` | commentaire toutes les 15 s |

Refus avant le premier évènement, avec leur vrai statut : 401 (session), 403
(`traffic:read`), 404 (désactivé), 503 (exemplaire en cours d'arrêt : ses
flux se ferment, la console se reconnecte ailleurs), 429 (trop de flux
ouverts sur l'exemplaire).

## Critères de réussite

- Une requête de l'appli sur la recette apparaît dans la ville en moins de
  deux secondes, sur le bon pont, avec la bonne couleur de réponse.
- Le flux n'expose aucune donnée personnelle (tests du collecteur).
- Désactivé, l'API ne s'abonne à aucun canal (test).
- Allumé, personne ne regarde : aucun point de mesure ne travaille (tests
  unitaire et e2e) ; la base n'y perd rien de mesurable.
- La page couvre chargement, hors-ligne/reconnexion, désactivé, refusé, vide
  (« aucune requête depuis 30 s »), et la réduction d'animations (la ville
  ne bouge plus, le fil reste).
- `./scripts/check.sh` et les e2e de l'API passent.

## Hors champ (v1)

Historique, alertes, filtres par route, trafic de production (une ligne de
configuration le jour où on le veut).
