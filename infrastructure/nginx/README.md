# Nginx — reverse proxy (recette / production)

Nginx tourne sur **l'hôte**, pas dans un conteneur. Tout le reste de Carlys —
API, admin, MinIO — n'écoute que sur la boucle locale, et PostgreSQL et Redis
ne publient aucun port du tout.

## Où ce Nginx se situe : il ne termine plus le TLS

```
Internet / mobile / navigateur
      │ HTTPS 443
      ▼
reverse proxy réseau  rtr1.briancon.luuc.fr      ← termine le TLS, détient les certificats
      │ HTTP interne
      ▼
serveur Carlys  172.16.0.158:80
      │
      ▼
Nginx Carlys (ces fichiers) — HTTP sur le port 80, uniquement
      │
      ▼
services Docker sur 127.0.0.1
```

Les six noms publics pointent en DNS vers **rtr1**, jamais vers cette machine :

| | production | recette |
| - | ---------- | ------- |
| API | `api.DOMAINE` | `api-staging.DOMAINE` |
| Web | `app.DOMAINE` | `app-staging.DOMAINE` |
| Médias | `media.DOMAINE` | `media-staging.DOMAINE` |

Ce que cela retire de ces fichiers : aucun `listen 443`, aucun
`ssl_certificate`, aucune redirection HTTP → HTTPS, aucun
`/.well-known/acme-challenge/`. **Rien à obtenir, rien à renouveler, aucun
certbot à installer sur ce serveur** : les certificats publics ne lui
appartiennent pas.

Ce que cela ne change pas : les `server_name`, le routage, les limites de
taille, le refus de `/metrics`, la fermeture de la racine du bucket, les
en-têtes de sécurité — et **les URL publiques, qui restent en `https://`**
(`PUBLIC_APP_URL`, `CORS_ORIGINS`, `S3_PUBLIC_BASE_URL`, `CARLYS_API_BASE_URL`,
`CARLYS_PUBLIC_WEB_BASE_URL`). HTTPS existe toujours pour le client ; il est
seulement terminé un cran plus haut. Le fait que rtr1 → Carlys soit en clair ne
doit jamais produire un `http://`.

## Les fichiers

| Fichier | Rôle |
| ------- | ---- |
| `snippets/carlys-proxy.conf` | en-têtes de proxy, partagés par les six vhosts |
| `snippets/carlys-compression-api.conf` | compression gzip du JSON des deux vhosts `api` ; chaque valeur y est justifiée et mesurée |
| `snippets/carlys-api-surcharge.conf` | API saturée ou tombée : 503 + `Retry-After` à l'enveloppe d'erreur de l'API, jamais un 502 nu ; trop lente : 504 `GATEWAY_TIMEOUT`, sans `Retry-After` (inclus par les deux vhosts `api`) |
| `snippets/carlys-api-refus.conf` | en-têtes des réponses que Nginx produit à la place de l'API (HSTS, `nosniff`, `X-Robots-Tag`, `X-Request-Id`, CORS du back-office) |
| `snippets/carlys-hsts.conf` | la seule copie de la valeur HSTS, incluse par chaque bloc et chaque location qui pose ses propres en-têtes |
| `conf.d/carlys-journal.conf` | niveau `http` : le format de journal `carlys_sans_jeton`, qui masque la valeur de tout paramètre `…token=` dans la requête et le Referer. Installé par `setup.sh` dans `/etc/nginx/conf.d/` ; sans lui, `nginx -t` refuse les vhosts (« unknown log format »). Le journal d'ERREURS n'a pas de format : les deux pages à jeton (`/verify-email`, `/reset-password`) y sont donc réduites au niveau `emerg` par leur propre `location` dans les vhosts `app`, sans quoi un 502 de l'admin y recopierait le jeton en clair |
| `tests/nginx_test.sh` | charge ces vhosts dans un vrai nginx devant une application factice : aucun jeton au journal d'accès, ni au journal d'erreurs quand l'amont est tombé, liens intacts, JSON compressé même relayé en HTTP/1.0, jamais les réponses d'authentification |
| `carlys-api-upstream.conf.example` | gabarit de l'amont **engendré** de l'API — le fichier réel est écrit par `carlysctl` |
| `carlys-production.conf.example` | `api.` / `app.` / `media.` → 3000-3019 / 3050 / 9000 |
| `carlys-staging.conf.example` | `api-staging.` / `app-staging.` / `media-staging.` → 3100-3119 / 3150 / 9200 |
| `carlys-attrape-tout.conf.example` | le `default_server` du port 80 : tout nom d'hôte qu'on ne sert pas |

### L'amont de l'API n'est pas dans ces fichiers

Les vhosts déclarent l'amont de l'admin et celui de MinIO, mais **pas** celui de
l'API. L'API tourne en plusieurs exemplaires, Docker attribue à chacun un port
libre pris dans une plage, et rien ne garantit lesquels — mesuré : à quatre
exemplaires sur une plage de dix, l'attribution était 3403, 3404, 3406, 3407.
Une liste écrite à la main serait fausse dès la première mise à l'échelle, et
fausse **en silence** : Nginx enverrait du trafic vers un port que plus
personne n'écoute.

L'amont est donc engendré par `carlysctl`, qui lit les ports réels chez Docker,
dans `/etc/nginx/conf.d/carlys-<env>-api-upstream.conf`. Ce répertoire est
inclus par le `nginx.conf` du système **avant** `sites-enabled`.

Conséquence à connaître : tant que ce fichier n'existe pas, `nginx -t` échoue
par `[emerg] host not found in upstream "carlys_api_production"`.
`scripts/server/setup.sh` en pose donc une version à un seul exemplaire dès
l'installation, avant même de démarrer Nginx.

Les deux fichiers d'environnement sont indépendants : on peut n'activer que la
recette, puis ajouter la production quand ses DNS existent — il n'y a plus
d'étape « certificats » à attendre. Le snippet, lui, est requis par les deux.
L'attrape-tout est indépendant des trois autres et ne demande plus rien à
générer au préalable : il s'active seul, dès le premier environnement.

Installation, remplacement du domaine et ordre des opérations :
**[le guide de mise en route](../../docs/deployment/mise-en-route-serveur.md)**.

## Deux prérequis hors de ces fichiers — à vérifier, pas à supposer

Ces fichiers ne sont corrects que si la machine et rtr1 tiennent deux
engagements qu'aucun `nginx -t` ne peut contrôler.

**1. Le port 80 de cette machine n'est joignable que depuis rtr1.**
`snippets/carlys-proxy.conf` pose `X-Forwarded-Proto: https` en dur ; l'API voit
donc `req.secure = true` alors que tout le trajet interne est en clair. C'est
ce qui garantit que les URL publiques restent en `https://` — et c'est ce qui
rend le pare-feu obligatoire : sans lui, n'importe qui obtient ce
`req.secure = true` mensonger, et surtout parle à l'API sans être passé par le
point 2.

**2. Sur rtr1, dans le vhost qui sert les six noms Carlys :**

```nginx
proxy_set_header Host              $host;         # conserver le Host original
proxy_set_header X-Forwarded-For   $remote_addr;  # ou $proxy_add_x_forwarded_for ; jamais $http_x_forwarded_for
proxy_set_header X-Forwarded-Proto https;
```

rtr1 peut écraser l'en-tête ou y ajouter : dans les deux cas il y met en
dernier l'adresse qu'il voit, et c'est elle que les deux sauts retiennent.
S'il relayait l'en-tête du client tel quel, n'importe quel client se ferait
passer pour n'importe quelle adresse : limitation de débit contournée et
journal d'audit empoisonné. Le raisonnement complet et les mesures (dont
celle de la chaîne réelle, le 12 octobre 2026 : rtr1 ajoute, et c'est sûr) sont dans
`snippets/carlys-proxy.conf` et dans `docs/security/reverse-proxy.md`.

## Ce que ces fichiers garantissent

- **En-têtes de sécurité conservés bien que le TLS soit ailleurs.** HSTS est un
  en-tête de *réponse* : il traverse rtr1 jusqu'au navigateur, qui l'applique à
  l'origine `https://` qu'il a réellement contactée. Le poser ici protège si
  rtr1 oublie de le faire, et couvre les réponses que Nginx produit lui-même
  (404, 413) comme tout ce que sert le vhost `media` — que helmet, côté API, ne
  voit jamais.
- **Adresse du client** transmise en `X-Forwarded-For` par
  `snippets/carlys-proxy.conf`, qui **ajoute** l'adresse de rtr1 à ce que rtr1 a
  écrit. Il y a deux proxys dans la chaîne, donc l'API doit tourner avec
  **`TRUST_PROXY_HOPS=2`** (c'était 1 quand ce Nginx était seul en façade ; à 1,
  `req.ip` vaudrait l'adresse de rtr1 pour tout le trafic). Les deux réglages ne
  valent que l'un par l'autre, et seulement si rtr1 y met l'adresse qu'il voit
  — voir ci-dessus.
- **Limites de taille alignées sur le code**, jamais devinées : `1m` pour les
  corps JSON (`MAX_JSON_BODY_SIZE`), `64m` sur `/api/v1/admin/media`
  (`MEDIA_TRANSPORT_HARD_CAP_BYTES`). Nginx s'aligne sur le plafond de
  transport et non sur `MEDIA_MAX_UPLOAD_BYTES`, qui est réglable par
  environnement : c'est l'API qui doit refuser un fichier trop lourd, avec son
  enveloppe d'erreur, et Nginx qui ne doit jamais couper avant elle. Même
  règle pour la photo d'un repas : `6m` sur
  `~ ^/api/v1/nutrition/meals/[^/]+/photo$` et sur
  `= /api/v1/nutrition/meal-scans` (le scan d'assiette, même borne),
  au-dessus des 5 Mio de `MEAL_PHOTO_MAX_BYTES` et de l'enveloppe multipart ;
  `tests/nginx_test.sh` envoie 3 et 7 Mio sur les deux. (Le reverse proxy
  réseau en tête, rtr1, doit laisser passer au moins autant.)
- **`/metrics` refusé** publiquement : le collecteur l'interroge sur la boucle
  locale.
- **Médias en lecture seule.** Le vhost `media` n'expose que le préfixe du
  bucket public (`/carlys-media/`) — jamais la racine de l'API S3 de MinIO —,
  refuse toute méthode autre que `GET`/`HEAD`, efface les cookies dans les deux
  sens et sert avec un cache long (`immutable` : une clé d'objet est
  `<kind>/<uuid>.<extension>`, son contenu ne change jamais).
- **Le bucket PRIVÉ n'est servi par aucun vhost.** Les photos de repas vivent
  dans `S3_PRIVATE_BUCKET` (`carlys-private`), sans politique anonyme ; le
  vhost `media` n'en expose rien (`location / { return 404; }` au-delà du
  préfixe public). Seule l'API les lit, avec ses identifiants, et ne les rend
  qu'à leur propriétaire par `GET /api/v1/nutrition/meals/:id/photo`. Ne
  JAMAIS ajouter de `location /carlys-private/` : ce serait une seconde porte,
  sans contrôle de propriétaire.
- **Recette non indexable** : `X-Robots-Tag` sur chaque réponse et un
  `robots.txt` servi par Nginx. Un mot de passe HTTP est possible en plus, mais
  il n'est pas le défaut — le fichier de recette explique ce qu'il casse
  (liens des e-mails, liens légaux de l'application mobile) et comment
  l'activer sans les casser.
- **Aucun hôte inconnu ne tombe sur un vhost de Carlys.** Le guide fait retirer
  le vhost par défaut de la distribution ; l'attrape-tout reprend cette place et
  ferme la connexion (`return 444`). Sans lui, Nginx élirait comme défaut le
  premier bloc rencontré — l'API de production.

## HTTP/2, TLS, ACME : ce qui a quitté ces fichiers

- **HTTP/2** se négocie dans la poignée de main TLS (ALPN) : il se termine donc
  sur rtr1, avec le TLS. Entre rtr1 et cette machine, c'est du HTTP/1.1 en clair
  (`proxy_http_version 1.1;` dans le snippet). Plus aucun `listen … http2` ici,
  et donc plus d'arbitrage de compatibilité à tenir : la question posée par
  `http2 on;` (apparue en Nginx 1.25.1, absente du 1.22.1 de Debian 12 et du
  1.18.0 d'Ubuntu 22.04) ne se pose plus du tout.
- **ACME / certbot** : les défis `/.well-known/acme-challenge/` ne sont plus
  servis ici, ni par les vhosts nommés ni par l'attrape-tout. Les émissions et
  les renouvellements sont l'affaire de rtr1.
- **Certificat auto-signé de l'attrape-tout** : disparu avec le `listen 443`.
  Son rôle a changé et le fichier l'explique — il ne protège plus d'un mauvais
  certificat, il empêche qu'un `Host` inconnu, ou une requête arrivant en direct
  sur l'IP, atteigne le premier bloc déclaré, c'est-à-dire l'API de production.
  Si `/etc/nginx/ssl/attrape-tout.{crt,key}` traîne d'une installation
  antérieure, plus rien ne le référence : il peut être supprimé.

En développement local, Nginx n'est pas nécessaire : l'API (3000) et l'admin
(3001) sont exposés directement par `docker-compose.yml`.

## Vérifier avant de recharger

```bash
sudo nginx -t && sudo systemctl reload nginx
```

`nginx -t` n'est pas une formalité : il ouvre réellement les sockets.

Ces fichiers ont été éprouvés autrement que par relecture. `nginx -t` vert sur
les **sept vhosts** (3 production + 3 recette + l'attrape-tout) avec **1.18.0,
1.22.1 et 1.27** — les deux premières étant celles d'Ubuntu 22.04 et de
Debian 12 —, et sans aucun avertissement sur 1.27, là où le `listen … http2`
d'avant en produisait un.

Puis un Nginx réellement démarré devant des doublures d'amont, pour vérifier ce
qui ne se voit pas dans le texte. Ce qui a été mesuré, avec un `Host:` posé à la
main sur chaque requête :

| Requête | Résultat |
| ------- | -------- |
| `GET /api/v1/…` sur `api.` | atteint l'amont avec `X-Forwarded-Proto: https` et `X-Forwarded-Port: 443`, alors que la requête est arrivée en clair sur le port 80 |
| `GET /metrics` sur `api.` | 403 |
| `GET /` sur `api.` | 404 |
| `GET /_next/static/x.js` sur `app.` | `Cache-Control: …immutable` **et** HSTS ensemble (`add_header` REMPLACE les en-têtes hérités dès qu'on en ajoute un dans une `location` — d'où les répétitions apparentes) |
| `GET /carlys-media/` sur `media.` | 404 (racine du bucket fermée) |
| `GET /carlys-media/avatar/abc.png` | le `Set-Cookie` posé par la doublure MinIO n'atteint pas le client |
| `PUT /carlys-media/avatar/abc.png` | 403 |
| `GET /robots.txt` sur `app-staging.` | `User-agent: * / Disallow: /` |
| `Host: inconnu.example`, et une requête sur l'IP sans `Host` servi | connexion fermée sans réponse (curl : « Empty reply from server ») |

Enfin la chaîne des deux proxys : ce que l'API reçoit quand le client
**forge** son propre `X-Forwarded-For: 1.2.3.4` (mesuré sur la chaîne réelle
le 12 octobre 2026, puis rejoué dans Express avec deux sauts) :

| rtr1 pose | l'amont voit | verdict |
| --------- | ------------ | ------- |
| `X-Forwarded-For $remote_addr` (écrase) | `<client>, <rtr1>` — le `1.2.3.4` a disparu | ✅ sûr |
| `X-Forwarded-For $proxy_add_x_forwarded_for` (ajoute) | `1.2.3.4, <client>, <rtr1>` — le forgé reste en tête, mais `TRUST_PROXY_HOPS=2` retient `<client>` | ✅ sûr, à 2 sauts exactement (à 3, le forgé) |
| `X-Forwarded-For $http_x_forwarded_for` (relaie) | `1.2.3.4, <rtr1>` — c'est le forgé que `TRUST_PROXY_HOPS=2` retiendrait | ❌ |

Ce tableau classait l'ajout parmi les échecs : c'était faux, la chaîne réelle
l'a démenti le 12 octobre 2026 (`docs/security/reverse-proxy.md`, section 3).
C'est ce qui fait du point 2 des prérequis une **exigence** et non une
recommandation : rtr1 doit poser l'adresse qu'il voit.
