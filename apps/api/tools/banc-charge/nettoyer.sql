-- Banc de charge — retire d'une base du banc tout ce que le banc y a mis :
-- ses comptes (et tout leur historique, par cascade), ses comptes
-- d'administration, ses aliments de synthèse.
--
--   psql -f nettoyer.sql carlys_charge
\ir garde.sql
BEGIN;
DELETE FROM "User" WHERE email LIKE 'banc-%@carlys-bench.invalid';
DELETE FROM "AdminUser" WHERE email LIKE 'banc-admin-%@carlys-bench.invalid';
DELETE FROM "Food" f
WHERE f."sourceVersion" = 'banc-charge'
  AND NOT EXISTS (SELECT 1 FROM "MealComponent" mc WHERE mc."foodCode" = f.code);
COMMIT;
