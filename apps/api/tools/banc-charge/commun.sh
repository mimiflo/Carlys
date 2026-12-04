# shellcheck shell=bash
# Banc de charge — les garde-fous communs à local.sh et banc.sh. Se source ;
# aucun effet au chargement.
#
# Le banc ne touche QU'À ce qui est à lui : une pile sur cette machine, une
# base jetable (gardes en tête des .sql et de preparer.mjs), un dossier de
# travail privé.

# `banc_dossier` : le dossier de travail — $BANC_DIR, ou
# ${TMPDIR:-/tmp}/carlys-banc-charge-<uid>, créé en 700. Refusé s'il n'est
# pas à l'utilisateur ou s'il est ouvert aux autres : il porte les secrets de
# la pile (secrets.env) et les jetons des comptes d'administration.
banc_dossier() {
  local d="${BANC_DIR:-${TMPDIR:-/tmp}/carlys-banc-charge-$(id -u)}"
  # Le parent (/tmp) existe : seul le dossier lui-même se crée, en 700.
  [ -d "$d" ] || mkdir -m 700 "$d"
  if [ ! -O "$d" ]; then
    echo "banc : $d n'appartient pas à $(id -un)" >&2
    return 1
  fi
  if [ "$(stat -c %a "$d")" != 700 ]; then
    echo "banc : $d doit être privé (chmod 700 $d)" >&2
    return 1
  fi
  printf '%s' "$d"
}

# `adresse_locale <nom> <adresse>` : refuse une adresse (URL ou hôte nu) qui
# ne vise pas cette machine. Le banc charge ce qu'on lui donne jusqu'à la
# rupture et sème des comptes : pointé ailleurs, il saturerait un serveur ou
# écrirait dans une vraie base. Mesurer la recette, c'est lui monter une base
# dédiée (docs/deployment/capacite.md), jamais pointer le banc dessus.
adresse_locale() {
  local hote="$2"
  # Un paramètre de requête peut DÉTOURNER l'hôte d'une URL libpq
  # (`…/base?host=ailleurs`, `hostaddr=`) : refusé, sans chercher à
  # l'interpréter.
  if [[ "$hote" =~ [?\&](host|hostaddr)= ]]; then
    echo "banc : $1 ne doit pas choisir son hôte par host= ou hostaddr= : « $2 »" >&2
    return 1
  fi
  if [[ "$hote" == *://* ]]; then
    hote="${hote#*://}"
    hote="${hote%%[/?#]*}"
    hote="${hote##*@}"
    hote="${hote%:*}"
  fi
  case "$hote" in
    "" | 127.0.0.1 | localhost | /*) return 0 ;;
  esac
  echo "banc : $1 doit viser cette machine (127.0.0.1, localhost ou une socket locale), pas « $hote »" >&2
  return 1
}

# `pg_local` : les variables libpq qui détourneraient psql ailleurs que
# PGHOST — une adresse brute (PGHOSTADDR) ou un service nommé (PGSERVICE,
# défini dans pg_service.conf) — sont refusées, PGHOST passe par
# [adresse_locale].
pg_local() {
  if [ -n "${PGHOSTADDR:-}" ] || [ -n "${PGSERVICE:-}" ]; then
    echo "banc : PGHOSTADDR et PGSERVICE doivent être vides (le banc ne vise que PGHOST, local)" >&2
    return 1
  fi
  adresse_locale PGHOST "${PGHOST:-}"
}

# `lire_secret <fichier> <clé>` : la valeur de la clé, lue TELLE QUELLE.
# Jamais sourcé : un fichier sourcé exécute ce qu'il contient.
lire_secret() {
  sed -n "s/^$2=//p" "$1" | head -n 1
}
