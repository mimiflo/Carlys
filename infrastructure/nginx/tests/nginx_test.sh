#!/usr/bin/env bash
# Les vhosts Carlys, chargés par un VRAI nginx, devant une application factice.
#
#   bash infrastructure/nginx/tests/nginx_test.sh
#
# Vérifie ce qu'aucune lecture du fichier ne prouve :
#   - le journal d'accès ne garde AUCUN jeton des liens d'e-mail — ni dans la
#     requête, ni dans le Referer des requêtes que la page déclenche — alors
#     que l'application, elle, reçoit toujours le lien complet ;
#   - le journal d'ERREURS non plus, quand l'amont est tombé (502) : c'est là
#     que nginx recopie la ligne de requête brute ;
#   - le JSON de l'API part compressé, y compris relayé en HTTP/1.0 par un
#     proxy (rtr1), mais pas les petites réponses ni celles
#     d'authentification ;
#   - le flux SSE du coach passe évènement par évènement, sans être retenu ;
#   - les photos (photo d'un repas, scan d'assiette) passent jusqu'à 6 Mio,
#     quand tout autre corps reste coupé à 1 Mio ;
#   - l'authentification a son propre budget de connexions : une rafale de
#     connexions lentes est refusée au-delà, sans gêner les autres routes ;
#   - l'API tombée ou saturée répond 503 + Retry-After à l'enveloppe d'erreur
#     de l'API, jamais un 502 nu ; trop lente, un 504 à part, sans
#     Retry-After (la requête a pu s'exécuter).
#
# Aucun droit root n'est requis : nginx tourne sur un port haut de la boucle
# locale, avec ses fichiers dans un dossier jetable. Sans nginx sur la
# machine, l'essai est SAUTÉ et le dit (échec sous CARLYS_TEST_EXIGER_NGINX=oui).
set -euo pipefail

ICI="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
NGINX_DIR="${CARLYS_TEST_NGINX_DIR:-$(cd -- "$ICI/.." && pwd -P)}"
T="$(mktemp -d)"
chmod 755 "$T"
nettoyer() {
  if [ -f "$T/nginx.pid" ]; then kill "$(cat "$T/nginx.pid")" 2>/dev/null || true; fi
  if [ -n "${APP_PID:-}" ]; then kill "$APP_PID" 2>/dev/null || true; fi
  rm -rf "$T"
}
trap nettoyer EXIT
[ -z "${CARLYS_TEST_GARDER:-}" ] || trap - EXIT

echecs=0; reussis=0
verifier() {
  if [ "$2" = "$3" ]; then reussis=$((reussis + 1)); printf '  ok    %s\n' "$1"
  else echecs=$((echecs + 1)); printf '  ÉCHEC %s : attendu « %s », obtenu « %s »\n' "$1" "$2" "$3"; fi
  return 0
}

NGINX="$(command -v nginx || true)"
[ -n "$NGINX" ] || [ ! -x /usr/sbin/nginx ] || NGINX=/usr/sbin/nginx
if [ -z "$NGINX" ]; then
  echo "  SAUTÉ nginx absent de cette machine"
  [ "${CARLYS_TEST_EXIGER_NGINX:-non}" != oui ]
  exit $?
fi

libre() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()'; }
PORT="$(libre)"; APP="$(libre)"

# ── L'application factice : note chaque requête reçue, rend du JSON ─────────
cat > "$T/app.py" <<'FIN'
import http.server, json, sys, time
journal = open(sys.argv[2], "a", buffering=1)
gros = json.dumps({"data": [{"id": i, "nom": "Développé couché", "description": "Allongé sur le banc, descendre la barre jusqu'à la poitrine puis pousser."} for i in range(80)], "meta": {}, "requestId": "r"})
class Gestion(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        journal.write(self.path + "\n")
        if "coupe" in self.path:
            # La requête est LUE, puis la connexion se ferme sans réponse :
            # un exemplaire qui meurt en plein traitement.
            self.close_connection = True
            return
        if "trop-lent" in self.path:
            time.sleep(3)
        elif "lent" in self.path:
            time.sleep(0.8)
        corps = (json.dumps({"data": {"ok": True}}) if self.path.startswith("/api/v1/petit") else gros).encode()
        self.send_response(200)
        # L'identifiant que Nginx a transmis, renvoyé pour que le test le lise.
        self.send_header("X-Recu-Request-Id", self.headers.get("X-Request-Id", ""))
        self.send_header("Content-Type", "application/json; charset=utf-8" if self.path.startswith("/api/") else "text/html")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)
    def do_PUT(self):
        # Un envoi de photo : le corps est lu en entier, puis acquitté.
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        corps = b'{"data":{"recu":true}}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)
    def do_POST(self):
        if "/coach/" not in self.path:
            return self.do_PUT()
        # Un flux SSE comme celui du coach : un évènement, une pause, un autre.
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        self.wfile.write(b"event: delta\ndata: {\"text\":\"Bon\"}\n\n"); self.wfile.flush()
        # Sous le délai de lecture d'une seconde du test (plus bas).
        time.sleep(0.6)
        self.wfile.write(b"event: done\ndata: {}\n\n"); self.wfile.flush()
        self.close_connection = True
    def log_message(self, *a): pass
class Serveur(http.server.ThreadingHTTPServer):
    # La file d'attente par défaut (5) refusait les rafales du test.
    request_queue_size = 256
Serveur(("127.0.0.1", int(sys.argv[1])), Gestion).serve_forever()
FIN
python3 "$T/app.py" "$APP" "$T/app.log" &
APP_PID=$!
for _ in $(seq 1 50); do
  curl -s -o /dev/null "http://127.0.0.1:$APP/api/v1/petit" && break
  sleep 0.1
done

# ── La configuration : celle du dépôt, transposée sur la boucle locale ─────
mkdir -p "$T/sites" "$T/conf.d" "$T/snippets" "$T/tmp"
chmod 1777 "$T/tmp"
cp "$NGINX_DIR"/snippets/*.conf "$T/snippets/"
# Seul écart avec le dépôt : un délai de lecture d'une seconde au lieu de
# 60, pour obtenir un 504 sans attendre une minute.
sed -i 's/^proxy_read_timeout .*/proxy_read_timeout 1s;/' "$T/snippets/carlys-proxy.conf"
if [ -d "$NGINX_DIR/conf.d" ]; then cp "$NGINX_DIR"/conf.d/*.conf "$T/conf.d/"; fi
for env_name in production staging; do
  sed -e "s|^\( *\)listen 80;|\1listen 127.0.0.1:$PORT;|" -e '/listen \[::\]:80;/d' \
      -e "s|/var/log/nginx/access.log|$T/access.log|" \
      -e "s|/var/log/nginx/error.log|$T/error.log|" \
      -e "s|server 127.0.0.1:[0-9]*;|server 127.0.0.1:$APP;|" \
      "$NGINX_DIR/carlys-$env_name.conf.example" > "$T/sites/$env_name.conf"
  # L'amont tel que carlysctl l'ENGENDRE (scripts/server/_replicas.sh), pas
  # une copie : ce que le test charge est ce que le serveur chargera.
  ( . "$ICI/../../../scripts/server/_replicas.sh"; nginx_render_upstream "$env_name" "$APP" ) \
    > "$T/conf.d/amont-$env_name.conf"
done
for env_name in production staging; do
  verifier "amont $env_name : zone partagée entre les workers" 1 \
    "$(grep -c "^    zone carlys_api_$env_name 64k;" "$T/conf.d/amont-$env_name.conf")"
  verifier "amont $env_name : keepalive_requests dans les deux amonts" 2 \
    "$(grep -c '^    keepalive_requests 1000;' "$T/conf.d/amont-$env_name.conf")"
done
# Le reste imite le nginx.conf de Debian/Ubuntu : un journal global au format
# `combined`, `gzip on` sans types, conf.d puis sites.
cat > "$T/nginx.conf" <<FIN
worker_processes 2;
pid $T/nginx.pid;
error_log $T/error.log;
events {}
http {
  include /etc/nginx/mime.types;
  access_log $T/global.log;
  gzip on;
  client_body_temp_path $T/tmp/corps;
  proxy_temp_path $T/tmp/proxy;
  fastcgi_temp_path $T/tmp/fcgi;
  uwsgi_temp_path $T/tmp/uwsgi;
  scgi_temp_path $T/tmp/scgi;
  include $T/conf.d/*.conf;
  include $T/sites/*.conf;
}
FIN
# `-e` : sans lui, nginx ouvre d'abord le journal d'erreurs compilé
# (/var/log/nginx/error.log), refusé à un utilisateur ordinaire — la CI.
if ! "$NGINX" -t -e "$T/error.log" -p "$T" -c "$T/nginx.conf" > "$T/test.log" 2>&1; then
  verifier "nginx accepte la configuration" oui non
  sed 's/^/        | /' "$T/test.log"
  printf '\n%s réussi(s), %s échec(s)\n' "$reussis" "$echecs"
  exit 1
fi
verifier "nginx accepte la configuration" oui oui
"$NGINX" -e "$T/error.log" -p "$T" -c "$T/nginx.conf"
for _ in $(seq 1 40); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/" -H 'Host: app.carlys.example')" = 200 ] && break
  sleep 0.1
done

requete() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

echo "journal d'accès sans jeton"
for hote in app.carlys.example app-staging.carlys.example; do
  requete -H "Host: $hote" "http://127.0.0.1:$PORT/reset-password?token=JETON-RESET-$hote" > /dev/null
  requete -H "Host: $hote" "http://127.0.0.1:$PORT/verify-email?token=JETON-VERIF-$hote" > /dev/null
  requete -H "Host: $hote" "http://127.0.0.1:$PORT/reset-password?token=JETON-RSC-$hote&_rsc=1a2b" > /dev/null
  requete -H "Host: $hote" -H "Referer: https://$hote/reset-password?token=JETON-REFERENT-$hote" \
    "http://127.0.0.1:$PORT/favicon.ico" > /dev/null
done
requete -H 'Host: api.carlys.example' -H 'Referer: https://app.carlys.example/verify-email?token=JETON-API' \
  "http://127.0.0.1:$PORT/api/v1/auth/verify-email" > /dev/null
sleep 0.2
verifier "aucun jeton dans le journal d'accès" 0 "$(grep -c 'JETON-' "$T/access.log" 2>/dev/null || true)"
verifier "aucun jeton dans le journal global non plus" 0 "$(grep -c 'JETON-' "$T/global.log" 2>/dev/null || true)"
verifier "les requêtes sont bien journalisées, jeton masqué" 2 \
  "$(grep -c '"GET /reset-password?token=\*\*\* HTTP' "$T/access.log" 2>/dev/null || true)"
verifier "le reste de l'adresse survit (paramètre _rsc)" 2 \
  "$(grep -c 'token=\*\*\*&_rsc=1a2b' "$T/access.log" 2>/dev/null || true)"
verifier "le Referer est masqué lui aussi" 3 "$(grep -c '"https://[a-z.-]*/[a-z-]*?token=\*\*\*"' "$T/access.log" 2>/dev/null || true)"
verifier "l'application reçoit toujours le lien complet (liens intacts)" 1 \
  "$(grep -c '^/reset-password?token=JETON-RESET-app.carlys.example$' "$T/app.log" || true)"

echo
echo "compression du JSON de l'API"
entetes() { curl -s -D - -o /dev/null "$@" | tr -d '\r'; }
for hote in api.carlys.example api-staging.carlys.example; do
  e="$(entetes --http1.0 -H "Host: $hote" -H 'Accept-Encoding: gzip' -H 'Via: 1.1 rtr1' "http://127.0.0.1:$PORT/api/v1/exercises?limit=50")"
  verifier "$hote : JSON relayé en HTTP/1.0 par un proxy → gzip" oui \
    "$(grep -qi '^content-encoding: gzip' <<< "$e" && echo oui || echo non)"
  verifier "$hote : Vary: Accept-Encoding" oui "$(grep -qi '^vary: accept-encoding' <<< "$e" && echo oui || echo non)"
  e="$(entetes -H "Host: $hote" -H 'Accept-Encoding: gzip' "http://127.0.0.1:$PORT/api/v1/petit")"
  verifier "$hote : petite réponse (< 1 Ko) laissée telle quelle" non \
    "$(grep -qi '^content-encoding: gzip' <<< "$e" && echo oui || echo non)"
  for chemin in /api/v1/auth/login /api/v1/admin/auth/login; do
    e="$(entetes -H "Host: $hote" -H 'Accept-Encoding: gzip' "http://127.0.0.1:$PORT$chemin")"
    verifier "$hote : $chemin jamais compressé (BREACH)" non \
      "$(grep -qi '^content-encoding: gzip' <<< "$e" && echo oui || echo non)"
  done
  e="$(entetes -H "Host: $hote" "http://127.0.0.1:$PORT/api/v1/exercises?limit=50")"
  verifier "$hote : sans Accept-Encoding, réponse en clair" non \
    "$(grep -qi '^content-encoding: gzip' <<< "$e" && echo oui || echo non)"
done
brut="$(curl -s -H 'Host: api.carlys.example' "http://127.0.0.1:$PORT/api/v1/exercises?limit=50" | wc -c)"
comprime="$(curl -s -H 'Host: api.carlys.example' -H 'Accept-Encoding: gzip' "http://127.0.0.1:$PORT/api/v1/exercises?limit=50" | wc -c)"
echo "  (réponse de l'application factice : $brut octets bruts, $comprime compressés)"
verifier "le corps compressé se décompresse à l'identique" oui \
  "$(cmp -s <(curl -s -H 'Host: api.carlys.example' "http://127.0.0.1:$PORT/api/v1/exercises?limit=50") \
     <(curl -s -H 'Host: api.carlys.example' -H 'Accept-Encoding: gzip' "http://127.0.0.1:$PORT/api/v1/exercises?limit=50" | gunzip) && echo oui || echo non)"

echo
echo "flux du coach relayé au fil de l'eau"
for hote in api.carlys.example api-staging.carlys.example; do
  debut="$(curl -s -N --max-time 0.4 -X POST -H "Host: $hote" \
    "http://127.0.0.1:$PORT/api/v1/coach/conversations/c/messages/stream" || true)"
  verifier "$hote : le premier évènement arrive avant la fin du flux" oui \
    "$(grep -q '^event: delta' <<< "$debut" && echo oui || echo non)"
  e="$(curl -s -D - -o /dev/null -X POST -H "Host: $hote" "http://127.0.0.1:$PORT/api/v1/coach/conversations/c/messages/stream" | tr -d '\r')"
  verifier "$hote : X-Accel-Buffering transmis à rtr1" oui \
    "$(grep -qi '^x-accel-buffering: no' <<< "$e" && echo oui || echo non)"
done

echo
echo "taille des envois : 6 Mio pour une photo, 1 Mio pour le reste"
# 3 Mio : sous les 5 Mio de MEAL_PHOTO_MAX_BYTES, au-dessus du 1 Mio général.
head -c 3145728 /dev/zero > "$T/photo-3m.jpg"
head -c 7340032 /dev/zero > "$T/photo-7m.jpg"
envoi() { curl -s -o /dev/null -w '%{http_code}' -H 'Expect:' -H "Host: $1" -X "$2" --data-binary "@$T/$3" "http://127.0.0.1:$PORT$4"; }
for hote in api.carlys.example api-staging.carlys.example; do
  verifier "$hote : scan d'assiette de 3 Mio transmis à l'API" 200 \
    "$(envoi "$hote" POST photo-3m.jpg /api/v1/nutrition/meal-scans)"
  verifier "$hote : photo d'un repas de 3 Mio transmise à l'API" 200 \
    "$(envoi "$hote" PUT photo-3m.jpg /api/v1/nutrition/meals/m/photo)"
  verifier "$hote : scan d'assiette de 7 Mio coupé par nginx" 413 \
    "$(envoi "$hote" POST photo-7m.jpg /api/v1/nutrition/meal-scans)"
  verifier "$hote : 3 Mio ailleurs dans l'API restent coupés à 1 Mio" 413 \
    "$(envoi "$hote" POST photo-3m.jpg /api/v1/nutrition/meals)"
done

echo
echo "journal d'accès corrélé à l'API"
# Nginx transmet SON identifiant ($request_id) à l'API, qui le reprend dans
# ses journaux et sa réponse : une ligne du journal d'accès se retrouve
# dans les journaux de l'API, et le statut de l'amont dit qui a répondu.
recu="$(curl -s -D - -o /dev/null -H 'Host: api.carlys.example' -H 'X-Request-Id: forge-par-le-client' \
  "http://127.0.0.1:$PORT/api/v1/petit?correle=1" | grep -i '^x-recu-request-id:' | cut -d ' ' -f 2 | tr -d '\r')"
verifier "l'API reçoit l'identifiant de Nginx (32 hex), pas celui du client" oui \
  "$([[ "$recu" =~ ^[0-9a-f]{32}$ ]] && echo oui || echo non)"
sleep 0.2
verifier "le journal d'accès porte le statut de l'amont et cet identifiant" 1 \
  "$(grep -c "GET /api/v1/petit?correle=1 HTTP/1.1\" 200 .* amont=200 vers=127.0.0.1:$APP id=$recu\$" "$T/access.log" || true)"

echo
echo "Argon2 sur son propre budget de connexions"
# 40 connexions lentes à la fois (Argon2 sous rafale) : l'amont des routes
# qui calculent Argon2 en prend 8 par exemplaire et refuse le reste ; les
# autres routes — rafraîchissement de session compris — ne s'en aperçoivent
# pas.
# Les curl en arrière-plan sont gardés dans $envois : un `wait` nu
# attendrait aussi l'application factice, qui ne finit jamais.
rafale() { # rafale <hôte> <chemin> <nombre> <fichier des statuts>
  local i
  : > "$4"
  envois=()
  for ((i = 0; i < $3; i++)); do
    curl -s -o /dev/null -w '%{http_code}\n' -H "Host: $1" "http://127.0.0.1:$PORT$2" >> "$4" &
    envois+=($!)
  done
}
for chemin in /api/v1/auth/login?lent /api/v1/auth/register?lent /api/v1/auth/reset-password?lent \
  /api/v1/auth/change-password?lent /api/v1/admin/auth/login?lent \
  /api/v1/auth/LOGIN?lent /api/v1/auth/login/?lent /API/V1/ADMIN/AUTH/LOGIN?lent; do
  # Les trois derniers : Express les sert aussi (routage insensible à la
  # casse, barre finale tolérée) — ils ne doivent pas contourner le budget.
  rafale api.carlys.example "$chemin" 40 "$T/rafale-auth"
  sleep 0.2
  pendant="$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: api.carlys.example' "http://127.0.0.1:$PORT/api/v1/petit")"
  wait "${envois[@]}"
  verifier "$chemin : 8 servies, le reste refusé (503)" "8 32" \
    "$(grep -c '^200$' "$T/rafale-auth" || true) $(grep -c '^503$' "$T/rafale-auth" || true)"
  verifier "$chemin : pendant la rafale, les autres routes répondent" 200 "$pendant"
done
# Ce que le journal dit d'un refus pour SATURATION : aucun exemplaire n'a
# été essayé — `vers=` nomme le GROUPE (une ip:port nommerait un
# exemplaire tombé) ; `amont=502`, le statut que Nginx s'est donné.
sleep 0.2
verifier "journal : refus de saturation → vers=<groupe>, amont=502" oui \
  "$(grep -q '"GET /API/V1/ADMIN/AUTH/LOGIN?lent HTTP/1.1" 503 .* amont=502 vers=carlys_api_production_auth id=' "$T/access.log" && echo oui || echo non)"
for chemin in /api/v1/lent /api/v1/auth/refresh?lent /api/v1/admin/auth/totp?lent; do
  rafale api.carlys.example "$chemin" 40 "$T/rafale-api"
  wait "${envois[@]}"
  verifier "$chemin : 40 lentes, toutes servies (128 places de l'amont principal)" 40 \
    "$(grep -c '^200$' "$T/rafale-api" || true)"
done

echo
echo "API trop lente : un 504 à part, sans invitation à réessayer"
# La requête a pu s'exécuter : la rejouer d'office pourrait la doubler.
curl -s -D "$T/entetes504" -o "$T/corps504" -H "Host: api.carlys.example" \
  "http://127.0.0.1:$PORT/api/v1/trop-lent" > /dev/null
verifier "délai dépassé : statut" 504 "$(head -n 1 "$T/entetes504" | cut -d ' ' -f 2)"
verifier "délai dépassé : pas de Retry-After" 0 "$(grep -ci '^retry-after:' "$T/entetes504" || true)"
verifier "délai dépassé : code de l'enveloppe" GATEWAY_TIMEOUT \
  "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["error"]["code"])' "$T/corps504" 2>/dev/null || true)"
verifier "délai dépassé : requestId, une chaîne non vide" oui \
  "$(python3 -c 'import json,sys; r=json.load(open(sys.argv[1]))["error"]["requestId"]; print("oui" if isinstance(r,str) and r else "non")' "$T/corps504" 2>/dev/null || true)"

echo
echo "API coupée APRÈS avoir reçu la requête : un 504, jamais un 503"
# Nginx dit 502 (« upstream prematurely closed »), mais la requête est partie
# vers l'exemplaire, qui a pu l'exécuter : l'inviter à réessayer pourrait la
# doubler. Seul un 502 dont rien n'est parti reste un 503 SERVICE_BUSY.
curl -s -D "$T/entetes-coupe" -o "$T/corps-coupe" -H "Host: api.carlys.example" \
  "http://127.0.0.1:$PORT/api/v1/coupe" > /dev/null
verifier "coupée après réception : statut" 504 "$(head -n 1 "$T/entetes-coupe" | cut -d ' ' -f 2)"
verifier "coupée après réception : pas de Retry-After" 0 "$(grep -ci '^retry-after:' "$T/entetes-coupe" || true)"
verifier "coupée après réception : code de l'enveloppe" GATEWAY_TIMEOUT \
  "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["error"]["code"])' "$T/corps-coupe" 2>/dev/null || true)"

echo
echo "journal d'erreurs sans jeton, amont tombé"
# L'application s'arrête : c'est l'admin redémarré pendant un déploiement.
# nginx répond 502 et écrit l'erreur de l'amont, avec la ligne de requête.
kill "$APP_PID" 2>/dev/null || true
wait "$APP_PID" 2>/dev/null || true
APP_PID=''
for hote in app.carlys.example app-staging.carlys.example; do
  verifier "$hote : amont tombé, la page à jeton répond 502" 502 \
    "$(requete -H "Host: $hote" "http://127.0.0.1:$PORT/reset-password?token=JETON-PANNE-$hote")"
  requete -H "Host: $hote" "http://127.0.0.1:$PORT/verify-email?token=JETON-PANNE-VERIF-$hote" > /dev/null
  requete -H "Host: $hote" "http://127.0.0.1:$PORT/reset-password?token=JETON-PANNE-RSC-$hote&_rsc=1a2b" > /dev/null
  # Le témoin : une autre page de l'hôte, dont l'erreur DOIT s'écrire — sans
  # lui, un journal vide prouverait seulement que rien n'a été journalisé.
  requete -H "Host: $hote" "http://127.0.0.1:$PORT/login?temoin=TEMOIN-$hote" > /dev/null
done
sleep 0.2
verifier "aucun jeton dans le journal d'erreurs" 0 "$(grep -c 'JETON-' "$T/error.log" 2>/dev/null || true)"
verifier "la panne reste écrite pour les autres pages (témoin)" 2 \
  "$(grep -c 'upstream.*request: "GET /login?temoin=TEMOIN-' "$T/error.log" 2>/dev/null || true)"
verifier "le 502 des pages à jeton reste au journal d'accès, jeton masqué" 2 \
  "$(grep -c '"GET /reset-password?token=\*\*\* HTTP/1.1" 502' "$T/access.log" 2>/dev/null || true)"

echo
echo "API tombée ou saturée : un 503 propre, jamais un 502 nu"
# La valeur de l'en-tête $2 dans le fichier d'en-têtes $1, sans le \r final.
entete() { { grep -i "^$2:" "$1" || true; } | head -n 1 | cut -d ' ' -f 2- | tr -d '\r'; }
champ() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["error"][sys.argv[2]])' "$1" "$2" 2>/dev/null || true; }
for hote in api.carlys.example api-staging.carlys.example; do
  admin="https://${hote/api/app}"
  curl -s -D "$T/entetes" -o "$T/corps" -H "Host: $hote" -H "Origin: $admin" \
    "http://127.0.0.1:$PORT/api/v1/petit" > /dev/null
  verifier "$hote : statut" 503 "$(head -n 1 "$T/entetes" | cut -d ' ' -f 2)"
  verifier "$hote : Retry-After" 2 "$(entete "$T/entetes" retry-after)"
  verifier "$hote : HSTS conservé" "max-age=31536000; includeSubDomains" \
    "$(entete "$T/entetes" strict-transport-security)"
  verifier "$hote : jamais indexé" "noindex, nofollow" "$(entete "$T/entetes" x-robots-tag)"
  verifier "$hote : nosniff" nosniff "$(entete "$T/entetes" x-content-type-options)"
  # L'enveloppe du contrat (packages/api-contracts) : SERVICE_BUSY, et un
  # requestId CHAÎNE — celui de Nginx, renvoyé aussi en en-tête.
  verifier "$hote : code de l'enveloppe" SERVICE_BUSY "$(champ "$T/corps" code)"
  id="$(entete "$T/entetes" x-request-id)"
  verifier "$hote : requestId = X-Request-Id, non vide" "oui $id" \
    "$([ -n "$id" ] && echo oui) $(champ "$T/corps" requestId)"
  # Le back-office (une page web) doit pouvoir LIRE ce refus et son délai.
  verifier "$hote : CORS, origine du back-office" "$admin" "$(entete "$T/entetes" access-control-allow-origin)"
  verifier "$hote : CORS, avec identifiants" true "$(entete "$T/entetes" access-control-allow-credentials)"
  verifier "$hote : CORS, Retry-After lisible" Retry-After "$(entete "$T/entetes" access-control-expose-headers)"
  curl -s -D "$T/entetes" -o /dev/null -H "Host: $hote" -H "Origin: https://ailleurs.example" \
    "http://127.0.0.1:$PORT/api/v1/petit" > /dev/null
  verifier "$hote : CORS, aucune autre origine" "" "$(entete "$T/entetes" access-control-allow-origin)"
done
# Et d'un exemplaire TOMBÉ : `vers=` porte son ip:port, `amont=502`.
sleep 0.2
verifier "journal : exemplaire tombé → vers=<ip:port>, amont=502" oui \
  "$(grep -q '"GET /api/v1/petit HTTP/1.1" 503 .* amont=502 vers=127.0.0.1:'"$APP"' id=' "$T/access.log" && echo oui || echo non)"

printf '\n%s réussi(s), %s échec(s)\n' "$reussis" "$echecs"
[ "$echecs" -eq 0 ]
