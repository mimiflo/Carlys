#!/usr/bin/env bash
# Les garde-fous du banc de charge : il ne touche QU'À ce qui est à lui.
#
#   bash apps/api/tools/banc-charge/tests/gardes_test.sh
#
# Sans base : adresses hors de la machine refusées (local.sh, banc.sh),
# dossier de travail privé, secrets LUS et jamais exécutés. Avec une base
# PostgreSQL joignable par les variables libpq (PGHOST…), en plus :
# semer.sql, sessions.sql, nettoyer.sql et preparer.mjs refusent une base qui
# n'est pas du banc, ou qui porte un compte qui n'en est pas. Sans base, ce
# second volet est SAUTÉ et le dit.
set -euo pipefail

ICI="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
echecs=0; reussis=0
verifier() {
  if [ "$2" = "$3" ]; then reussis=$((reussis + 1)); printf '  ok    %s\n' "$1"
  else echecs=$((echecs + 1)); printf '  ÉCHEC %s : attendu « %s », obtenu « %s »\n' "$1" "$2" "$3"; fi
  return 0
}
# `refuse <commande…>` : « refus » si elle échoue par un GARDE-FOU (son
# message commence par « banc : », « MOT_DE_PASSE » ou le nom du fichier
# SQL), « autre » si elle échoue pour une autre raison, « accepte » sinon.
refuse() {
  if "$@" > "$T/sortie" 2>&1; then echo accepte
  elif grep -qE "banc : |MOT_DE_PASSE manquant|n'est pas une base du banc|hors du banc" "$T/sortie"; then echo refus
  else echo autre; sed 's/^/        | /' "$T/sortie" >&2; fi
}
# Rien de réel ne peut partir si un garde-fou manquait : ni k6 ni MinIO.
export K6=/bin/false MINIO=/bin/false

echo "adresses : la machine du banc, rien d'autre"
export BANC_DIR="$T/banc"
verifier "local.sh : base distante refusée" refus \
  "$(refuse bash "$ICI/local.sh" demarrer 1 postgresql://u@db.example:5432/carlys_charge redis://localhost:6379/7)"
verifier "local.sh : Redis distant refusé" refus \
  "$(refuse bash "$ICI/local.sh" demarrer 1 postgresql://u@localhost:5432/carlys_charge redis://cache.example:6379/7)"
verifier "local.sh : … et rien n'a été lancé" 0 "$(find "$T/banc" -name '*.pid' 2> /dev/null | wc -l)"
verifier "banc.sh : --url distante refusée" refus \
  "$(MOT_DE_PASSE=x refuse bash "$ICI/banc.sh" --url https://api.carlys.example --sans-attente)"
verifier "banc.sh : REDIS_URL distante refusée" refus \
  "$(MOT_DE_PASSE=x REDIS_URL=redis://cache.example:6379 refuse bash "$ICI/banc.sh" --sans-attente)"
verifier "banc.sh : PGHOST distant refusé" refus \
  "$(MOT_DE_PASSE=x PGHOST=db.example refuse bash "$ICI/banc.sh" --sans-attente)"
verifier "local.sh : hôte détourné par ?host= refusé" refus \
  "$(refuse bash "$ICI/local.sh" demarrer 1 'postgresql://u@localhost:5432/carlys_charge?host=db.example' redis://localhost:6379/7)"
verifier "local.sh : hôte détourné par ?hostaddr= refusé" refus \
  "$(refuse bash "$ICI/local.sh" demarrer 1 'postgresql://u@localhost/carlys_charge?sslmode=disable&hostaddr=10.0.0.5' redis://localhost:6379/7)"
verifier "banc.sh : PGHOSTADDR non vide refusé" refus \
  "$(MOT_DE_PASSE=x PGHOSTADDR=10.0.0.5 refuse bash "$ICI/banc.sh" --sans-attente)"
verifier "banc.sh : PGSERVICE non vide refusé" refus \
  "$(MOT_DE_PASSE=x PGSERVICE=prod refuse bash "$ICI/banc.sh" --sans-attente)"
verifier "banc.sh : sans mot de passe tiré pour la campagne, refus" refus \
  "$(env -u MOT_DE_PASSE bash -c "$(declare -f refuse); T=$T; refuse bash '$ICI/banc.sh' --sans-attente")"

echo "dossier de travail : privé"
# shellcheck source=apps/api/tools/banc-charge/commun.sh
. "$ICI/commun.sh"
mkdir -m 755 "$T/ouvert"
verifier "un dossier lisible par les autres est refusé" refus \
  "$(BANC_DIR="$T/ouvert" refuse banc_dossier)"
verifier "le dossier par défaut se crée en 700" 700 \
  "$(BANC_DIR="$T/neuf" banc_dossier > /dev/null && stat -c %a "$T/neuf")"

echo "secrets : lus clé par clé, jamais exécutés"
printf 'METRICS_TOKEN=$(touch %s/pwned)\nAUTRE=x\n' "$T" > "$T/secrets.env"
verifier "la valeur est lue telle quelle" "\$(touch $T/pwned)" "$(lire_secret "$T/secrets.env" METRICS_TOKEN)"
verifier "… et rien ne s'est exécuté" non "$([ -e "$T/pwned" ] && echo oui || echo non)"

echo "bases : seulement celles du banc"
if ! psql -XqAtc 'SELECT 1' > /dev/null 2>&1; then
  echo "  SAUTÉ aucune base PostgreSQL joignable (PGHOST…)"
else
  # Deux bases jetables : l'une n'a pas le nom du banc, l'autre l'a mais
  # porte un compte qui n'en est pas.
  autre="garde_banc_$$"; charge="carlys_charge_garde_$$"
  trap 'dropdb --if-exists "$autre"; dropdb --if-exists "$charge"; rm -rf "$T"' EXIT
  for base in "$autre" "$charge"; do
    createdb "$base"
    psql -Xq -d "$base" -c 'CREATE TABLE "User" (id uuid, email text)' > /dev/null
  done
  psql -Xq -d "$charge" -c "INSERT INTO \"User\" VALUES (gen_random_uuid(), 'quelqu.un@exemple.fr')" > /dev/null
  for fichier in semer.sql sessions.sql nettoyer.sql; do
    verifier "$fichier : une base qui n'est pas du banc est refusée" refus \
      "$(JETON_RT=j refuse psql -X -v ON_ERROR_STOP=1 -v comptes=1 -v hash=h -d "$autre" -f "$ICI/$fichier")"
    verifier "$fichier : une base du banc avec un vrai compte est refusée" refus \
      "$(JETON_RT=j refuse psql -X -v ON_ERROR_STOP=1 -v comptes=1 -v hash=h -d "$charge" -f "$ICI/$fichier")"
    verifier "$fichier : … et le compte est intact" 1 \
      "$(psql -XAtd "$charge" -c "SELECT count(*) FROM \"User\" WHERE email = 'quelqu.un@exemple.fr'")"
  done
  # Sur une base du banc, sans JETON_RT dans l'environnement : refus — il
  # ne passe plus par la ligne de commande (-v), lisible de tous dans ps.
  psql -Xq -d "$charge" -c "DELETE FROM \"User\"" > /dev/null
  verifier "sessions.sql : sans JETON_RT dans l'environnement, refus" refus \
    "$(env -u JETON_RT bash -c "$(declare -f refuse); T=$T; refuse psql -X -v ON_ERROR_STOP=1 -d '$charge' -f '$ICI/sessions.sql'")"
  if [ -f "$ICI/../../dist/cli/admin-bootstrap.js" ]; then
    verifier "preparer.mjs : une base qui n'est pas du banc est refusée" refus \
      "$(DATABASE_URL="postgresql:///$autre?host=${PGHOST:-/var/run/postgresql}&port=${PGPORT:-5432}&user=${PGUSER:-postgres}" \
        refuse node "$ICI/preparer.mjs" "$T/jetons.json")"
    verifier "preparer.mjs : … et aucun jeton écrit" non "$([ -e "$T/jetons.json" ] && echo oui || echo non)"
  else
    echo "  SAUTÉ preparer.mjs : API non buildée"
  fi
fi

printf '\n%s réussi(s), %s échec(s)\n' "$reussis" "$echecs"
[ "$echecs" -eq 0 ]
