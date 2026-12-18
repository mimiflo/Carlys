# ADR 0018 — Flux en direct : la ville de l'admin écoute l'API

## Statut

Acceptée — 2026-12-18, à la demande du propriétaire (« la relier directement
au site du staging admin, et que les flux soient en direct avec ce qui passe
dans l'appli »).

**Mise à jour du 18 décembre 2026.** On ne mesure plus que ce qu'on regarde,
à la demande du propriétaire (« si personne ne regarde, ça sert à rien, car
je vais le mettre en production après aussi ») :

- chaque exemplaire demande à Redis toutes les deux secondes si le relais est
  abonné au canal des lots (`PUBSUB NUMSUB`) ; il ne s'abonne au canal
  interne, ne regroupe et ne publie que dans ce cas, et s'arrête dix
  secondes après la dernière console ;
- Prisma n'est plus écouté par ses évènements `query`, qui ne s'éteignent
  jamais une fois demandés : +6 à 15 % de calcul par requête selon sa forme,
  même sans spectateur (mesuré sur PostgreSQL local). Une extension de requête
  (`prisma-traffic.ts`) chronomètre chaque opération seulement pendant qu'on
  regarde ; le reste du temps, son coût se confond avec le bruit de mesure.
  Elle compte une opération Prisma là où les évènements comptaient chaque
  requête SQL, et une opération en échec part en rouge ;
- côté console, un onglet caché plus de trente secondes ferme son flux et le
  rouvre au retour : un onglet oublié ne garde pas la mesure allumée.

## Contexte

La carte des flux (une ville 3D dont les ponts sont les chemins de requête)
vivait en Artifact privé sur claude.ai et n'animait qu'une illustration. Le
propriétaire veut y voir le trafic RÉEL de la recette. Trois contraintes :

- un Artifact claude.ai ne joint aucun serveur, et la console refuse d'être
  encadrée (`frame-ancestors 'none'`) : la ville doit vivre DANS l'admin ;
- l'API tourne en plusieurs exemplaires derrière Nginx : l'exemplaire qui
  sert l'administrateur ne voit que son propre trafic ;
- le trafic touche des données personnelles : rien de ce qui part vers la
  console ne doit permettre de reconnaître quelqu'un.

## Décision

1. **Une page de l'admin, `/flux`**, protégée par une permission nouvelle,
   `traffic:read`, accordée au super-administrateur par une migration de
   données (la synchronisation RBAC ne tourne qu'à la main, ADR 0017).
2. **Collecte par `node:diagnostics_channel`** (bibliothèque standard) : les
   points de mesure publient sur le canal `carlys:trafic` —
   l'intergiciel des métriques HTTP, le client Redis partagé (au seul point
   `sendCommand` de `RedisService`), Prisma (une extension de requête) et, autour
   des appels sortants, `tracked` / `trackedFetch`
   (`common/traffic/traffic-channel.ts`) : e-mails, Stripe, Open Food Facts,
   workers du coach, FCM, vérification des jetons Google et Apple, et S3 par
   un intergiciel du SDK. Sans abonné, une publication ne coûte qu'un test :
   désactivé (`LIVE_TRAFFIC_ENABLED=false`, le défaut), personne ne s'abonne.
3. **Redis pub/sub entre exemplaires** : pendant qu'un administrateur
   regarde, chaque exemplaire publie un lot toutes les 250 ms sur
   `carlys:trafic:lots` par une connexion dédiée ; l'abonnement du relais (une
   autre connexion) n'existe que dans ce cas, et c'est lui que chaque
   exemplaire interroge pour savoir s'il doit mesurer.
4. **SSE** (`GET /api/v1/admin/traffic/stream`, émetteur commun de
   l'ADR 0012) : le navigateur lit le flux par `fetch` avec son jeton
   (un `EventSource` ne peut pas envoyer d'en-tête). Le flux se ferme après
   deux minutes : la reconnexion réauthentifie (les gardes ne jouent qu'à
   l'ouverture).
5. **three.js 0.147, figé**, chargé par la seule page `/flux` (import
   dynamique). C'est la version sur laquelle l'éclairage et les matériaux de
   la ville ont été calibrés ; la monter impose de recalibrer (unités de
   lumière physiques depuis r155, morceaux de shaders renommés).

## Raisons

- `diagnostics_channel` évite de passer un collecteur dans le constructeur
  d'une dizaine de clients (et de réécrire leurs tests), et ne coûte rien
  quand personne n'écoute.
- Les appels sortants sont chronométrés là où ils partent, plutôt que lus
  sur les canaux `undici:*` et `http.client.*` de Node et classés par hôte :
  FCM passe par HTTP/2 (que ces canaux ne voient pas), et le genre d'un appel
  se lit mieux à son origine qu'en devinant d'après un nom d'hôte.
- Redis est déjà partagé par tous les exemplaires ; le pub/sub n'écrit rien.
- SSE suffit : le flux ne va que dans un sens, et l'API sait déjà en servir
  derrière Nginx (`X-Accel-Buffering: no`).

## Avantages

- Aucune donnée stockée, aucune donnée personnelle transmise.
- Coût nul quand c'est désactivé (production), et allumé tant que personne
  ne regarde : une commande Redis toutes les deux secondes par exemplaire.
- Les comptes sont exacts même quand les détails sont échantillonnés.

## Inconvénients

- Une version de three.js ancienne, figée jusqu'à un recalibrage.
- Les tours de la ville viennent d'un instantané du code
  (`scripts/ville_du_code.py`), pas du code déployé.
- Une requête n'apparaît qu'une fois terminée (sa durée est connue) : une
  requête très longue s'affiche à sa fin.

## Conséquences

- Nouvelle variable `LIVE_TRAFFIC_ENABLED` (schéma Zod, `staging.conf`).
- Deux connexions Redis de plus par exemplaire quand c'est activé (une pour
  publier, une pour écouter pendant qu'on regarde).
- Les Dart et le mobile ne changent pas : l'origine d'une requête se déduit
  de sa route et de l'en-tête `Origin` qu'un navigateur envoie et pas l'appli.
