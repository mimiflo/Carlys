#!/usr/bin/env bash
# Banc de charge — la pile LOCALE mesurée : N exemplaires de l'API buildée
# (`node dist/main`, NODE_ENV=production, réglages de commun.conf et
# production.conf) derrière un Nginx monté comme en production (amont
# least_conn + keepalive, snippets du dépôt), avec ce que l'API appelle :
#   • un MinIO local (photos de repas, scans d'assiette) — le binaire
#     officiel, ou construit depuis ses sources épinglées ($MINIO,
#     docs/deployment/capacite.md dit comment) ;
#   • les services tiers IMITÉS (faux/serveurs.mjs : Open Food Facts, worker
#     du coach), que l'API joint par ses adresses de production grâce au
#     préchargement faux/aiguillage.cjs. Rien ne sort de la machine.
#
#   local.sh demarrer <exemplaires> <DATABASE_URL> <REDIS_URL>
#   local.sh arreter
#
# Exemplaire i (0, 1, …) : port 3101+i, épinglé sur le cœur i (`taskset`) —
# en production un exemplaire par cœur, c'est la règle du plafond (nproc).
# Nginx (un worker par cœur, `worker_processes auto` comme sur le serveur,
# tous épinglés), MinIO, les faux services et le banc k6 : sur le DERNIER cœur.
# L'API fait confiance à DEUX sauts (TRUST_PROXY_HOPS=2, la production) :
# Nginx, puis le banc, qui joue le proxy de bord en posant X-Forwarded-For.
#
# Secrets : tirés au hasard à chaque démarrage, jamais écrits dans le dépôt ;
# banc.sh les relit, clé par clé, dans secrets.env (0600) pour signer les
# webhooks et lire /metrics. Les URL publiques visent .invalid : l'API
# refuse de démarrer en production sur une adresse locale, et le banc
# n'envoie aucun e-mail.
# Journaux et état : $BANC_DIR (défaut ${TMPDIR:-/tmp}/carlys-banc-charge-<uid>),
# privé (700) — commun.sh refuse un dossier ouvert aux autres. Seules les
# adresses de cette machine sont acceptées (DATABASE_URL, REDIS_URL).
# Profil processeur d'un exemplaire, écrit à son arrêt (`local.sh arreter`) :
#   BANC_NODE_ARGS="--cpu-prof --cpu-prof-dir=/tmp/profils" local.sh demarrer …
# Amonts : ceux de la production (_replicas.sh), l'authentification sur le
# sien ; réglables pour une expérience : BANC_MAX_CONNS (128),
# BANC_MAX_CONNS_AUTH (8), BANC_KEEPALIVE (256), BANC_AUTH_SEPAREE (oui).
# Requêtes du coach en parallèle par exemplaire : BANC_COACH_PARALLELE (8),
# soit COACH_MAX_CONCURRENT_REQUESTS.
set -euo pipefail

ici="$(cd "$(dirname "$0")" && pwd)"
api="$(cd "$ici/../.." && pwd)"
depot="$(cd "$api/../.." && pwd)"
# shellcheck source=apps/api/tools/banc-charge/commun.sh
. "$ici/commun.sh"
dir="$(banc_dossier)"

# Lit une clé de la configuration versionnée du serveur (production.conf
# l'emporte sur commun.conf), pour ne rien recopier.
conf() {
  local valeur
  valeur="$(grep -h "^$1=" "$depot/infrastructure/server/config/commun.conf" \
    "$depot/infrastructure/server/config/production.conf" | tail -n 1 | cut -d= -f2-)"
  [ -n "$valeur" ] || { echo "réglage $1 introuvable" >&2; exit 1; }
  printf '%s' "$valeur"
}

# Les bornes de l'amont de la production (scripts/server/_replicas.sh), lues
# là-bas pour ne rien recopier.
borne() {
  sed -n "s/^$1=//p" "$depot/scripts/server/_replicas.sh"
}

arreter() {
  if [ -f "$dir/nginx.pid" ]; then nginx -p "$dir" -c "$dir/nginx.conf" -s stop 2> /dev/null || true; fi
  for f in "$dir"/api-*.pid "$dir/minio.pid" "$dir/faux.pid"; do
    [ -f "$f" ] || continue
    kill "$(cat "$f")" 2> /dev/null || true
    rm -f "$f"
  done
  sleep 1
}

# lancer <nom> <cœur> <commande…> : en arrière-plan, épinglé, journal et pid
# dans $dir.
lancer() {
  local nom="$1" coeur="$2"
  shift 2
  taskset -c "$coeur" "$@" > "$dir/$nom.log" 2>&1 &
  echo $! > "$dir/$nom.pid"
}

attendre() {
  local i
  for ((i = 0; i < 60; i++)); do
    curl -fsS -o /dev/null "$1" 2> /dev/null && return 0
    sleep 1
  done
  echo "$1 ne répond pas en 60 s (journaux : $dir)" >&2
  exit 1
}

demarrer() {
  local n="$1" database_url="$2" redis_url="$3" coeurs dernier i port amont="" amont_auth=""
  coeurs="$(nproc)"
  dernier=$((coeurs - 1))
  if [ "$n" -lt 1 ] || [ "$n" -ge "$coeurs" ]; then
    echo "1 à $dernier exemplaires sur $coeurs cœurs" >&2
    exit 1
  fi
  # Rien que cette machine : jamais une vraie base, jamais un vrai Redis.
  adresse_locale DATABASE_URL "$database_url" || exit 2
  adresse_locale REDIS_URL "$redis_url" || exit 2
  pg_local || exit 2
  arreter
  [ -f "$api/dist/main.js" ] || { echo "API non buildée : pnpm --filter @carlys/api build" >&2; exit 1; }
  command -v "${MINIO:-minio}" > /dev/null || { echo "MinIO introuvable (MINIO=…)" >&2; exit 1; }

  # Tirés au hasard, exportés pour l'API, puis écrits (0600) pour banc.sh,
  # qui les relit clé par clé.
  JWT_ACCESS_SECRET="$(openssl rand -hex 32)"
  LOG_FINGERPRINT_SECRET="$(openssl rand -hex 32)"
  S3_ACCESS_KEY_ID="banc$(openssl rand -hex 4)"
  S3_SECRET_ACCESS_KEY="$(openssl rand -hex 16)"
  STRIPE_WEBHOOK_SECRET="whsec_$(openssl rand -hex 16)"
  REVENUECAT_WEBHOOK_SECRET="$(openssl rand -hex 16)"
  METRICS_TOKEN="$(openssl rand -hex 16)"
  export JWT_ACCESS_SECRET LOG_FINGERPRINT_SECRET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY \
    STRIPE_WEBHOOK_SECRET REVENUECAT_WEBHOOK_SECRET METRICS_TOKEN
  (
    umask 077
    for cle in JWT_ACCESS_SECRET LOG_FINGERPRINT_SECRET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY \
      STRIPE_WEBHOOK_SECRET REVENUECAT_WEBHOOK_SECRET METRICS_TOKEN; do
      printf '%s=%s\n' "$cle" "${!cle}"
    done > "$dir/secrets.env"
  )

  MINIO_ROOT_USER="$S3_ACCESS_KEY_ID" MINIO_ROOT_PASSWORD="$S3_SECRET_ACCESS_KEY" \
    lancer minio "$dernier" "${MINIO:-minio}" server --quiet --address 127.0.0.1:9000 "$dir/minio-donnees"
  lancer faux "$dernier" node "$ici/faux/serveurs.mjs"
  attendre http://127.0.0.1:9000/minio/health/live

  local environnement=(
    NODE_ENV=production
    DATABASE_URL="$database_url" REDIS_URL="$redis_url" TRUST_PROXY_HOPS=2
    RATE_LIMIT_TTL_SECONDS="$(conf RATE_LIMIT_TTL_SECONDS)"
    RATE_LIMIT_MAX_REQUESTS="$(conf RATE_LIMIT_MAX_REQUESTS)"
    UV_THREADPOOL_SIZE="$(conf UV_THREADPOOL_SIZE)"
    ARGON2_MEMORY_KIB="$(conf ARGON2_MEMORY_KIB)"
    ARGON2_TIME_COST="$(conf ARGON2_TIME_COST)"
    ARGON2_PARALLELISM="$(conf ARGON2_PARALLELISM)"
    JWT_ACCESS_TTL_SECONDS="$(conf JWT_ACCESS_TTL_SECONDS)"
    LOG_LEVEL="$(conf LOG_LEVEL)" SWAGGER_ENABLED=false
    JWT_ACCESS_SECRET LOG_FINGERPRINT_SECRET METRICS_TOKEN
    STRIPE_WEBHOOK_SECRET REVENUECAT_WEBHOOK_SECRET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY
    STRIPE_PRICE_MONTHLY=price_banc_mensuel STRIPE_PRICE_YEARLY=price_banc_annuel
    REVENUECAT_PRODUCT_MONTHLY=banc_mensuel REVENUECAT_PRODUCT_YEARLY=banc_annuel
    COACH_ENABLED=true COACH_API_BASE_URL=http://ollama:11434/v1
    COACH_MODEL=banc COACH_VISION_MODEL=banc-vision
    COACH_MAX_CONCURRENT_REQUESTS="${BANC_COACH_PARALLELE:-8}"
    CORS_ORIGINS=https://app.carlys.invalid PUBLIC_APP_URL=https://app.carlys.invalid
    S3_ENDPOINT=http://minio:9000 S3_PUBLIC_BASE_URL=https://media.carlys.invalid/carlys-media
    SMTP_HOST=smtp.invalid 'EMAIL_FROM=Carlys <no-reply@carlys.invalid>'
  )
  # Un nom seul prend la valeur de la variable du même nom. Le tout part dans
  # un fichier privé lu par `node --env-file` : aucun secret sur une ligne de
  # commande, que `ps` montre à tous.
  (
    umask 077
    for ligne in "${environnement[@]}"; do
      [[ "$ligne" == *=* ]] || ligne="$ligne=${!ligne}"
      printf '%s="%s"\n' "${ligne%%=*}" "${ligne#*=}"
    done > "$dir/api.env"
  )
  local lanceur_api=(env -i PATH="$PATH" HOME="$HOME" node --env-file="$dir/api.env")

  # Le catalogue d'offres (Stripe, RevenueCat) que les webhooks référencent.
  (cd "$api" && "${lanceur_api[@]}" dist/cli/subscription-catalog > "$dir/catalogue.log" 2>&1)

  for ((i = 0; i < n; i++)); do
    port=$((3101 + i))
    # shellcheck disable=SC2046,SC2086 # des listes d'options, découpées exprès
    (cd "$api" && lancer "api-$port" "$i" env -i PATH="$PATH" HOME="$HOME" PORT="$port" \
      node --env-file="$dir/api.env" $(conf CARLYS_API_NODE_OPTIONS) --require "$ici/faux/aiguillage.cjs" \
      ${BANC_NODE_ARGS:-} dist/main)
    amont+="    server 127.0.0.1:$port max_fails=3 fail_timeout=10s max_conns=${BANC_MAX_CONNS:-$(borne NGINX_API_MAX_CONNS)};"$'\n'
    amont_auth+="    server 127.0.0.1:$port max_fails=3 fail_timeout=10s max_conns=${BANC_MAX_CONNS_AUTH:-$(borne NGINX_API_MAX_CONNS_AUTH)};"$'\n'
  done

  # BANC_AUTH_SEPAREE=non : l'authentification sur l'amont principal, comme
  # avant son budget à part — pour mesurer ce que ce budget change.
  local amont_connexion=carlys_api_banc_auth
  [ "${BANC_AUTH_SEPAREE:-oui}" = non ] && amont_connexion=carlys_api_banc
  cat > "$dir/nginx.conf" << EOF
worker_processes auto;
worker_cpu_affinity$(for ((i = 0; i < coeurs; i++)); do printf ' 1%0*d' "$dernier" 0; done);
pid $dir/nginx.pid;
error_log $dir/nginx-erreurs.log warn;
worker_rlimit_nofile $(ulimit -Hn);
events { worker_connections $(ulimit -Hn); }
http {
  include conf.d/carlys-journal.conf;
  access_log off;
  client_body_temp_path $dir/nginx-tmp;
  proxy_temp_path $dir/nginx-tmp;
  upstream carlys_api_banc {
    zone carlys_api_banc 64k;
    least_conn;
$amont    keepalive ${BANC_KEEPALIVE:-256};
    keepalive_requests 1000;
  }
  upstream carlys_api_banc_auth {
    zone carlys_api_banc_auth 64k;
    least_conn;
$amont_auth    keepalive 64;
    keepalive_requests 1000;
  }
  server {
    listen 127.0.0.1:8080;
    client_max_body_size 1m;
    include snippets/carlys-proxy.conf;
    include snippets/carlys-compression-api.conf;
    include snippets/carlys-api-surcharge.conf;
    set \$carlys_cors_origine "";
    set \$carlys_cors_identifiants "";
    location /api/v1/auth/ { gzip off; proxy_pass http://carlys_api_banc; }
    location /api/v1/admin/auth/ { gzip off; proxy_pass http://carlys_api_banc; }
    location ~* ^/api/v1/(auth/(login|register|reset-password|change-password)|admin/auth/login)/?\$ { gzip off; proxy_pass http://$amont_connexion; }
    location ~ ^/api/v1/nutrition/meals/[^/]+/photo$ { client_max_body_size 6m; proxy_pass http://carlys_api_banc; }
    location = /api/v1/nutrition/meal-scans { client_max_body_size 6m; proxy_pass http://carlys_api_banc; }
    location / { proxy_pass http://carlys_api_banc; }
  }
}
EOF
  # Les snippets et conf.d du dépôt, sous le même chemin relatif que sur le
  # serveur.
  rm -rf "$dir/snippets" "$dir/conf.d"
  cp -r "$depot/infrastructure/nginx/snippets" "$dir/snippets"
  cp -r "$depot/infrastructure/nginx/conf.d" "$dir/conf.d"
  mkdir -p "$dir/nginx-tmp"
  nginx -p "$dir" -c "$dir/nginx.conf"

  for ((port = 3101; port < 3101 + n; port++)); do
    attendre "http://127.0.0.1:$port/health/ready"
  done
  echo "$n exemplaire(s) prêt(s) derrière http://127.0.0.1:8080"

  (cd "$api" && BANC_URL=http://127.0.0.1:8080 DATABASE_URL="$database_url" node "$ici/preparer.mjs" "$dir/admin-jetons.json")
}

case "${1:-}" in
  demarrer) demarrer "${2:?exemplaires}" "${3:?DATABASE_URL}" "${4:?REDIS_URL}" ;;
  arreter) arreter ;;
  *)
    echo "usage : $0 demarrer <exemplaires> <DATABASE_URL> <REDIS_URL> | arreter" >&2
    exit 2
    ;;
esac
