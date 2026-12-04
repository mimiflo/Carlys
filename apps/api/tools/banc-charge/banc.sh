#!/usr/bin/env bash
# Banc de charge de l'API : combien d'utilisateurs simultanés un exemplaire
# tient-il, et où ça casse ? Docs : docs/deployment/capacite.md.
#
#   banc.sh [--url http://127.0.0.1:8080] [--paliers 50,100,200,400,800]
#           [--tenue 300] [--pause 1] [--k6-coeurs 3] [--sans-attente] [--sortie <dossier>]
#           [--cache-froid] [--fond] [--rafale <secondes>] [--rafale-login]
#           [--rafale-connexions <N>]
#
# --cache-froid vide Redis (REDIS_URL) avant chaque palier : un redémarrage
# de Redis ou de la pile — caches, compteurs, sessions mémorisées, tout
# repart à zéro. --fond fait tourner pendant la tenue ce que le serveur lance
# de lui-même : la sauvegarde (pg_dump complet de la base, comme backup.sh)
# et la lecture de /metrics de chaque exemplaire toutes les 10 s
# (supervision). --rafale S : tout le monde ouvre l'application en S secondes
# (notification, pic du matin), avec --rafale-login chacun se CONNECTE
# (Argon2) ; la ligne du tableau mesure alors la rafale, pas la tenue.
# --rafale-connexions N : au milieu de la tenue, N connexions Argon2 en 10 s
# par d'autres comptes ; la latence de l'accueil pendant ce temps se lit à
# part (rafale-<VU>.txt).
#
# --pause multiplie les pauses du scénario : 0.5 double le débit de chaque
# VU, pour charger plusieurs exemplaires sans dépasser les descripteurs de
# fichiers de la machine du banc (un VU tient jusqu'à trois connexions).
#
# Palier par palier (scenario.js), jusqu'au premier qui CASSE : p95 au-delà
# de 500 ms ou plus de 1 % d'erreurs. Pendant chaque palier, toutes les 5 s :
# processeur et mémoire des processus `node … dist/main` (l'API), de
# PostgreSQL, de Nginx et de k6 lui-même (il partage la machine : sa part se
# lit, elle ne se devine pas), et les connexions de la base (actives,
# ouvertes, en attente d'un verrou). La base se lit par les variables
# libpq habituelles (PGHOST, PGPORT, PGUSER, PGDATABASE).
#
# Prérequis : k6 (binaire officiel, docs/deployment/capacite.md dit comment
# l'obtenir et le vérifier) dans le PATH ou dans $K6 ; jq ; psql ; une base
# semée par semer.sql. Rien d'autre de lourd ne doit tourner : sans
# --sans-attente, le banc attend 30 s d'affilée sans tests, lint ni typage
# sur la machine ($LOURDS), et note sa charge (uptime) au départ de chaque
# palier, et combien de ces processus se sont invités PENDANT la mesure.
set -euo pipefail

ici="$(cd "$(dirname "$0")" && pwd)"
url=http://127.0.0.1:8080
paliers=50,100,200,400,800
tenue=300
pause=1
k6_coeurs=""
attendre=oui
cache_froid=non fond=non rafale="" rafale_login=0 rafale_connexions=0
# shellcheck source=apps/api/tools/banc-charge/commun.sh
. "$ici/commun.sh"
banc_dir="$(banc_dossier)"
sortie="$banc_dir/resultats-$(date -u +%Y%m%dT%H%M%SZ)"
k6="${K6:-k6}"

while [ $# -gt 0 ]; do
  case "$1" in
    --url) url="$2"; shift 2 ;;
    --paliers) paliers="$2"; shift 2 ;;
    --tenue) tenue="$2"; shift 2 ;;
    --pause) pause="$2"; shift 2 ;;
    --k6-coeurs) k6_coeurs="$2"; shift 2 ;;
    --sans-attente) attendre=non; shift ;;
    --sortie) sortie="$2"; shift 2 ;;
    --cache-froid) cache_froid=oui; shift ;;
    --fond) fond=oui; shift ;;
    --rafale) rafale="$2"; shift 2 ;;
    --rafale-login) rafale_login=1; shift ;;
    --rafale-connexions) rafale_connexions="$2"; shift 2 ;;
    *) echo "option inconnue : $1" >&2; exit 2 ;;
  esac
done
# Rien que cette machine : la pile chargée, sa base, son Redis.
adresse_locale --url "$url" || exit 2
adresse_locale REDIS_URL "${REDIS_URL:-}" || exit 2
pg_local || exit 2
# Le mot de passe des comptes du banc, tiré au semis de CETTE campagne
# (docs/deployment/capacite.md) : jamais écrit dans le dépôt.
[ -n "${MOT_DE_PASSE:-}" ] || {
  echo "MOT_DE_PASSE manquant : celui des comptes du banc, tiré au semis (semer.sql)" >&2
  exit 2
}
mkdir -p "$sortie"
command -v "$k6" > /dev/null || { echo "k6 introuvable (K6=…)" >&2; exit 1; }
# Les secrets de la pile locale (webhooks signés, /metrics), s'il y en a :
# lus clé par clé, jamais sourcés.
if [ -f "$banc_dir/secrets.env" ]; then
  for cle in STRIPE_WEBHOOK_SECRET REVENUECAT_WEBHOOK_SECRET METRICS_TOKEN; do
    export "$cle=$(lire_secret "$banc_dir/secrets.env" "$cle")"
  done
fi
# Les jetons de rafraîchissement des sessions semées : tirés pour CETTE
# campagne, passés par l'ENVIRONNEMENT à sessions.sql (\getenv) et à k6 —
# jamais sur une ligne de commande, que `ps` montre à tous.
JETON_RT="$(openssl rand -hex 16)"
export JETON_RT MOT_DE_PASSE

# Ce qui fausserait la mesure : les suites de tests, et le lint, le typage
# et l'analyse, aussi gourmands qu'elles.
LOURDS='flutter_tester|jest|vitest|eslint|typescript/bin/tsc|nest build|flutter analyze'

machine_calme() {
  local calme=0
  while [ "$calme" -lt 30 ]; do
    if pgrep -f "$LOURDS" > /dev/null; then
      calme=0
      echo "  … tests lourds en cours sur la machine, j'attends"
      sleep 10
    else
      calme=$((calme + 5))
      sleep 5
    fi
  done
}

# Tics processeur (utime + stime) cumulés et mémoire résidente (Kio) des
# processus donnés.
tics() {
  local total=0 rss=0 pid stat
  for pid in "$@"; do
    stat="$(cat "/proc/$pid/stat" 2> /dev/null)" || continue
    stat="${stat##*) }"
    # shellcheck disable=SC2086 # découpage voulu en champs
    set -- $stat
    # utime + stime, plus cutime + cstime : le temps des enfants FINIS
    # (processus de PostgreSQL qui se ferment), sans quoi la somme reculerait.
    total=$((total + ${12} + ${13} + ${14} + ${15}))
    rss=$((rss + ${22} * 4))
  done
  echo "$total $rss"
}

# Les exemplaires de l'API : ceux que local.sh a lancés s'il y en a, sinon
# tout `node … dist/main` de la machine.
api_pids() {
  cat "$banc_dir"/api-*.pid 2> /dev/null || pgrep -f 'node .*dist/main' || true
}

echantillonner() {
  local fin="$1" fichier="$2"
  while [ ! -f "$fin" ]; do
    # shellcheck disable=SC2046 # listes de pid, découpées exprès
    printf '%s %s %s %s %s %s %s\n' "$(date +%s.%N)" \
      "$(tics $(api_pids))" "$(tics $(pgrep -x postgres))" \
      "$(tics $(pgrep -x nginx))" "$(tics $(pgrep -x k6))" \
      "$(psql -XAt -F ' ' -c "SELECT count(*) FILTER (WHERE state = 'active'),
                                 count(*), count(*) FILTER (WHERE wait_event_type = 'Lock')
                          FROM pg_stat_activity
                          WHERE datname = current_database() AND pid <> pg_backend_pid()" 2> /dev/null ||
        echo '- - -')" "$(pgrep -fc "$LOURDS" || true)" >> "$fichier"
    sleep 5
  done
}

# Ce que le serveur lance de lui-même pendant qu'on le sert : la sauvegarde
# au tiers de la tenue, la supervision toutes les 10 s.
taches_de_fond() {
  local fin="$1" pid port
  sleep "$((tenue / 3))"
  pg_dump -Fc > /dev/null 2>&1 &
  while [ ! -f "$fin" ]; do
    for pid in "$banc_dir"/api-*.pid; do
      [ -f "$pid" ] || continue
      port="${pid##*api-}"
      port="${port%.pid}"
      curl -fsS -o /dev/null -H "Authorization: Bearer ${METRICS_TOKEN:-}" "http://127.0.0.1:$port/metrics" || true
    done
    sleep 10
  done
  wait
}

# Moyennes d'un palier : % d'un cœur par groupe, mémoire max, connexions.
resumer_machine() {
  awk -v hz="$(getconf CLK_TCK)" '
    NR == 1 { t0 = $1; a0 = $2; p0 = $4; n0 = $6; k0 = $8 }
    { t = $1; a = $2; p = $4; n = $6; k = $8; if ($3 > rss) rss = $3
      if ($13 > intrus) intrus = $13
      if ($10 != "-") { act += $10; if ($10 > actmax) actmax = $10; ouv += $11; lock += $12; m++ } }
    END {
      d = (t - t0) * hz; if (d <= 0) d = 1
      printf "%.0f %.0f %.0f %.0f %.0f %.1f %d %.1f %.1f %d\n",
        100 * (a - a0) / d, rss / 1024, 100 * (p - p0) / d, 100 * (n - n0) / d,
        100 * (k - k0) / d, m ? act / m : 0, actmax, m ? ouv / m : 0, m ? lock / m : 0, intrus
    }' "$1"
}

printf '| VU | req/s | p50 ms | p95 ms | p99 ms | erreurs | ms CPU/req | API %%cœur | API Mo | PG %%cœur | Nginx %%cœur | k6 %%cœur | PG actives moy/max | PG ouvertes | attente verrou | charge 1 min au départ | tests lourds pendant |\n' |
  tee "$sortie/paliers.md"
printf '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n' | tee -a "$sortie/paliers.md"

IFS=, read -r -a liste <<< "$paliers"
for vus in "${liste[@]}"; do
  [ "$attendre" = oui ] && machine_calme
  psql -XqAt -f "$ici/sessions.sql" > /dev/null
  [ "$cache_froid" = oui ] && redis-cli -u "${REDIS_URL:?REDIS_URL pour --cache-froid}" flushdb > /dev/null
  charge="$(uptime | sed 's/.*load average: //; s/,.*//')"
  fin="$sortie/.fin-$vus"
  rm -f "$fin"
  echantillonner "$fin" "$sortie/machine-$vus.txt" &
  [ "$fond" = oui ] && { taches_de_fond "$fin" & }
  lanceur=()
  [ -n "$k6_coeurs" ] && lanceur=(taskset -c "$k6_coeurs")
  phase=palier
  [ -n "$rafale" ] && phase=montee
  ADMIN_JETONS="$banc_dir/admin-jetons.json" MODE="${rafale:+rafale}" RAFALE_S="$rafale" RAFALE_LOGIN="$rafale_login" RAFALE_CONNEXIONS="$rafale_connexions" \
    "${lanceur[@]}" "$k6" run -q --no-color -e URL="$url" -e VUS="$vus" -e TENUE_S="$tenue" -e PAUSE="$pause" \
    --summary-export "$sortie/k6-$vus.json" "$ici/scenario.js" > "$sortie/k6-$vus.log" 2>&1 || true
  touch "$fin"
  wait

  read -r api_cpu api_mo pg_cpu nginx_cpu k6_cpu actives actives_max ouvertes verrou intrus \
    <<< "$(resumer_machine "$sortie/machine-$vus.txt")"
  m='.metrics'
  duree="http_req_duration{phase:$phase,flux:non}"
  read -r rps p50 p95 p99 erreurs <<< "$(jq -r "[
      ((${m}[\"http_reqs{phase:palier}\"].count // 0) / $tenue),
      ${m}[\"$duree\"].med,
      ${m}[\"$duree\"][\"p(95)\"],
      ${m}[\"$duree\"][\"p(99)\"],
      (${m}[\"http_req_failed{phase:$phase}\"].value * 100)
    ] | map(. * 10 | round / 10) | @tsv" "$sortie/k6-$vus.json")"
  # Le coût d'une requête pour le processeur de l'API : la mesure la moins
  # bruitée, celle qui juge une optimisation à charge égale.
  ms_req="$(awk -v c="$api_cpu" -v r="$rps" 'BEGIN { printf "%.2f", (r > 0 ? c * 10 / r : 0) }')"
  printf '| %s | %s | %s | %s | %s | %s %% | %s | %s | %s | %s | %s | %s | %s / %s | %s | %s | %s | %s |\n' \
    "$vus" "$rps" "$p50" "$p95" "$p99" "$erreurs" "$ms_req" "$api_cpu" "$api_mo" "$pg_cpu" "$nginx_cpu" \
    "$k6_cpu" "$actives" "$actives_max" "$ouvertes" "$verrou" "$charge" "$intrus" | tee -a "$sortie/paliers.md"

  # Le détail par route (p95, ms), pour trouver QUI ralentit : pendant le
  # palier, et pendant la montée — la rafale de connexions.
  jq -r '.metrics | to_entries[]
    | select(.key | test("^http_req_duration\\{phase:(palier|montee),name:"))
    | "  \(.key | sub(".*phase:"; "") | sub(",name:"; " ") | sub("}"; "")) : p95 \(.value["p(95)"] | round) ms, max \(.value.max | round) ms"' \
    "$sortie/k6-$vus.json" > "$sortie/routes-$vus.txt"
  cat "$sortie/routes-$vus.txt"
  if [ "$rafale_connexions" -gt 0 ]; then
    jq -r '.metrics | to_entries[] | select(.key | test("rafale:oui"))
      | "  \(.key) : \(if .value["p(95)"] then "p95 \(.value["p(95)"] | round) ms" elif .value.count then "\(.value.count)" else "\(.value.value * 100 | round) %" end)"' \
      "$sortie/k6-$vus.json" | tee "$sortie/rafale-$vus.txt"
  fi

  if awk -v p="$p95" -v e="$erreurs" 'BEGIN { exit !(p > 500 || e > 1) }'; then
    echo "Rupture à $vus VU (p95 $p95 ms, erreurs $erreurs %) : paliers suivants inutiles." | tee -a "$sortie/paliers.md"
    break
  fi
done
echo "Résultats : $sortie"
