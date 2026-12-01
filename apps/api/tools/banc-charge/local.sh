#!/usr/bin/env bash
# Banc de charge — la pile LOCALE mesurée : N exemplaires de l'API buildée
# (`node dist/main`, NODE_ENV=production, réglages de commun.conf et
# production.conf) derrière un Nginx monté comme en production (amont
# least_conn + keepalive, snippets du dépôt).
#
#   local.sh demarrer <exemplaires> <DATABASE_URL> <REDIS_URL>
#   local.sh arreter
#
# Exemplaire i (0, 1, …) : port 3101+i, épinglé sur le cœur i (`taskset`) —
# en production un exemplaire par cœur, c'est la règle du plafond (nproc).
# Nginx écoute sur 8080, épinglé sur le DERNIER cœur, avec le banc k6.
# L'API fait confiance à DEUX sauts (TRUST_PROXY_HOPS=2, la production) :
# Nginx, puis le banc, qui joue le proxy de bord en posant X-Forwarded-For.
#
# Secrets : tirés au hasard à chaque démarrage, jamais écrits dans le dépôt.
# Les URL publiques visent .invalid : l'API refuse de démarrer en production
# sur une adresse locale, et le banc n'envoie ni e-mail ni fichier.
# Journaux et état : $BANC_DIR (défaut /tmp/carlys-banc-charge).
# Profil processeur d'un exemplaire, écrit à son arrêt (`local.sh arreter`) :
#   BANC_NODE_ARGS="--cpu-prof --cpu-prof-dir=/tmp/profils" local.sh demarrer …
set -euo pipefail

ici="$(cd "$(dirname "$0")" && pwd)"
api="$(cd "$ici/../.." && pwd)"
depot="$(cd "$api/../.." && pwd)"
dir="${BANC_DIR:-/tmp/carlys-banc-charge}"
mkdir -p "$dir"

# Lit une clé de la configuration versionnée du serveur (production.conf
# l'emporte sur commun.conf), pour ne rien recopier.
conf() {
  local valeur
  valeur="$(grep -h "^$1=" "$depot/infrastructure/server/config/commun.conf" \
    "$depot/infrastructure/server/config/production.conf" | tail -n 1 | cut -d= -f2-)"
  [ -n "$valeur" ] || { echo "réglage $1 introuvable" >&2; exit 1; }
  printf '%s' "$valeur"
}

arreter() {
  if [ -f "$dir/nginx.pid" ]; then nginx -p "$dir" -c "$dir/nginx.conf" -s stop 2> /dev/null || true; fi
  for f in "$dir"/api-*.pid; do
    [ -f "$f" ] || continue
    kill "$(cat "$f")" 2> /dev/null || true
    rm -f "$f"
  done
}

demarrer() {
  local n="$1" database_url="$2" redis_url="$3" coeurs i port amont=""
  coeurs="$(nproc)"
  [ "$n" -ge 1 ] && [ "$n" -lt "$coeurs" ] || { echo "1 à $((coeurs - 1)) exemplaires sur $coeurs cœurs" >&2; exit 1; }
  arreter
  [ -f "$api/dist/main.js" ] || { echo "API non buildée : pnpm --filter @carlys/api build" >&2; exit 1; }

  local jwt empreintes
  jwt="$(openssl rand -hex 32)"
  empreintes="$(openssl rand -hex 32)"
  for ((i = 0; i < n; i++)); do
    port=$((3101 + i))
    (
      cd "$api"
      env -i PATH="$PATH" HOME="$HOME" \
        NODE_ENV=production PORT="$port" \
        DATABASE_URL="$database_url" REDIS_URL="$redis_url" \
        TRUST_PROXY_HOPS=2 \
        RATE_LIMIT_TTL_SECONDS="$(conf RATE_LIMIT_TTL_SECONDS)" \
        RATE_LIMIT_MAX_REQUESTS="$(conf RATE_LIMIT_MAX_REQUESTS)" \
        UV_THREADPOOL_SIZE="$(conf UV_THREADPOOL_SIZE)" \
        ARGON2_MEMORY_KIB="$(conf ARGON2_MEMORY_KIB)" \
        ARGON2_TIME_COST="$(conf ARGON2_TIME_COST)" \
        ARGON2_PARALLELISM="$(conf ARGON2_PARALLELISM)" \
        JWT_ACCESS_TTL_SECONDS="$(conf JWT_ACCESS_TTL_SECONDS)" \
        LOG_LEVEL="$(conf LOG_LEVEL)" SWAGGER_ENABLED=false COACH_ENABLED=false \
        JWT_ACCESS_SECRET="$jwt" LOG_FINGERPRINT_SECRET="$empreintes" \
        METRICS_TOKEN=banc-charge-metriques-locales \
        CORS_ORIGINS=https://app.carlys.invalid PUBLIC_APP_URL=https://app.carlys.invalid \
        S3_ENDPOINT=http://minio.invalid:9000 S3_ACCESS_KEY_ID=banc S3_SECRET_ACCESS_KEY=banc-secret \
        S3_PUBLIC_BASE_URL=https://media.carlys.invalid/carlys-media \
        SMTP_HOST=smtp.invalid EMAIL_FROM='Carlys <no-reply@carlys.invalid>' \
        taskset -c "$i" node "$(conf CARLYS_API_NODE_OPTIONS)" ${BANC_NODE_ARGS:-} dist/main \
        > "$dir/api-$port.log" 2>&1 &
      echo $! > "$dir/api-$port.pid"
    )
    amont+="    server 127.0.0.1:$port max_fails=3 fail_timeout=10s;"$'\n'
  done

  cat > "$dir/nginx.conf" << EOF
worker_processes 1;
worker_cpu_affinity $(printf '1%0*d' $((coeurs - 1)) 0);
pid $dir/nginx.pid;
error_log $dir/nginx-erreurs.log warn;
worker_rlimit_nofile $(ulimit -Hn);
events { worker_connections $(ulimit -Hn); }
http {
  access_log off;
  client_body_temp_path $dir/nginx-tmp;
  proxy_temp_path $dir/nginx-tmp;
  upstream carlys_api_banc {
    least_conn;
$amont    keepalive 32;
    keepalive_requests 1000;
  }
  server {
    listen 127.0.0.1:8080;
    client_max_body_size 1m;
    include $depot/infrastructure/nginx/snippets/carlys-proxy.conf;
    include $depot/infrastructure/nginx/snippets/carlys-compression-api.conf;
    location /api/v1/auth/ { gzip off; proxy_pass http://carlys_api_banc; }
    location / { proxy_pass http://carlys_api_banc; }
  }
}
EOF
  mkdir -p "$dir/nginx-tmp"
  nginx -p "$dir" -c "$dir/nginx.conf"

  for ((i = 0; i < 60; i++)); do
    local prets=0
    for ((port = 3101; port < 3101 + n; port++)); do
      curl -fsS -o /dev/null "http://127.0.0.1:$port/health/ready" 2> /dev/null && prets=$((prets + 1))
    done
    if [ "$prets" -eq "$n" ]; then
      echo "$n exemplaire(s) prêt(s) derrière http://127.0.0.1:8080"
      return 0
    fi
    sleep 1
  done
  echo "exemplaires pas prêts en 60 s : $dir/api-*.log" >&2
  exit 1
}

case "${1:-}" in
  demarrer) demarrer "${2:?exemplaires}" "${3:?DATABASE_URL}" "${4:?REDIS_URL}" ;;
  arreter) arreter ;;
  *)
    echo "usage : $0 demarrer <exemplaires> <DATABASE_URL> <REDIS_URL> | arreter" >&2
    exit 2
    ;;
esac
