-- Banc de charge — une session ouverte par compte du banc, REMISE À NEUF
-- avant chaque palier (banc.sh) : le palier précédent a fait tourner les
-- jetons, et rejouer un jeton tourné déclenche, à raison, la détection de
-- réutilisation (toute la famille révoquée).
--
-- Une personne qui ouvre l'application ne se reconnecte pas : elle
-- RAFRAÎCHIT son jeton. Chaque compte a donc une session et un jeton de
-- rafraîchissement connu du banc, `banc-rt-<n>` (empreinte SHA-256, comme
-- `TokenService.hashToken`). La connexion Argon2 reste au scénario, pour
-- ceux qui changent d'appareil, et à la rafale qui la mesure.
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE banc_comptes ON COMMIT DROP AS
SELECT substring(email FROM '^banc-(\d+)@')::int AS n, id
FROM "User" WHERE email LIKE 'banc-%@carlys-bench.invalid' AND email NOT LIKE 'banc-admin-%';

DELETE FROM "UserSession" WHERE "userId" IN (SELECT id FROM banc_comptes);

INSERT INTO "UserSession" (id, "userId", "deviceName", "devicePlatform", "expiresAt")
SELECT md5('banc-session-' || n)::uuid, id, 'banc', 'android', now() + interval '30 days'
FROM banc_comptes;

INSERT INTO "RefreshToken" (id, "sessionId", "tokenHash", "expiresAt")
SELECT md5('banc-rt-' || n)::uuid, md5('banc-session-' || n)::uuid,
       encode(sha256(convert_to('banc-rt-' || n, 'UTF8')), 'hex'), now() + interval '30 days'
FROM banc_comptes;
COMMIT;
