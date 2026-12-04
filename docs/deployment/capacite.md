# Capacité de l'API — mesurée au banc de charge

Combien de personnes Carlys sert-il en même temps sans que le serveur
flanche ? Ce document donne la réponse MESURÉE, la façon de la remesurer, et
ce qu'elle vaut pour le vrai serveur. Il fonde les seuils de mise à l'échelle
de [orchestration.md](orchestration.md) §4 (`CARLYS_SCALE_USERS_PER_REPLICA`,
`CARLYS_SCALE_RPS_PER_REPLICA`).

Deux campagnes :

- **5-13 novembre 2026, scénario partiel** (connexion, accueil, séances,
  repas, catalogue) : le goulot trouvé, deux corrections, premiers seuils
  (1 600 / 200, contre 250 / 40 estimés jusque-là).
- **15 novembre-1er décembre 2026, scénario COMPLET** : toutes les routes de
  l'application, coach en flux, photos, scans d'assiette, Health Connect,
  back-office, webhooks signés, rafales, cache froid, tâches de fond, coach
  sur processeur. Quatre corrections de plus, l'effondrement à saturation
  remplacé par un refus propre, et les seuils recalés sur ce scénario.
  C'est elle qui fait foi ; la première reste citée pour ce qu'elle a appris.

## 1. En bref

Mesuré du 15 novembre au 1er décembre 2026, scénario complet (§2), sur un
Xeon à 2,1 GHz :

- **un exemplaire de l'API, sur UN cœur, tient ~1 800 personnes actives à
  la fois** (318 req/s, p95 270 ms) ; **deux exemplaires en tiennent
  4 000** (699 req/s, p95 266 ms, 0,8 % de refus) — la montée est
  linéaire, et même un peu mieux (la base, Redis et Nginx ne sont pas
  doublés) ;
- **le goulot est le processeur de Node** (~3 à 4 ms par requête), pas la
  base : 43 % d'un cœur pour PostgreSQL à 700 req/s, moins d'une
  connexion active en moyenne sur les dix du pool, aucune attente de
  verrou ;
- **saturée, la pile ne s'effondre plus** : au lieu de 76 % de 502 à p95
  8 s, Nginx refuse tout de suite ce qu'il ne peut pas servir (503
  `SERVICE_BUSY` + `Retry-After`, à l'enveloppe du contrat) et sert trois
  fois plus de requêtes ; depuis que l'amont partage ses compteurs entre
  workers (`zone`), il n'en refuse plus que 3 % à deux fois la capacité
  (§5) ;
- **les connexions (Argon2) ont leur propre budget** — 8 en cours par
  exemplaire : une rafale de 600 connexions en 10 s se sert à p95 0,6 s au
  lieu de 5,6, et l'accueil des autres reste à 221 ms sans un refus (§6) ;
- **quatre optimisations gardées** (journal asynchrone, formateur de date
  en mémoire, jeune génération de V8 à 32 Mio, un index), **trois essais
  écartés** faute de gain mesuré (limiteur d'Argon2, délestage dans l'API,
  `keepalive` élargi seul) ;
- **conditions réelles** (§6) : une sauvegarde et la supervision pendant la
  charge coûtent +19 % de p95 ; un cache Redis froid ne coûte que la
  montée ; **le coach de la recette sur processeur prend ~20 % de chaque
  cœur et triple le p95** — c'est la condition qui pèse ; une rafale de
  1 500 ouvertures en 10 s sur un exemplaire répond en 0,5 s au lieu de
  25 s, en refusant 35 % des requêtes — les lectures se rejouent d'elles-
  mêmes après le `Retry-After`, le rafraîchissement à l'ouverture suivante ;
- **seuils** : `CARLYS_SCALE_USERS_PER_REPLICA=1250` et
  `CARLYS_SCALE_RPS_PER_REPLICA=220` (70 % de ce qu'un exemplaire seul
  tient sur ce scénario). Moins de personnes que les 1 600 de la première
  campagne, parce qu'une personne y fait davantage (0,18 req/s contre
  0,12) ; un peu plus de débit que ses 200, mieux mesuré. Assez bas pour
  laisser au coach de la recette sa part de chaque cœur ;
- **estimation** : sur un serveur de N cœurs, N − 1 exemplaires (six au
  plus) — **≈ 3 750 personnes actives sur 4 cœurs au seuil, ≈ 6 000 à la
  rupture ; ≈ 7 500 et ≈ 12 000 sur 8 cœurs** (§8).

## 2. Le banc

Tout est dans `apps/api/tools/banc-charge/`, versionné :

| Fichier | Rôle |
| --- | --- |
| `scenario.js` | le scénario [k6](https://k6.io) : un utilisateur virtuel (VU) = une personne qui a l'application ouverte |
| `lib.js`, `parcours/*.js` | l'outillage commun (session, requêtes nommées, pauses) et un parcours par domaine : accueil, séance, nutrition, progression, communauté, coach, back-office et webhooks |
| `semer.sql` | le jeu de données à l'échelle visée, sur une base JETABLE |
| `sessions.sql` | une session ouverte par compte, remise à neuf avant chaque palier |
| `faux/serveurs.mjs` | les services TIERS imités : Open Food Facts, worker du coach compatible OpenAI (flux SSE, vision) |
| `faux/aiguillage.cjs` | préchargé dans l'API du banc (`node --require`) : `minio` et `ollama` résolus en local, Open Food Facts détourné vers le faux — **le vrai n'est jamais sollicité**, une autre adresse lève |
| `preparer.mjs` | les buckets de MinIO et trois comptes d'administration connectés (mot de passe puis TOTP), comme le serveur les obtient |
| `local.sh` | la pile locale : N exemplaires de l'API buildée derrière un Nginx monté comme en production, MinIO, les faux services |
| `banc.sh` | les paliers : k6, échantillonnage processeur/mémoire/connexions toutes les 5 s, tableau, arrêt au premier palier qui casse |
| `commun.sh`, `garde.sql`, `nettoyer.sql` | les garde-fous (adresses locales, dossier privé, secrets lus sans être sourcés ; bases du banc seulement) et le ménage de fin de campagne |
| `tests/` | `gardes_test.sh` et `faux.test.mjs`, rejoués par `check_infra.sh` |

Aucune ligne de l'application ne change pour le banc : les faux serveurs et
l'aiguillage vivent dans `tools/banc-charge`, l'API garde ses adresses de
production (`S3_ENDPOINT=http://minio:9000`, `COACH_API_BASE_URL=http://ollama:11434/v1`).

**Ce qu'un VU fait** (routes et corps lus dans les contrôleurs et les e2e).
À chaque ouverture de l'application :

- il **rafraîchit son jeton** (`POST /auth/refresh`) — une personne ne se
  reconnecte pas. Une sur vingt se déconnecte en fin de visite et repasse
  par Argon2 (`POST /auth/login`) à l'ouverture suivante. Comme
  l'application, seul un 401 mène à l'écran de connexion : un 503 garde la
  session, et l'ouverture suivante réessaie ;
- il lit l'**accueil**, neuf requêtes en parallèle comme le téléphone :
  `/users/me`, `/entitlements`, `/progress/overview`, `/progress/records`,
  `/nutrition/metabolism`, les repas du jour, `/community/feed`,
  `/workout-sessions`, `/programs` ;
- 10 % des personnes connectent **Health Connect** : 30 jours de pesées à la
  première ouverture, puis les 7 derniers renvoyés de temps en temps ;
- puis **une activité**, au hasard :

| Part | Activité | Routes |
| --- | --- | --- |
| 30 % | séance, par la file de synchronisation | création (identifiant né sur l'appareil), 6 à 12 séries, une correction de charge, clôture (recalcul des records), effort perçu ; une part d'envois REJOUÉS (idempotence) |
| 25 % | nutrition | recherche CIQUAL pendant la frappe, code-barres (Open Food Facts imité, 80 ms à 250 ms), ajout d'un repas, photo jointe (MinIO), relecture du jour ; 10 % des premium scannent une assiette (vision imitée, 4 s) |
| 15 % | progression | statistiques par période et à vie, frise, statistiques d'un exercice, mesures, pesée ou mensuration |
| 12 % | communauté | fil, ligue (et l'inscription), encouragement d'un ami, défis, quiz de l'académie |
| 8 % | modèles et catalogue | modèles, programmes, enregistrement d'un modèle ; ou liste d'exercices et trois fiches |
| 5 % | coach, comptes premium | lecture des conversations, puis une question EN FLUX (SSE, ~5 à 9 s de réponse) ; les autres vont à la communauté |
| 5 % | compte et notifications | sessions, réglage des notifications, jeton de l'appareil, déconnexion |

À côté du téléphone : **trois administrateurs** sur les pages lourdes du
back-office (vue d'ensemble, recherche d'utilisateurs, journal d'audit, signalements, catalogue) et des
**webhooks d'abonnement signés** (Stripe et RevenueCat, un toutes les 2 s).

**Les pauses** sont celles d'une vraie personne, raccourcies : 3 à 8 s
entre l'accueil et l'activité, 15 à 30 s entre deux séries, 10 à 30 s
avant de rouvrir l'application. Un VU envoie ainsi ~0,18 requête par
seconde. `--pause 0.5` les divise par deux (0,35 req/s par VU) : moins de
connexions pour le même débit, ce qui permet de charger plusieurs
exemplaires sans dépasser les descripteurs de fichiers de la machine.

**Le faux coach** imite un modèle servi par carte graphique : premier jeton
après 1,5 s, puis 30 jetons/s, 120 à 220 jetons. Il ne coûte RIEN au
processeur de l'API, qui ne fait que relayer : ce que le banc mesure, c'est
la connexion longue que l'API garde ouverte. Le coach sur PROCESSEUR (la
recette) se mesure à part (§6).

**Le jeu de données** (`semer.sql`, même ordre de grandeur que l'audit du
25 septembre) : 10 000 comptes au profil complet, chacun avec 20 séances
clôturées sur 120 jours (200 000 séances, 2,4 millions de séries), leurs
records, 60 repas composés (600 000), 10 pesées et 6 mensurations, cinq
amis, une ligue pour un compte sur deux, les droits premium pour un sur
quatre. La table CIQUAL n'étant pas téléchargeable depuis la machine de
mesure (le site de l'Anses répondait 503 au proxy), elle est remplacée par
**3 200 aliments plausibles** — la taille de CIQUAL 2020 —, noms accentués
et clé de recherche normalisée comme `normalizeFoodText` : la recherche
coûte la même chose.

**Chaque VU a sa propre adresse** (`X-Forwarded-For`, 10.x.y.z), sans quoi
la limite par adresse mesurerait le limiteur, pas l'API. L'API fait donc
confiance à deux sauts (`TRUST_PROXY_HOPS=2`, comme en production : Nginx,
puis rtr1, que le banc joue). **Ni les limites de débit ni Argon2 ne sont
baissés** : `local.sh` lit `commun.conf` et `production.conf`.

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

# 2. MinIO : le binaire officiel, ou construit depuis la source épinglée
#    (la machine de mesure n'atteignait pas dl.min.io) :
git clone --depth 1 --branch RELEASE.2025-09-07T16-13-09Z https://github.com/minio/minio
(cd minio && go build -trimpath -o ../minio-bin .) && export MINIO="$PWD/minio-bin"

# 3. Une base JETABLE, migrée, son catalogue, puis le jeu de données :
createdb -E UTF8 -T template0 carlys_charge
DATABASE_URL=postgresql://…/carlys_charge pnpm --filter @carlys/api exec prisma migrate deploy
pnpm --filter @carlys/api build
(cd apps/api && DATABASE_URL=… REDIS_URL=… JWT_ACCESS_SECRET=… node dist/cli/catalog-seed --sans-photos)
#    Le mot de passe des comptes du banc : tiré pour CETTE campagne, jamais
#    écrit nulle part ; banc.sh le reçoit par l'environnement.
export MOT_DE_PASSE="$(openssl rand -hex 16)"
hash="$(cd apps/api && node -e "require('argon2').hash(process.env.MOT_DE_PASSE,{type:2,memoryCost:19456,timeCost:2,parallelism:1}).then(console.log)")"
psql -v comptes=10000 -v hash="$hash" -f apps/api/tools/banc-charge/semer.sql carlys_charge
#    Réglages du planificateur de la production (compose.yml), et le journal
#    des requêtes lentes :
psql carlys_charge -c "ALTER DATABASE carlys_charge SET random_page_cost = 1.1" \
  -c "ALTER DATABASE carlys_charge SET effective_io_concurrency = 200" \
  -c "ALTER DATABASE carlys_charge SET log_min_duration_statement = 100"

# 4. La pile (un exemplaire par cœur ; Nginx, MinIO, faux services et k6 sur
#    le dernier), puis les paliers :
apps/api/tools/banc-charge/local.sh demarrer 1 "postgresql://…/carlys_charge?connection_limit=10&pool_timeout=20" redis://localhost:6379/7
PGDATABASE=carlys_charge REDIS_URL=redis://localhost:6379/7 \
  apps/api/tools/banc-charge/banc.sh --paliers 600,1000,1400,1800 --k6-coeurs 3
apps/api/tools/banc-charge/local.sh arreter
#    Variantes : --cache-froid, --fond, --rafale 10 [--rafale-login],
#    --rafale-connexions 600 (§6).

# 5. Après la campagne : tout ce que le banc a mis dans la base.
psql -f apps/api/tools/banc-charge/nettoyer.sql carlys_charge
```

**Les garde-fous.** Le banc ne touche qu'à ce qui est à lui :

- `semer.sql`, `sessions.sql`, `nettoyer.sql` (par `garde.sql`) et
  `preparer.mjs` refusent une base dont le nom ne commence pas par
  `carlys_charge`, qui porte un seul compte hors du banc
  (`banc-<n>@carlys-bench.invalid`), ou dont le serveur n'est pas sur la
  boucle locale (`inet_server_addr()`) ;
- `local.sh` et `banc.sh` refusent une `DATABASE_URL`, une `REDIS_URL`, un
  `PGHOST` ou une `--url` hors de cette machine, une URL qui choisit son
  hôte par `host=` ou `hostaddr=`, et un `PGHOSTADDR` ou un `PGSERVICE` non
  vide ;
- le mot de passe des comptes et les jetons de rafraîchissement semés
  (`sessions.sql`) sont tirés à chaque campagne, par l'opérateur et par
  `banc.sh` ; les secrets de la pile (webhooks, /metrics, JWT) à chaque
  démarrage, dans `$BANC_DIR/secrets.env` (0600), relus clé par clé, jamais
  sourcés ; les jetons d'administration en 0600. Aucun ne passe sur une
  ligne de commande (que `ps` montre à tous) : `JETON_RT` par
  l'environnement (`\getenv` dans `sessions.sql`), l'API locale par
  `node --env-file` ;
- `$BANC_DIR` (défaut `${TMPDIR:-/tmp}/carlys-banc-charge-<uid>`) doit être à
  l'utilisateur et en 700 ;
- `apps/api/tools` reste hors de l'image de l'API (`.dockerignore`).

`tests/gardes_test.sh` les vérifie (rejoué par `check_infra.sh`), et
`tests/faux.test.mjs` les faux services.

**Une base `carlys_charge*` semée avant c39d3c9f** (1er décembre 2026)
porte des comptes au mot de passe et aux jetons de rafraîchissement
DÉTERMINISTES, écrits alors dans le dépôt : une seule étape, passer
`nettoyer.sql` dessus (puis la ressemer si elle doit resservir).

**Mesurer la recette, ou le vrai serveur**, c'est monter ce banc SUR sa
machine, avec une base dédiée `carlys_charge` semée comme ci-dessus —
jamais pointer le banc sur la base ou l'API de la recette : il y
supprimerait et recréerait des comptes, et la chargerait jusqu'à la
rupture.

`banc.sh` remet les sessions à neuf (`sessions.sql`) et attend 30 s sans
tests, lint ni typage sur la machine avant chaque palier, et compte ceux qui
s'invitent pendant la mesure (dernière colonne). Un palier dure la montée
(`LOGINS_PAR_S` personnes de plus par seconde, 15 par défaut ; la campagne en a pris 15 par exemplaire) puis 300 s de tenue ;
seule la tenue est comptée. Le flux du coach est écarté des latences (une
réponse de 5 à 9 s, voulue, noierait le reste) : son p95 se lit à part.
Rupture : p95 au-delà de 500 ms ou plus de 1 % d'erreurs.

La colonne **ms CPU/req** — processeur de l'API divisé par le débit — est la
mesure la moins bruitée : c'est elle qui juge une optimisation à charge
égale, quand le p95 bouge de ±30 % d'un tour à l'autre près de la
saturation.

## 3. Ce que vaut la mesure

| | Banc | Production |
| --- | --- | --- |
| Processeur | 4 cœurs Xeon 2,1 GHz (machine virtuelle), 15 Go | inconnu à ce jour |
| Exemplaire de l'API | `node dist/main`, `NODE_ENV=production`, épinglé sur UN cœur (`taskset`) | conteneur sans borne de processeur |
| Réglages | ceux de `commun.conf` et `production.conf`, lus par `local.sh` : `connection_limit=10`, `pool_timeout=20`, `UV_THREADPOOL_SIZE=8`, `--max-old-space-size=576 --max-semi-space-size=32`, Argon2 19 Mio / t=2, journaux `info` | les mêmes |
| Devant l'API | Nginx 1.24, un worker par cœur (épinglés sur le dernier), amont `zone` + `least_conn` + `keepalive 256` + `max_conns=128`, routes d'Argon2 sur leur amont à 8 places, snippets du dépôt (503 propre compris), `TRUST_PROXY_HOPS=2` | Nginx de l'hôte (`worker_processes auto`), derrière rtr1 |
| Stockage objet | MinIO local (RELEASE.2025-09-07), sur le dernier cœur | MinIO du compose |
| Open Food Facts, coach | IMITÉS (`faux/serveurs.mjs`) | services réels ; coach Ollama sur processeur en recette |
| PostgreSQL | 16, `pg_stat_statements`, `random_page_cost=1.1` | 17, `max_connections=100` |
| Redis | 7.0 | 7 |
| k6 | sur la même machine, dernier cœur (avec Nginx et MinIO) | — |

Ce que la mesure vaut, honnêtement :

- **Un exemplaire = un cœur DE CETTE MACHINE.** Le processeur du serveur
  n'est pas connu ; un cœur récent plus rapide déplace tous les chiffres vers
  le haut, un cœur partagé ou plus lent vers le bas. C'est le débit par cœur
  qu'il faut retenir, et le remesurer sur le serveur (même banc, monté sur
  sa machine avec une base dédiée, §2) le jour où il est connu.
- **Le banc partage la machine.** k6, Nginx et MinIO tiennent sur le
  dernier cœur ; PostgreSQL et Redis flottent sur tous. À deux exemplaires,
  il reste un cœur de jeu ; à trois, plus aucun : le palier à trois
  exemplaires est une borne BASSE.
- **Bruit.** Deux séries identiques donnent jusqu'à ±30 % sur le p95 près de
  la saturation (une machine virtuelle partagée) ; loin d'elle, quelques
  millisecondes. Le débit et la colonne ms CPU/req, eux, se reproduisent à
  quelques pour cent (§4, contrôle de fidélité).
- **Les VU sont des personnes ACTIVES.** La présence que lit la mise à
  l'échelle compte aussi celles qui ont ouvert l'application il y a quatre
  minutes et l'ont refermée : chaque « utilisateur en ligne » réel pèse
  moins qu'un VU. Le seuil d'utilisateurs est donc prudent ; celui de débit,
  lui, ne dépend pas du scénario.
- **Un vrai CIQUAL, un vrai Open Food Facts, un vrai modèle** manquent par
  construction : la recherche coûte pareil (§2), Open Food Facts est
  surtout servi par le cache de l'API, et le coach sur carte graphique ne
  coûte à l'API qu'une connexion ouverte.

## 4. Résultats par palier

Colonnes : débit pendant la tenue, latences de toutes les requêtes hors flux
du coach, erreurs (toute réponse ≥ 400 ou coupure, voir plus bas), processeur de l'API
par requête et en % d'un cœur, PostgreSQL. Machine au calme à chaque départ
(aucun test, lint ni typage ; la dernière colonne de `banc.sh` le vérifie).

**Un exemplaire, scénario complet** (`--pause 1`), avant les optimisations
du §5 (mi-novembre) et après (29 novembre, avant la borne de l'amont) :

| VU | | req/s | p50 ms | p95 ms | p99 ms | erreurs | ms CPU/req | API % cœur |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 600 | avant | 108,8 | 8,3 | 28,9 | 73,2 | 0 % | 4,32 | 47 |
| | après | 111,1 | 7,7 | 31,1 | 79,8 | 0 % | 4,23 | 47 |
| 1 000 | avant | 176,3 | 11,7 | 53,5 | 110,1 | 0 % | 3,91 | 69 |
| | après | 176,7 | 10,3 | 58,3 | 112,9 | 0 % | 3,68 | 65 |
| 1 400 | avant | 236,0 | 24,5 | 142,9 | 318,1 | 0 % | 3,56 | 84 |
| | après | 243,1 | 28,8 | 226,6 | 444,1 | 0,5 % | 3,46 | 84 |
| 1 800 | avant | 304,4 | 109,2 | 346,8 | 581,1 | 0 % | 3,06 | 93 |
| | après | 317,7 | 65,6 | **270,0** | **382,8** | 1 % | **2,90** | 92 |

Le processeur par requête baisse avec la charge (le coût fixe de la boucle
d'événements s'étale) ; d'un tour à l'autre, à palier égal, il ne bouge que
de quelques pour cent, et l'après est plus bas à TOUS les paliers. Le p95
de 1 400 VU « après » est le seul moins bon, au-delà même du bruit annoncé
(§3) : un tour unique, que 1 800 VU contredit — l'après y est meilleur sur
les trois latences, avec 4 % de débit en plus.

**Contrôle de fidélité** (1er décembre, après reconstruction de la branche,
même base re-semée, PostgreSQL et k6 réinstallés) : un exemplaire à 1 000 VU
redonne **176,6 req/s et 3,68 ms CPU/req**, exactement le tour du
29 novembre (176,7 et 3,68). Le p95, lui, tombait
de 58,3 à 44,1 ms (−24 %), hors de la tolérance de ±10 % : ce qui différait,
c'est l'amont de Nginx, borné entre-temps (`max_conns=128`, `keepalive 256`,
§5). Remis comme le 29 novembre (`BANC_MAX_CONNS=0 BANC_KEEPALIVE=32`), le
même palier redonne 180,4 req/s (+2 %), 3,77 ms CPU/req (+2 %), p99 116 ms
(+3 %) et p95 51,2 ms (−12 %, l'écart que deux tours identiques montraient
déjà à 900 VU). La reconstruction est fidèle ; l'amont borné gagne en plus
~14 % de p95 à charge moyenne (51,2 → 44,1 ms), en gardant moins de
connexions à rouvrir.

La colonne « erreurs » compte toute réponse ≥ 400, y compris celles que le
scénario ATTEND (code-barres inconnu d'Open Food Facts : 404 ; quota du
coach : 429) : ~0,1 % aux paliers sains (au tour de l'amont ancien : 46 réponses ≥ 400
sur 54 000, et aucune des 81 521 vérifications de statut en échec).

**Deux exemplaires** (`--pause 1`, 1er décembre, code final) :

| VU | req/s | p50 ms | p95 ms | p99 ms | erreurs | ms CPU/req | API % cœur (sur 200) | PG % cœur | PG actives moy/max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 600 | 294,5 | 7,3 | 31,5 | 76,1 | 0 % | 4,07 | 120 | — | — |
| 2 400 | 424,6 | 10,3 | 47,0 | 123,0 | 0,2 % | 3,56 | 151 | 31 | 0,5 / 3 |
| 3 200 | 550,8 | 20,5 | 82,2 | 141,5 | 0,1 % | 3,14 | 173 | 38 | 0,4 / 3 |
| 4 000 | 698,9 | 72,3 | 266,3 | 396,3 | 0,8 % | 2,60 | 182 | 43 | 0,6 / 3 |

(1 600 VU : tour du 29 novembre.) À 4 000 VU, les deux cœurs sont pleins
(182 %), et les erreurs sont des 503 de la borne de l'amont (1 580 sur
210 000 requêtes de la tenue) : le palier reste sain ; la rupture, non
mesurée, est sans doute juste au-dessus, les cœurs étant pleins. Aucune attente de verrou sur toute la série.

**Première campagne** (scénario partiel, pour mémoire) : un exemplaire
tenait 2 400 VU à 293 req/s (p95 260 ms) ; deux, 1 600 VU à `--pause 0.5`
(397 req/s, p95 50 ms) ; trois, 2 400 VU (593 req/s, p95 57 ms). Même
débit par cœur, ~300 req/s : la différence de VU vient du scénario.

## 5. Le goulot, et ce qui a été corrigé

**Le processeur du fil principal de Node.** Un exemplaire dépense 3 à 4 ms
de processeur par requête ; vers 300-350 req/s son cœur est plein, la file
de la boucle d'événements s'allonge et la latence décroche d'un palier à
l'autre. Le profil (`node --cpu-prof`, `BANC_NODE_ARGS` de `local.sh`)
montre un coût ÉTALÉ : client Prisma 17 %, ramasse-miettes 9 %, écriture
des réponses et des journaux 7 %, Express et Nest 6 %, ioredis 3 %, pino
3 à 4 %, validation des corps 1 %.

**Ce qui n'est pas le goulot** :

- **La base.** 43 % d'un cœur au plus à 700 req/s ; en moyenne moins d'une
  connexion active sur les dix du pool (pointe à 4) ; aucune attente de
  verrou. Les requêtes les plus coûteuses au total (`pg_stat_statements`)
  font moins d'une milliseconde chacune : lecture des séries d'une séance
  (0,95 ms), insertion d'une série (0,26 ms), statistiques par période
  (0,22 ms). Le budget de connexions (6 × 10 pour `max_connections=100`)
  n'est pas près d'être atteint.
- **Argon2 — mais il coûte cher.** 28 ms de processeur par vérification
  (19 Mio, t=2), le prix de dix ouvertures d'accueil. Ses paramètres ne
  bougent pas.

**Les corrections gardées** — chacune avec son test, mesurée à charge
égale avant et après :

| Correction | Avant | Après |
| --- | --- | --- |
| La présence s'écrit une fois par personne et par minute (`presence.service.ts`) | 3,8 % du processeur | 0,8 % |
| Les fuseaux horaires reconnus restent en mémoire (`time-zone.ts`, 1 000 au plus) | 0,95 % du processeur | 0 % |
| Le journal des requêtes s'écrit par paquets de 4 Kio, sans bloquer (`app.module.ts`) ; 900 VU, deux tours | p99 132 ms (135,8 et 127,9) | p99 113 ms (116 et 110,9) |
| Un formateur de date par fuseau, gardé (`civil-day.ts`) ; 900 VU, deux tours | p95 53 ms, p99 113 ms | p95 39 ms, p99 89 ms |
| Jeune génération de V8 à 32 Mio (`--max-semi-space-size=32`, `production.conf` et `staging.conf`) ; 900 VU, deux tours | 4,09 ms CPU/req | 3,86 ms CPU/req (−6 %), mémoire inchangée (370-410 Mo) |
| Index de la version de la table d'aliments (nouvelle migration) ; relue à chaque recherche, 7 952 appels au banc | 1,31 ms, 135 tampons (`EXPLAIN (ANALYZE, BUFFERS)`) | 0,09 ms, 3 tampons |

**L'effondrement à saturation, et son remède.** Passé la saturation, la
pile ne ralentissait pas : elle s'effondrait. Les exemplaires débordés
tardaient, Nginx les déclarait en panne (`max_fails=3`) l'un après
l'autre, et tout le trafic s'écrasait sur les autres. Deux exemplaires à
2 400 VU (`--pause 0.5`, deux fois leur capacité), deux tours : **59 et
76 % d'erreurs, presque toutes des 502, p95 8,2 et 7,6 s, ~240 requêtes
servies par seconde**.

L'amont borne désormais les requêtes en cours par exemplaire
(`max_conns`), garde assez de connexions ouvertes (`keepalive 256`), et
répond 503 + `Retry-After: 2` à l'enveloppe d'erreur de l'API à ce qu'il ne
peut pas servir (`snippets/carlys-api-surcharge.conf`) :

| `max_conns` | req/s | p95 ms | p99 ms | refus (503) | servies/s |
| --- | --- | --- | --- | --- | --- |
| sans borne | 1 017 | 7 644 | — | 76,5 % (502) | ~240 |
| 32 | 1 040 | 110 | 184 | 37,4 % | ~650 |
| 64 | 966 | 229 | 329 | 25,1 % | ~720 |
| **128** (gardé) | 888 à 976 | 430 | 608 à 663 | 11 à 17 % | **~790 à 810** |

128 garde le p95 sous 500 ms en refusant le moins. Sous la saturation, la
borne ne coûte presque rien : 0,1 à 0,2 % de 503 aux paliers sains (des
pointes passagères : l'application rejoue d'elle-même les lectures et la
file de synchronisation, jamais une connexion).

**Deuxième passe (relecture et audit, 3 et 4 décembre).** Quatre défauts de
la borne, corrigés et remesurés au même endroit (deux exemplaires, 2 400 VU,
`--pause 0.5` : deux fois leur capacité) :

- **`zone`** : sans mémoire partagée, chaque worker de Nginx tenait ses
  propres compteurs — `max_conns=128` valait 128 PAR worker, 512 avec
  `worker_processes auto` sur quatre cœurs. Le banc tourne désormais comme
  le serveur (un worker par cœur) ;
- **le 504 n'est plus un 503** : un délai dépassé dit que la requête a pu
  aboutir ; il garde son statut, sans `Retry-After`, sous `GATEWAY_TIMEOUT` ;
- **l'enveloppe suit le contrat** : `SERVICE_BUSY`, un `requestId` chaîne
  (celui de Nginx, dans son journal d'accès et transmis à l'API), et les
  en-têtes de l'API (HSTS, nosniff, CORS du back-office) ;
- **les routes d'Argon2 sur leur propre amont**, 8 places par exemplaire
  (§6).

| Amont (deux exemplaires saturés) | req/s | p95 ms | p99 ms | refus | servies/s |
| --- | --- | --- | --- | --- | --- |
| borne, un worker (29 novembre) | 976 | 430 | 663 | 17,1 % | ~810 |
| `zone`, un worker par cœur, tout `/auth/` sur 32 places | 993 | 864 | 1 363 | 37,8 % | ~620 |
| `zone`, un worker par cœur, `/auth/` sur l'amont principal | 835 | 370 | 564 | 3,0 % | ~810 |
| `zone`, Argon2 seul sur 32 places | 850 | 373 | 556 | 3,3 % | ~820 |
| **`zone`, Argon2 seul sur 8 places** (gardé) | 849 | 352 | 531 | 1,6 % | **~836** |

La deuxième ligne est la leçon : le rafraîchissement de session ne coûte
rien, mais il OUVRE l'application ; privé de places à saturation, chaque
ouverture refusée se réessayait et l'application se fermait à presque tous.
Seules les routes qui calculent Argon2 (connexion, inscription, mot de
passe, connexion au back-office) ont donc leur budget à part.

**La clé des jetons d'accès, construite une fois.** Passé en chaîne, le
secret faisait refaire à jsonwebtoken, à CHAQUE vérification, un essai de
`createPublicKey` (qui lève sur un secret HMAC) puis `createSecretKey`.
Profil d'un exemplaire à 1 000 VU : vérification 2,50 % → 0,81 % du
processeur, `createPublicKey` 1,38 % → 0. La vérification elle-même
(algorithme, signature, expiration, émetteur, audience) ne change pas.

**Écartés, faute de gain mesuré** :

- **Borner les calculs Argon2 simultanés** (deux au lieu des huit fils du
  pool libuv), pour laisser au fil principal sa part du cœur : connexion en
  rafale 14,3 et 13,8 s → 18,2 et 12,7 s, accueil pendant la rafale 1,0 →
  0,9 s, accueil en tenue pire. Le processeur manque, pas l'ordonnancement.
- **Un délestage DANS l'API** (refuser au-delà de N requêtes en cours) :
  derrière un Nginx sans borne, il ne refusait presque rien (0,5 % des
  réponses, 847 503) et l'effondrement restait le même (75,7 et 76,2 %
  d'erreurs). La borne a sa place devant, dans Nginx.
- **`keepalive 256` seul**, sans `max_conns` : 3,7 % d'erreurs au lieu de
  7,7 % au premier tour, 57 % contre 38 % au second — rien de net.

**Pistes laissées** (mesurées, pas corrigées) :

- pino-http sérialise la requête entière dans chaque ligne de journal ;
- le verrou consultatif de la ligue (`pg_advisory_xact_lock`) : 13 ms en
  moyenne sous charge, des pointes à 0,7 s — un convoi possible le lundi
  matin, quand toutes les ligues se recalculent ;
- (corrigé depuis) l'application mobile traitait un 503 comme une panne et
  épuisait ses essais de synchronisation : un 503 `SERVICE_BUSY` ou porteur
  de `Retry-After` se rejoue maintenant après le délai demandé, plus un aléa
  (requêtes idempotentes et file de synchronisation seulement), et ne met
  jamais une opération de côté.

## 6. Conditions réelles

Deux exemplaires, 1 600 VU, `--pause 0.5` (~580 req/s, 85 % des deux
cœurs : la zone où la mise à l'échelle doit déjà avoir agi), tenue 180 s,
1er décembre, code final :

| Condition | req/s | p50 ms | p95 ms | p99 ms | erreurs | ms CPU/req | API % cœur |
| --- | --- | --- | --- | --- | --- | --- | --- |
| référence | 579,8 | 21,3 | 94,1 | 168,4 | 0,2 % | 2,93 | 170 |
| **tâches de fond** (`--fond` : `pg_dump` complet au tiers de la tenue, `/metrics` de chaque exemplaire toutes les 10 s) | 571,8 | 23,4 | 111,9 | 204,2 | 0,2 % | 2,96 | 169 |
| **cache froid** (`--cache-froid` : Redis vidé avant le palier) | 566,1 | 21,0 | 94,5 | 177,8 | 0,2 % | 3,02 | 171 |
| **coach sur processeur** (la recette) | 574,5 | 59,7 | **279,7** | **406,5** | 0,6 % | 2,59 | **149** |

- **La sauvegarde et la supervision** coûtent +19 % de p95 : la sauvegarde
  lit toute la base pendant qu'on la sert. Rien à changer, mais la garder
  hors des heures de pointe.
- **Un Redis froid** (redémarrage de Redis ou de la pile) ne se voit qu'à
  la montée : deux fois plus de 503 (1 926 contre 944) le temps que les
  caches se remplissent, puis plus rien.
- **Le coach de la recette sur processeur.** En production, la recette
  partage l'hôte : son Ollama (`cpu_shares: 256` contre 1 024, une réponse
  occupe tous les cœurs jusqu'à trois minutes) et ses exemplaires de l'API.
  Simulé par un calcul à priorité réduite (`nice +6`, la même part que
  256/1 024) sur chaque cœur de l'API pendant toute la tenue : l'API perd
  ~20 % de chaque cœur (149 % contre 170 %), le p95 triple, les refus
  triplent — sans rompre à cette charge. **C'est la condition qui pèse** :
  les seuils du §7 la laissent dans la marge.
- **Le coach EN FLUX** (5 % des visites des comptes premium, dans tous les
  paliers ci-dessus) ne coûte presque rien à l'API : elle relaie, la
  connexion reste ouverte 5 à 9 s. Ses refus prévus (file pleine, quota)
  sont comptés à part.

**Rafales** — tout le monde ouvre l'application en 10 s (une notification,
le pic du matin), sur UN exemplaire ; « avant » = amont sans `max_conns`,
`keepalive 32`. Le banc se comporte comme l'application : un 503 sur le
rafraîchissement garde la session et l'ouverture suivante réessaie (§2).

| Rafale | | p95 rafraîchissement | p95 accueil | p95 connexion | refus | requêtes servies |
| --- | --- | --- | --- | --- | --- | --- |
| 1 500 ouvertures en 10 s (5 fois la capacité) | avant | 30,5 s | 25,1 s | — | 4 % | ~32 700 |
| | après | **0,56 s** | **0,41 s** | — | 35 % (503) | ~31 600 |
| 600 connexions Argon2 en 10 s | avant | — | 16,2 s | 27,2 s | 1 % | ~15 600 |
| | après | — | **0,93 s** | **5,6 s** | 21 % (503) | ~15 200 |

(« refus » : la part des requêtes de toute la mesure refusées ou coupées,
la même définition dans les deux tableaux de rafales.)

Depuis la deuxième passe (1 exemplaire ; « 3 déc. » = `zone`, un worker
par cœur, Argon2 sur son amont) :

| 600 connexions Argon2 en 10 s | p95 connexion | p95 accueil | refus | servies |
| --- | --- | --- | --- | --- |
| 1er déc. (une borne pour tout) | 5,6 s | 0,93 s | 21 % | ~15 200 |
| 3 déc., Argon2 sur 32 places | 2,9 s | 5,6 s | 22 % | ~14 500 |
| **3 déc., Argon2 sur 8 places** (gardé) | **0,58 s** | **0,34 s** | 7 % | ~16 100 |

À 32 places, les connexions passaient… pour attendre dans Node : Argon2
calcule sur les 8 fils de libuv (`UV_THREADPOOL_SIZE`), qui prenaient alors
le cœur au fil qui sert toutes les autres requêtes. 8 places, c'est 8 fils.

**La même rafale pendant la tenue de l'accueil** (1 000 VU, la rafale au
milieu de la tenue, `--rafale-connexions 600` ; ce qui part pendant la
rafale et les 20 s qui suivent) :

| Routes d'Argon2 | p95 accueil | accueil refusé | p95 connexion | connexions servies / refusées | échecs dans la fenêtre |
| --- | --- | --- | --- | --- | --- |
| sur l'amont principal | 662 ms | 23,5 % | 4,2 s | 276 / 326 | 24 % |
| sur 32 places à part | 678 ms | 10 % | 2,1 s | 221 / 380 | 15 % |
| **sur 8 places à part** | **221 ms** | **0** | **0,46 s** | 192 / 409 | 7 % |

Une rafale de connexions ne prend plus l'application aux autres : elle se
refuse à elle-même ce qu'elle ne peut pas calculer. L'application ne rejoue
jamais une connexion : la personne refusée réessaie, l'écran le lui dit.

Le processeur est le même : la rafale sert autant de requêtes dans les deux
cas. La différence est ce qu'une personne voit : **avant, un écran qui
tourne 25 à 30 s** (souvent au-delà du délai du téléphone) ; **après, une
réponse en moins d'une seconde, ou un refus immédiat** — que l'application
rejoue deux secondes plus tard pour une lecture, et que la personne
réessaie pour une connexion. Une rafale de connexions reste chère (28 ms
chacune) : 600 en 10 s sont 1,7 s de processeur par seconde sur un
exemplaire — d'où des connexions à 5,6 s au p95 sous une borne commune, et
0,58 s depuis leur budget de 8 places.

## 7. Les seuils

La deuxième passe (§5) n'y change rien : `zone` et l'amont d'Argon2 changent
la façon dont la pile refuse au-delà de sa capacité, pas ce qu'un exemplaire
sert par cœur (même processeur par requête).

Dans `infrastructure/server/config/commun.conf`, la mesure et sa date en
commentaire :

| Réglage | Estimé (avant novembre) | 1re campagne | **Scénario complet** | D'où |
| --- | --- | --- | --- | --- |
| `CARLYS_SCALE_USERS_PER_REPLICA` | 250 | 1 600 | **1 250** | 70 % de 1 800 VU, dernier palier sain d'un exemplaire seul |
| `CARLYS_SCALE_RPS_PER_REPLICA` | 40 | 200 | **220** | 70 % de ~318 req/s, son débit à ce palier |

Les deux disent la même chose (1 250 VU × 0,18 req/s ≈ 220 req/s) : la
cible reste le plus grand des deux besoins. Pourquoi 70 % d'un exemplaire
SEUL, alors que deux en tiennent davantage chacun (2 000 VU, 350 req/s) :

- la marge de 30 % couvre le passage de supervision (toutes les deux
  minutes), le démarrage d'un exemplaire et le délai de garde ;
- **le coach de la recette prend ~20 % de chaque cœur** quand il répond
  (§6) : 1 250 VU, c'est 62 % de ce que tient un exemplaire en charge
  partagée, sous ce qui lui reste ;
- une rafale (§6) doit trouver du jeu.

**Cohérence vérifiée** :

- **Plafond de 6** (`production.conf`) : 6 × 10 connexions = 60, sous les 80
  laissés par `max_connections=100` ; le pool d'un exemplaire en utilise
  moins d'une en moyenne. La base ne sature pas avant.
- **Un exemplaire par cœur** : la règle du plafond (`nproc`) est confirmée.
- **Mémoire** : 380 à 500 Mo par exemplaire à saturation, sous les 768 Mo
  de `CARLYS_API_MEM_LIMIT` (avec `--max-semi-space-size=32`).
- **`max_conns=128`** : un exemplaire sain a une dizaine de requêtes en
  cours (loi de Little : 275 req/s × 29 ms en moyenne, deux exemplaires à
  3 200 VU), ~35 au bord de la saturation (350 req/s × 99 ms) : la borne
  n'agit qu'au-delà, et sur les pointes passagères (les neuf lectures de
  l'accueil partent ensemble).
- La latence moyenne (`CARLYS_SCALE_LATENCY_HIGH_MS=750`) reste le bon
  signal d'appoint : au bord de la saturation, elle passe de quelques
  dizaines de ms à plusieurs centaines en un palier.

## 8. Combien d'utilisateurs simultanés

Personnes ACTIVES (§3), au **seuil** (p95 sous 100 ms) et à la **rupture**
(dernier palier sain mesuré), sur des cœurs comme ceux du banc :

| Exemplaires | Personnes simultanées, au seuil | jusqu'à la rupture | Débit au seuil | Cœurs, sans recette |
| --- | --- | --- | --- | --- |
| 1 | 1 250 | ~1 800 (mesuré) | 220 req/s | 2 |
| 2 (plancher de production) | 2 500 | ~4 000 (mesuré) | 440 req/s | 3 |
| 3 | 3 750 | ~6 000 | 660 req/s | 4 |
| 4 | 5 000 | ~8 000 | 880 req/s | 5 |
| 5 | 6 250 | ~10 000 | 1 100 req/s | 6 |
| 6 (plafond) | 7 500 | ~12 000 | 1 320 req/s | 7 à 8 |

Soit, **sur un serveur de N cœurs : N − 1 exemplaires (six au plus),
× 1 250 personnes actives au seuil, × 2 000 à la rupture**. Le cœur restant
porte PostgreSQL (43 % d'un cœur à 700 req/s), Nginx (8 %), Redis, MinIO
et l'admin. Mesuré jusqu'à deux exemplaires sur ce scénario (trois sur le
scénario partiel) ; au-delà, c'est une extrapolation linéaire que rien dans
la mesure ne contredit — la base, seule ressource partagée, reste loin de
sa limite.

**Avec la recette sur le même hôte** — la configuration de production :

- ses exemplaires de l'API (un ou deux) sont presque au repos, mais son
  **coach sur processeur** prend ~20 % de chaque cœur quand il répond
  (§6) : compter **0,8 cœur utile par cœur** pendant ces minutes-là. Sur
  4 cœurs : ~2,4 cœurs pour la production, soit **≈ 3 000 personnes au
  seuil, ≈ 4 800 à la rupture** au lieu de 3 750 et 6 000 ;
- la recette a sa propre base, son Redis et son MinIO : quelques pour cent
  de cœur au repos.

**Une rafale** (nouvelle version qui déconnecte, notification à toute la
base) : un exemplaire absorbe 1 500 ouvertures en 10 s en refusant
proprement un tiers des requêtes, réessayées dans la seconde ; 600
connexions Argon2 en 10 s se servent en 0,6 s au p95, sur leur budget à
part, sans gêner le reste de l'application (§6).

**Un cœur plus lent** que le Xeon 2,1 GHz du banc fait tout baisser au
prorata ; un cœur récent, monter. À remesurer sur le serveur dès qu'il est
connu : le même banc, monté sur sa machine avec une base dédiée
`carlys_charge` (§2), donne les chiffres réels.
