-- Banc de charge — le garde-fou, inclus (`\ir garde.sql`) en tête de
-- semer.sql, sessions.sql et nettoyer.sql, qui suppriment et recréent des
-- comptes. Il REFUSE, avant toute écriture :
--   • une base dont le nom ne commence pas par `carlys_charge` ;
--   • une base qui porte un seul compte hors du banc
--     (`banc-<n>@carlys-bench.invalid`) — une vraie base, même renommée.
-- Mesurer la recette, c'est lui monter une base dédiée
-- (docs/deployment/capacite.md), jamais pointer le banc sur la sienne.
\set ON_ERROR_STOP on
DO $garde$
BEGIN
  -- Une socket locale (inet_server_addr() NULL) ou la boucle locale : rien
  -- d'autre, même un serveur dont la base porterait le bon nom.
  IF inet_server_addr() IS NOT NULL
     AND NOT (inet_server_addr() << inet '127.0.0.0/8' OR inet_server_addr() = inet '::1') THEN
    RAISE EXCEPTION 'banc : le serveur % n''est pas sur la boucle locale — rien n''a été touché',
      host(inet_server_addr());
  END IF;
  IF current_database() NOT LIKE 'carlys\_charge%' THEN
    RAISE EXCEPTION 'banc : « % » n''est pas une base du banc (carlys_charge…) — rien n''a été touché',
      current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM "User" WHERE email NOT LIKE 'banc-%@carlys-bench.invalid') THEN
    RAISE EXCEPTION 'banc : « % » porte des comptes hors du banc — rien n''a été touché',
      current_database();
  END IF;
END
$garde$;
