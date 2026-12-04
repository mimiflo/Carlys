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
