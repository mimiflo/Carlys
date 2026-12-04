-- Banc de charge — jeu de données à l'échelle visée, sur une base JETABLE.
--
--   psql -v comptes=10000 -v hash='$argon2id$…' -f semer.sql carlys_charge
--
-- `hash` : l'empreinte Argon2 d'un mot de passe tiré pour CETTE campagne
-- (docs/deployment/capacite.md), que banc.sh reçoit en MOT_DE_PASSE —
-- jamais un mot de passe écrit dans le dépôt.
--
-- Jamais sur une base qui sert — garde.sql le refuse : le fichier SUPPRIME
-- puis recrée les comptes
-- du banc (adresse en @carlys-bench.invalid, tout leur historique avec eux),
-- et remplit la table d'aliments si elle n'a aucune vraie ligne CIQUAL. Il
-- suppose le catalogue d'exercices déjà semé
-- (`node dist/cli/catalog-seed --sans-photos`).
--
-- Ce qu'il pose, par compte (même ordre de grandeur que l'audit du 25/09 :
-- 10 000 comptes, ~200 000 séances) :
--   • un profil métabolique complet (le rapport de l'accueil se calcule) ;
--   • 20 séances CLÔTURÉES sur 120 jours, 12 séries chacune (3 exercices) ;
--   • les records qu'elles établissent ;
--   • 60 repas sur 30 jours, chacun composé d'un aliment ;
--   • 10 pesées, 3 tours de taille et 3 masses grasses ;
--   • cinq amis (le fil de la communauté a de quoi se lire), une ligue pour
--     un compte sur deux, les droits premium pour un sur quatre.
-- Les sessions ouvertes, elles, se remettent à neuf avant chaque palier :
-- `sessions.sql`.
-- Identifiants DÉTERMINISTES (md5 du rang) : le scénario k6 retrouve le
-- compte n sans rien lire en base, et un second passage ne duplique rien.
--
-- La table d'aliments : ~3 200 lignes plausibles (la taille de CIQUAL 2020),
-- noms accentués « Base, variante » et clé de recherche normalisée comme
-- `normalizeFoodText`. À remplacer par la vraie table quand elle est là :
-- `node dist/cli/ciqual-import <dossier>`.

\ir garde.sql
BEGIN;

-- ── Aliments (seulement si la vraie table CIQUAL n'est pas chargée) ───────
INSERT INTO "Food" (code, name, "shortName", "groupName", "kcalPer100g", "proteinPer100g",
                    "carbsPer100g", "fatPer100g", "searchKey", "sourceVersion", "updatedAt")
SELECT 900000 + row_number() OVER (),
       b || ', ' || v,
       b,
       'Banc de charge',
       round((40 + random() * 500)::numeric, 2),
       round((random() * 30)::numeric, 2),
       round((random() * 70)::numeric, 2),
       round((random() * 35)::numeric, 2),
       trim(regexp_replace(
         translate(replace(replace(lower(b || ', ' || v), 'œ', 'oe'), 'æ', 'ae'),
                   'àâäáãéèêëíìîïóòôöõúùûüçñÿ', 'aaaaaeeeeiiiiooooouuuucny'),
         '[^a-z0-9]+', ' ', 'g')),
       'banc-charge',
       now()
FROM unnest(ARRAY[
  'Poulet', 'Dinde', 'Bœuf', 'Veau', 'Porc', 'Agneau', 'Canard', 'Lapin', 'Saumon', 'Thon',
  'Cabillaud', 'Sardine', 'Maquereau', 'Crevette', 'Moule', 'Œuf', 'Riz', 'Pâtes', 'Semoule',
  'Quinoa', 'Boulgour', 'Lentilles', 'Pois chiche', 'Haricot rouge', 'Haricot vert', 'Pomme de terre',
  'Patate douce', 'Carotte', 'Courgette', 'Aubergine', 'Tomate', 'Poivron', 'Brocoli', 'Chou-fleur',
  'Épinard', 'Salade', 'Concombre', 'Champignon', 'Oignon', 'Poireau', 'Pomme', 'Poire', 'Banane',
  'Orange', 'Fraise', 'Framboise', 'Myrtille', 'Raisin', 'Abricot', 'Pêche', 'Ananas', 'Mangue',
  'Kiwi', 'Yaourt', 'Fromage blanc', 'Lait', 'Emmental', 'Comté', 'Camembert', 'Mozzarella',
  'Beurre', 'Crème', 'Pain', 'Baguette', 'Biscotte', 'Céréales', 'Flocons d''avoine', 'Muesli',
  'Chocolat', 'Confiture', 'Miel', 'Amande', 'Noix', 'Noisette', 'Cacahuète', 'Huile d''olive',
  'Avocat', 'Tofu', 'Jambon', 'Saucisse'
]) AS b
CROSS JOIN unnest(ARRAY[
  'cru', 'cuit', 'cuit à l''eau', 'cuit à la vapeur', 'grillé', 'rôti', 'frit', 'poêlé', 'au four',
  'bouilli', 'braisé', 'surgelé', 'en conserve', 'appertisé, égoutté', 'séché', 'déshydraté',
  'entier', 'demi-écrémé', 'écrémé', 'allégé', 'nature', 'sucré', 'salé', 'aromatisé', 'bio',
  'sans peau', 'avec peau', 'filet', 'morceaux', 'haché', 'en purée', 'en compote', 'en jus',
  'préemballé', 'fait maison', 'aliment moyen', 'sans sel ajouté', 'au naturel', 'mariné', 'fumé'
]) AS v
WHERE NOT EXISTS (SELECT 1 FROM "Food" WHERE "sourceVersion" <> 'banc-charge')
ON CONFLICT (code) DO NOTHING;

-- ── Comptes du banc ─────────────────────────────────────────────────────
DELETE FROM "User" WHERE email LIKE 'banc-%@carlys-bench.invalid';

CREATE TEMP TABLE banc_comptes ON COMMIT DROP AS
-- md5 de `banc-user-<n>`, aux chiffres de version (4) et de variante (8)
-- d'un UUID v4 : la validation des DTO (`@IsUUID`) refuse les autres.
SELECT n, (substr(h, 1, 12) || '4' || substr(h, 14, 3) || '8' || substr(h, 18, 15))::uuid AS id
FROM generate_series(1, :comptes) AS n, md5('banc-user-' || n) AS h;

INSERT INTO "User" (id, email, "friendCode", "emailVerifiedAt", "updatedAt")
SELECT id, 'banc-' || n || '@carlys-bench.invalid',
       -- 8 signes de l'alphabet officiel, uniques par rang (base 26).
       (SELECT string_agg(substr('23456789ACDEFHJKMNPRTUVWXY',
                                 ((n + 300000000) / (26 ^ p)::bigint % 26)::int + 1, 1), '' ORDER BY p)
        FROM generate_series(0, 7) AS p),
       now(), now()
FROM banc_comptes;

INSERT INTO "UserProfile" ("userId", "displayName", sex, "birthDate", "heightCm",
                           "activityLevel", "nutritionGoal", "updatedAt")
SELECT id, 'Banc ' || n,
       (CASE WHEN n % 2 = 0 THEN 'MALE' ELSE 'FEMALE' END)::"BiologicalSex",
       date '1975-01-01' + (n % 9000),
       160 + n % 35,
       (ARRAY['LIGHT', 'MODERATE', 'ACTIVE'])[1 + n % 3]::"ActivityLevel",
       (ARRAY['LOSE_WEIGHT', 'MAINTAIN', 'GAIN_MUSCLE'])[1 + n % 3]::"NutritionGoal",
       now()
FROM banc_comptes;

INSERT INTO "UserCredential" ("userId", "passwordHash", "updatedAt")
SELECT id, :'hash', now() FROM banc_comptes;

-- ── Historique d'entraînement ───────────────────────────────────────────
CREATE TEMP TABLE banc_exercices ON COMMIT DROP AS
SELECT row_number() OVER (ORDER BY slug) AS r, id, name
FROM "Exercise" WHERE "isPublished" AND "deletedAt" IS NULL AND type = 'STRENGTH';

CREATE TEMP TABLE banc_seances ON COMMIT DROP AS
SELECT c.n, c.id AS "userId", s,
       md5('banc-seance-' || c.n || '-' || s)::uuid AS id,
       date_trunc('minute', now() - (s * 6 || ' days')::interval - ((c.n % 12) || ' hours')::interval) AS debut
FROM banc_comptes c, generate_series(1, 20) AS s;

INSERT INTO "WorkoutSession" (id, "userId", name, status, "startedAt", "endedAt",
                              "durationSeconds", "updatedAt")
SELECT id, "userId", 'Séance ' || s, 'COMPLETED', debut, debut + interval '55 minutes', 3300, now()
FROM banc_seances;

INSERT INTO "WorkoutSet" (id, "sessionId", "exerciseId", "exerciseName", position, reps,
                          "weightKg", "completedAt", "updatedAt")
SELECT md5('banc-serie-' || bs.id || '-' || p)::uuid, bs.id, e.id, e.name, p,
       6 + (bs.n + p) % 7,
       20 + ((bs.n * 7 + p * 3 + bs.s) % 80),
       bs.debut + (p * 4 || ' minutes')::interval, now()
FROM banc_seances bs
CROSS JOIN generate_series(0, 11) AS p
JOIN banc_exercices e
  ON e.r = 1 + ((bs.n * 3 + p / 4) % (SELECT count(*) FROM banc_exercices));

-- Les records que cet historique établit (poids max par exercice).
INSERT INTO "PersonalRecord" (id, "userId", "exerciseId", "exerciseName", "recordType", value,
                              reps, "weightKg", "achievedAt", "sessionId", "updatedAt")
SELECT DISTINCT ON (ws."userId", st."exerciseName")
       gen_random_uuid(), ws."userId", st."exerciseId", st."exerciseName", 'MAX_WEIGHT', st."weightKg",
       st.reps, st."weightKg", st."completedAt", ws.id, now()
FROM "WorkoutSet" st JOIN "WorkoutSession" ws ON ws.id = st."sessionId"
WHERE ws."userId" IN (SELECT id FROM banc_comptes)
ORDER BY ws."userId", st."exerciseName", st."weightKg" DESC, st."completedAt";

-- ── Repas et pesées ─────────────────────────────────────────────────────
CREATE TEMP TABLE banc_aliments ON COMMIT DROP AS
SELECT row_number() OVER (ORDER BY code) AS r, *
FROM "Food" WHERE "retiredAt" IS NULL;

CREATE TEMP TABLE banc_repas ON COMMIT DROP AS
SELECT c.n, c.id AS "userId", m,
       md5('banc-repas-' || c.n || '-' || m)::uuid AS id,
       1 + ((c.n * 31 + m * 17) % (SELECT count(*) FROM banc_aliments)) AS aliment,
       date_trunc('minute', now() - ((m / 2) || ' days')::interval
                 - ((CASE WHEN m % 2 = 0 THEN 2 ELSE 8 END) || ' hours')::interval) AS mange
FROM banc_comptes c, generate_series(1, 60) AS m;

INSERT INTO "MealEntry" (id, "userId", name, moment, kcal, "proteinG", "carbsG", "fatG",
                         "eatenAt", "updatedAt")
SELECT r.id, r."userId", a.name,
       (CASE WHEN r.m % 2 = 0 THEN 'LUNCH' ELSE 'DINNER' END)::"MealMoment",
       round(a."kcalPer100g" * 2)::int, round(a."proteinPer100g" * 2)::int,
       round(a."carbsPer100g" * 2)::int, round(a."fatPer100g" * 2)::int, r.mange, now()
FROM banc_repas r JOIN banc_aliments a ON a.r = r.aliment;

INSERT INTO "MealComponent" (id, "mealId", "foodCode", position, "quantityG", "foodName",
                             "foodShortName", "foodGroup", "foodSourceVersion", "kcalPer100g",
                             "proteinPer100g", "carbsPer100g", "fatPer100g")
SELECT md5('banc-composant-' || r.id)::uuid, r.id, a.code, 0, 200, a.name, a."shortName",
       a."groupName", a."sourceVersion", a."kcalPer100g", a."proteinPer100g", a."carbsPer100g",
       a."fatPer100g"
FROM banc_repas r JOIN banc_aliments a ON a.r = r.aliment;

INSERT INTO "BodyMetric" (id, "userId", "metricType", value, "measuredAt", "updatedAt")
SELECT md5('banc-pesee-' || c.n || '-' || k)::uuid, c.id, 'WEIGHT_KG',
       55 + c.n % 40 + k * 0.1, now() - (k * 7 || ' days')::interval, now()
FROM banc_comptes c, generate_series(1, 10) AS k;

-- Mensurations : tour de taille et masse grasse, une par mois.
INSERT INTO "BodyMetric" (id, "userId", "metricType", value, "measuredAt", "updatedAt")
SELECT md5('banc-mensuration-' || c.n || '-' || t || '-' || k)::uuid, c.id, t::"BodyMetricType",
       CASE WHEN t = 'WAIST_CM' THEN 70 + c.n % 30 ELSE 15 + c.n % 15 END,
       now() - (k * 30 || ' days')::interval, now()
FROM banc_comptes c, unnest(ARRAY['WAIST_CM', 'BODY_FAT_PERCENT']) AS t, generate_series(1, 3) AS k;

-- ── Abonnés : un compte sur quatre a les droits premium (coach compris) ─
INSERT INTO "UserEntitlement" (id, "userId", "entitlementKey", "isActive", "updatedAt")
SELECT gen_random_uuid(), c.id, k, true, now()
FROM banc_comptes c
CROSS JOIN unnest(ARRAY['unlimited_programs', 'advanced_statistics', 'premium_exercises',
                        'cloud_backup', 'priority_support', 'ai_coaching']) AS k
WHERE c.n % 4 = 0;

-- ── Amis : chacun en a cinq (le fil de la communauté a de quoi se lire) ─
INSERT INTO "Friendship" (id, "requesterId", "addresseeId", status, "respondedAt",
                          "userLowId", "userHighId")
SELECT gen_random_uuid(), a.id, b.id, 'ACCEPTED', now(),
       least(a.id, b.id), greatest(a.id, b.id)
FROM banc_comptes a
JOIN generate_series(1, 5) AS d ON true
JOIN banc_comptes b ON b.n = a.n + d
ON CONFLICT DO NOTHING;

INSERT INTO "CommunityPreference" ("userId", "sharesProgress", "joinsLeague", "updatedAt")
SELECT id, true, n % 2 = 0, now() FROM banc_comptes;

COMMIT;
ANALYZE;
