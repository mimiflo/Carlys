# Capacité de l'API — mesurée au banc de charge

Combien de personnes Carlys sert-il en même temps sans que le serveur
flanche ? Ce document donne la réponse MESURÉE, la façon de la remesurer, et
ce qu'elle vaut pour le vrai serveur. Il fonde les seuils de mise à l'échelle
de [orchestration.md](orchestration.md) §4 (`CARLYS_SCALE_USERS_PER_REPLICA`,
`CARLYS_SCALE_RPS_PER_REPLICA`), qui étaient jusque-là des estimations.

## 1. En bref

Mesuré du 5 au 13 novembre 2026, sur le code de `development` (96b992c9) :

- **un exemplaire de l'API tient environ 2 400 personnes connectées à la
  fois** (≈ 290 requêtes/s, p95 260 ms) **sur UN cœur** d'un Xeon à
  2,1 GHz ; il casse vers 3 200 (370 req/s : p95 au-delà de 500 ms, puis des
  502 en cascade) ;
- **la montée est quasi linéaire** : deux exemplaires servent 400 req/s à
  p95 50 ms, trois 590 req/s à p95 57 ms ;
- **le goulot est le processeur de Node**, pas la base : à 600 req/s,
  PostgreSQL utilise un tiers de cœur au plus, le pool Prisma a en moyenne
  moins d'une connexion active sur dix, et aucune requête SQL ne dépasse
  100 ms hors `COMMIT` ;
- **seuils recalés** : `CARLYS_SCALE_USERS_PER_REPLICA=1600` et
  `CARLYS_SCALE_RPS_PER_REPLICA=200` (70 % du dernier palier sain), contre
  250 et 40 estimés jusque-là — dix fois sous la mesure ;
- **estimation** : sur un serveur de N cœurs sans coach local, N − 1
  exemplaires (six au plus) — **≈ 4 800 personnes simultanées sur 4 cœurs,
  ≈ 9 600 sur 8**, au seuil ; la rupture est un tiers plus haut (§8).

## 2. Le banc

Tout est dans `apps/api/tools/banc-charge/`, versionné :

| Fichier       | Rôle                                                                                                                                         |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `scenario.js` | le scénario [k6](https://k6.io) : un utilisateur virtuel (VU) = une personne qui a l'application ouverte                                    |
| `semer.sql`   | le jeu de données à l'échelle visée, sur une base JETABLE                                                                                    |
| `local.sh`    | la pile locale mesurée : N exemplaires de l'API buildée derrière un Nginx monté comme en production                                          |
| `banc.sh`     | les paliers : k6, échantillonnage processeur/mémoire/connexions toutes les 5 s, tableau de résultats, arrêt au premier palier qui casse       |

**Ce qu'un VU fait** (routes et corps lus dans les contrôleurs et les e2e) :

- au démarrage, UNE connexion (`POST /auth/login`, Argon2) ; puis, à chaque
  ouverture de l'application passé deux minutes, un rafraîchissement du jeton
  (`POST /auth/refresh`) ;
- à chaque ouverture, les neuf lectures de l'accueil, en parallèle comme le
  téléphone : `/users/me`, `/entitlements`, `/progress/overview`,
  `/progress/records`, `/nutrition/metabolism`, `/nutrition/meals` du jour,
  `/community/feed`, `/workout-sessions`, `/programs` ;
- puis, au hasard :
  - 40 % — une séance : catalogue (`GET /exercises`), création, 6 à 12
    séries, clôture (qui recalcule les records) ;
  - 40 % — un repas : deux recherches d'aliments (frappe puis mot entier),
    ajout d'un repas composé, relecture des repas du jour ;
  - 20 % — une visite du catalogue (liste puis trois fiches).
- des pauses de vraie personne, raccourcies : 3 à 8 s entre l'accueil et
  l'action, 15 à 30 s entre deux séries (au lieu d'une à trois minutes de
  repos), 10 à 30 s avant de rouvrir l'application. `--pause 0.5` les
  divise par deux.

Ni coach (il a son banc, `carlysctl coach-bench`), ni Open Food Facts
(service tiers). Chaque VU a sa propre adresse (`X-Forwarded-For`), sans
quoi la limite par adresse mesurerait le limiteur, pas l'API.

**Le jeu de données** (`semer.sql`, même ordre de grandeur que l'audit du
25 septembre) : 10 000 comptes au profil complet, chacun avec 20 séances
clôturées sur 120 jours (200 000 séances, 2,4 millions de séries), leurs
records, 60 repas composés (600 000) et 10 pesées. La table d'aliments
CIQUAL n'étant pas téléchargeable depuis la machine de mesure (le site de
l'Anses répondait 503 au proxy), elle est remplacée par **3 200 aliments
plausibles** — la taille de CIQUAL 2020 —, noms accentués « Base,
variante » et clé de recherche normalisée comme `normalizeFoodText` : la
recherche, un balayage séquentiel, coûte la même chose.

### Relancer le banc

```bash
# 1. k6 — binaire officiel, jamais une dépendance npm. Paquet Debian du
#    dépôt de Grafana (dl.k6.io), signature et empreinte vérifiées :
mkdir k6 && cd k6
curl -fsSO https://dl.k6.io/key.gpg
curl -fsSO https://dl.k6.io/deb/dists/stable/InRelease
curl -fsSO https://dl.k6.io/deb/dists/stable/main/binary-amd64/Packages
curl -fsSo k6.deb https://dl.k6.io/deb/dists/stable/main/binary-amd64/k6-v2.3.0-amd64.deb
gpg --homedir "$(mktemp -d)" --import key.gpg   # puis --verify InRelease : « Good signature »
grep "$(sha256sum Packages | cut -d' ' -f1)" InRelease          # l'index est signé
grep -A12 '^Version: 2.3.0$' Packages | grep SHA256; sha256sum k6.deb  # les deux égales
dpkg-deb -x k6.deb x && export K6="$PWD/x/usr/bin/k6"
#    (k6 v2.3.0, publié le 21 septembre 2026 ; e6540ad8…702bc)

# 2. Une base JETABLE, migrée, son catalogue, puis le jeu de données :
createdb -E UTF8 -T template0 carlys_charge
DATABASE_URL=postgresql://…/carlys_charge pnpm --filter @carlys/api exec prisma migrate deploy
pnpm --filter @carlys/api build
(cd apps/api && DATABASE_URL=… REDIS_URL=… JWT_ACCESS_SECRET=… node dist/cli/catalog-seed --sans-photos)
hash="$(cd apps/api && node -e "require('argon2').hash('banc-charge-mot-de-passe',{type:2,memoryCost:19456,timeCost:2,parallelism:1}).then(console.log)")"
psql -v comptes=10000 -v hash="$hash" -f apps/api/tools/banc-charge/semer.sql carlys_charge
#    Réglages du planificateur de la production (compose.yml) :
psql -c "ALTER DATABASE carlys_charge SET random_page_cost = 1.1" \
     -c "ALTER DATABASE carlys_charge SET effective_io_concurrency = 200"

# 3. La pile (un exemplaire par cœur, Nginx et k6 sur le dernier), puis les paliers :
apps/api/tools/banc-charge/local.sh demarrer 1 "postgresql://…/carlys_charge?connection_limit=10&pool_timeout=20" redis://localhost:6379/7
PGDATABASE=carlys_charge apps/api/tools/banc-charge/banc.sh --paliers 800,1600,2400,3200 --k6-coeurs 3
apps/api/tools/banc-charge/local.sh arreter
```

`banc.sh` attend 30 s sans tests, lint ni typage sur la machine avant chaque
palier, et compte ceux qui s'invitent pendant la mesure (dernière colonne).
Un palier dure la montée (une connexion Argon2 tous les 1/15 s par
exemplaire) puis 300 s de tenue ; seule la tenue est comptée dans le tableau.
Rupture : p95 au-delà de 500 ms ou plus de 1 % d'erreurs.

## 3. Ce que vaut la mesure

| | Banc | Production |
| --- | --- | --- |
| Processeur | 4 cœurs Xeon 2,1 GHz (machine virtuelle), 15 Go | inconnu à ce jour |
| Exemplaire de l'API | `node dist/main`, `NODE_ENV=production`, épinglé sur UN cœur (`taskset`) | conteneur sans borne de processeur |
| Réglages | ceux de `commun.conf` et `production.conf`, lus par `local.sh` : `connection_limit=10`, `pool_timeout=20`, `UV_THREADPOOL_SIZE=8`, `--max-old-space-size=576`, Argon2 19 Mio / t=2, journaux `info` | les mêmes |
| Devant l'API | Nginx 1.24, amont `least_conn` + `keepalive 256` + `max_conns=128`, snippets du dépôt (503 propre compris), `TRUST_PROXY_HOPS=2` | Nginx de l'hôte, derrière rtr1 |
| PostgreSQL | 16.15, partagé avec d'autres bases au repos, `random_page_cost=1.1` | 17, `max_connections=100` |
| Redis | 7.0 | 7 |
| k6 | sur la même machine, cœur 4 (avec Nginx) : 10 à 30 % d'un cœur | — |

Ce que la mesure vaut, honnêtement :

- **Un exemplaire = un cœur DE CETTE MACHINE.** Le processeur du serveur
  n'est pas connu ; un cœur récent plus rapide déplace tous les chiffres vers
  le haut, un cœur partagé ou plus lent vers le bas. C'est le débit par cœur
  qu'il faut retenir, et le remesurer sur le serveur (même banc, pointé sur
  la recette) le jour où il est connu.
- **Le banc partage la machine.** k6 et Nginx prennent jusqu'à un tiers de
  cœur ; au-delà de deux exemplaires, PostgreSQL, Nginx et k6 empiètent sur
  les cœurs de l'API : le palier à trois exemplaires est une borne BASSE.
- **Bruit.** Deux séries identiques donnent jusqu'à ±30 % sur le p95 près de
  la saturation (une machine virtuelle partagée) ; loin de la saturation,
  quelques millisecondes. Les conclusions ci-dessous ne s'appuient que sur
  des écarts qui dépassent ce bruit.
- **Les VU sont des personnes ACTIVES** (une requête toutes les 8 s environ,
  0,12 req/s). La présence que lit la mise à l'échelle compte aussi celles
  qui ont ouvert l'application il y a quatre minutes et l'ont refermée :
  chaque « utilisateur en ligne » réel pèse moins qu'un VU. Le seuil
  d'utilisateurs est donc prudent ; celui de débit, lui, ne dépend pas du
  scénario.
- **Pas de vrai CIQUAL** (§2) ni de photos : ni MinIO ni le coach ne sont dans
  la boucle, par construction.

## 4. Résultats par palier

Colonnes : débit pendant la tenue, latences de TOUTES les requêtes, erreurs
(statut inattendu ou réseau), processeur de l'API en % d'un cœur, puis
PostgreSQL. Machine au calme à chaque départ (aucun test, lint ni typage ;
charge 1 min entre 0,5 et 2,5, celle de la pile elle-même).

**Un exemplaire, scénario nominal** (`--pause 1`), avant et après les
corrections du §6, le 12 novembre :

| VU | | req/s | p50 ms | p95 ms | p99 ms | erreurs | API % cœur | PG % cœur |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 600 | avant | 189,6 | 20,1 | 87,2 | 159,8 | 0 % | 79 | 6 |
| | après | 191,0 | 20,0 | 93,1 | 172,6 | 0 % | 80 | 6 |
| 2 400 | avant | 296,5 | 80,0 | 361,3 | 13 437 | 0,6 % | 95 | < 5 |
| | après | 293,4 | 63,4 | **260,2** | **842** | **0 %** | 93 | < 5 |
| 3 200 | avant | 361,3 | 214 | 17 368 | 29 174 | 3 % | 98 | < 5 |
| | après | 371,1 | 229 | 8 943 | 24 296 | 1,8 % | 97 | < 5 |

Les paliers bas, première série (5 novembre, code d'alors, même machine
virtuelle mais autre démarrage) : 100 VU → 11,7 req/s, p95 25 ms ; 400 →
51,9 req/s, p95 22 ms ; 800 → 97,6 req/s, p95 25 ms ; 1 200 → 142 req/s,
p95 37 ms. La latence ne bouge pas tant que le cœur a du jeu.

**Mise à l'échelle, pauses divisées par deux** (`--pause 0.5`, 0,25 req/s
par VU : moins de connexions pour le même débit), après corrections, le
13 novembre :

| Exemplaires | VU | req/s | p50 ms | p95 ms | p99 ms | erreurs | API % cœur | PG % cœur | PG actives moy/max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 800 | 205,1 | 12,5 | 66,7 | 355 | 0 % | 67 | 3 | 1,3 / 10 |
| 1 | 1 200 | 296,5 | 32,4 | 131,7 | 243 | 0 % | 90 | 2 | 0,2 / 3 |
| 1 | 1 600 | 376,1 | 182 | **645** | 4 560 | 0 % | 96 | 9 | 0,2 / 2 |
| 2 | 1 600 | 397,3 | 10,1 | 49,5 | 98,5 | 0 % | 151 | 9 | 0,2 / 2 |
| 2 | 2 400 | 680 | 43 | 249 | 7 490 | **6,4 %** | 177 | < 5 | 0,6 / 3 |
| 3 | 2 400 | 593,4 | 11,6 | 57,4 | 120 | 0 % | 224 | 16 | 0,3 / 2 |
| 3 | 3 600 | 1 163 | 136 | 7 743 | 11 279 | **55 %** | 174 | < 5 | 0,2 / 4 |

Aucune attente de verrou dans PostgreSQL sur toute la série. Les résultats
bruts (k6, échantillons machine, journal de PostgreSQL) se régénèrent avec
`banc.sh`, qui les range dans `$BANC_DIR/resultats-<date>/`.

## 5. Le goulot

**Le processeur du fil principal de Node, et lui seul.** Un exemplaire
dépense environ 3 ms de processeur par requête ; à 290-300 req/s son cœur
est plein (90-95 %), la file d'attente de la boucle d'événements s'allonge,
et la latence décroche d'un coup : p95 de 130 ms à 650 ms entre 300 et
376 req/s.

Le profil processeur d'un exemplaire sous charge (`node --cpu-prof`, 2 400
VU, `BANC_NODE_ARGS` de `local.sh`) montre un coût ÉTALÉ, sans point chaud :
client Prisma 17 % (sérialisation de ses requêtes et réponses), ramasse-miettes
9 %, écriture des réponses et des journaux 7 %, Express et Nest 6 %, ioredis
3 %, pino 3 %, validation des corps 1 %. Parmi le code de Carlys, deux postes
se détachaient : **l'écriture de la présence, 3,8 %** (un aller-retour Redis
par requête authentifiée) et **la validation du fuseau horaire, 1 %**
(un `Intl.DateTimeFormat` construit à chaque lecture de la progression). Ce
sont les deux corrections du §6.

**Ce qui n'est PAS le goulot**, et qu'il fallait vérifier :

- **La base.** Un tiers de cœur au plus à 600 req/s ; en moyenne moins d'une
  connexion active sur les dix du pool (une pointe à 10 une seule fois) ;
  aucune attente de verrou. Sur des heures de paliers, 49 requêtes ont
  dépassé 100 ms, dont 45 `COMMIT` (écriture du journal pendant un point de
  contrôle, sur le disque partagé de la machine virtuelle) : **aucun index ne
  manque, aucun N+1 ne ressort**. Le budget de connexions (6 × 10 pour
  `max_connections=100`) n'est pas près d'être atteint : la base ne sature
  PAS avant l'API.
- **Argon2 — mais il coûte cher.** Une vérification prend 28 ms de
  processeur (19 Mio, t=2), le prix de dix ouvertures d'accueil. Une
  rafale de connexions (15 par seconde sur un exemplaire déjà occupé)
  pousse la connexion à 14 s au 95e centile et retarde tout le reste. On a
  essayé de borner les calculs simultanés (deux au lieu des huit fils du pool
  libuv) pour laisser au fil principal sa part du cœur : mesuré deux fois
  contre deux, **aucun gain** (connexion 14,3 et 13,8 s → 18,2 et 12,7 s ;
  accueil pendant la rafale 1,0 s → 0,9 s ; accueil en tenue pire). Le
  processeur manque, pas l'ordonnancement : la correction n'a pas été
  gardée. Les paramètres d'Argon2 ne bougent pas.
- **Redis, le limiteur, la sérialisation** : quelques pour cent chacun,
  nécessaires (limitation de débit, révocation des sessions).

**Comment ça casse, et pourquoi la marge compte.** Passé la saturation, la
pile ne ralentit pas : elle s'effondre. Node n'accepte plus les connexions
assez vite, Nginx échoue à s'y connecter en 5 s (`proxy_connect_timeout`),
compte l'échec (`max_fails=3`), écarte l'exemplaire dix secondes, reporte sa
charge sur les autres, qui saturent à leur tour : « no live upstreams », des
502 pour tout le monde (6 % puis 55 % d'erreurs ci-dessus). Un pool
`keepalive` plus large (256 au lieu de 32) a été essayé : 3,7 % au lieu de
7,7 % d'erreurs, puis 57 % contre 38 % au second tour — rien de net, la
configuration de Nginx n'a pas été touchée. Le remède est de NE PAS
atteindre la saturation : d'où des seuils à 70 %.

## 6. Les corrections

Chacune a son test unitaire, et le profil les mesure avant et après, à
charge égale (2 400 VU, un exemplaire) :

| Correction | Fichier | Part du processeur avant → après |
| --- | --- | --- |
| La présence s'écrit une fois par personne et par minute, plus à chaque requête : le seau d'une minute (un HyperLogLog) la comptait déjà, le compte est identique | `apps/api/src/infrastructure/presence/presence.service.ts` | 3,8 % → 0,8 % |
| Les fuseaux horaires déjà reconnus sont gardés en mémoire (1 000 au plus : la valeur peut venir d'un client) | `apps/api/src/common/utilities/time-zone.ts` | 0,95 % → 0 % |

Sur les paliers (§4), l'effet tient dans le bruit loin de la saturation et se
voit à son bord : à 2 400 VU, p95 361 → 260 ms, p99 13,4 s → 0,8 s, erreurs
0,6 % → 0. Le point de rupture, lui, ne bouge pas : ~5 % de processeur rendu
ne change pas l'ordre de grandeur. **La vraie correction du point faible est
le calibrage** (§7) : avec 250 et 40, la pile ajoutait des exemplaires dix
fois trop tôt — chacun avec ses dix connexions et ses 450 Mo — sans rien
dire de l'endroit où elle casse vraiment.

## 7. Les seuils

Dans `infrastructure/server/config/commun.conf`, la mesure et sa date en
commentaire :

| Réglage | Avant (estimé) | Après (mesuré) | D'où |
| --- | --- | --- | --- |
| `CARLYS_SCALE_USERS_PER_REPLICA` | 250 | **1 600** | 70 % de 2 400 VU, dernier palier sain d'un exemplaire, arrondi au palier mesuré (p95 93 ms) |
| `CARLYS_SCALE_RPS_PER_REPLICA` | 40 | **200** | 70 % de ~295 req/s, dernier débit sain d'un exemplaire |

Les deux disent la même chose pour ce scénario (1 600 VU ≈ 190 req/s) : la
cible reste le plus grand des deux besoins. La marge de 30 % couvre le
passage de supervision (toutes les deux minutes), le démarrage d'un
exemplaire et le délai de garde de cinq minutes.

**Cohérence vérifiée** :

- **Plafond de 6** (`production.conf`) : 6 × 10 connexions = 60, sous les 80
  laissés par `max_connections=100` ; le pool d'un exemplaire n'en utilise
  en moyenne qu'une. La base ne sature pas avant ; rien à changer.
- **Un exemplaire par cœur** : la règle du plafond (`nproc`) est confirmée,
  un exemplaire remplit exactement un cœur.
- **Mémoire** : 420 à 600 Mo par exemplaire à saturation, sous les 768 Mo
  de `CARLYS_API_MEM_LIMIT`.
- La latence moyenne (`CARLYS_SCALE_LATENCY_HIGH_MS=750`) ne bouge pas : au
  bord de la saturation, la moyenne passe de quelques dizaines de ms à
  plusieurs centaines en un palier, elle reste le bon signal d'appoint.

## 8. Combien d'utilisateurs simultanés

Au **seuil** (fonctionnement confortable, p95 sous 100 ms) et à la
**rupture** (dernier palier sain), sur des cœurs comme ceux du banc :

| Exemplaires | Personnes simultanées, au seuil | jusqu'à la rupture | Débit au seuil | Cœurs nécessaires, sans coach local |
| --- | --- | --- | --- | --- |
| 1 | 1 600 | ~2 400 | 200 req/s | 2 |
| 2 (plancher de production) | 3 200 | ~4 800 | 400 req/s | 3 |
| 3 | 4 800 | ~7 200 | 600 req/s | 4 |
| 4 | 6 400 | ~9 600 | 800 req/s | 5 |
| 5 | 8 000 | ~12 000 | 1 000 req/s | 6 |
| 6 (plafond) | 9 600 | ~14 400 | 1 200 req/s | 7 à 8 |

Soit, **sur un serveur de N cœurs : N − 1 exemplaires (6 au plus), × 1 600
personnes**. Le cœur restant porte PostgreSQL (un tiers de cœur à 600 req/s,
extrapolé à ~0,7 à 1 200), Nginx (6 % à 600 req/s), Redis et l'admin.

Mesuré jusqu'à TROIS exemplaires (4 cœurs) ; au-delà, c'est une
extrapolation linéaire, que rien dans la mesure ne contredit — la base, seule
ressource partagée, reste loin de sa limite.

Ce qui fait baisser ces chiffres sur le vrai serveur :

- **la recette partage l'hôte** : ses deux exemplaires prennent les mêmes
  cœurs ;
- **le coach sur processeur** (Ollama, `CARLYS_OLLAMA_REPLICAS`) occupe un
  ou plusieurs cœurs pendant chaque réponse : à retirer de N ;
- **une rafale de connexions** (nouvelle version qui déconnecte, campagne
  d'inscription) : chaque connexion coûte le processeur de dix ouvertures
  d'accueil ; 15 connexions par seconde occupent ~40 % d'un exemplaire ;
- **un cœur plus lent** que le Xeon 2,1 GHz du banc.

À remesurer sur le serveur dès qu'il est connu : le même banc, pointé sur la
recette avec `--url`, donne les chiffres réels.
