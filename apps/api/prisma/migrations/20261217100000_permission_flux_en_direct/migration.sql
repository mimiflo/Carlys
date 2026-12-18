-- Permission « traffic:read » : voir le flux en direct (ADR 0018), accordée au
-- super-administrateur.
--
-- Pourquoi une migration de DONNÉES. La liste des permissions vit dans le code
-- (`ADMIN_PERMISSIONS`) et `syncAdminRbac` la projette en base, mais cette
-- synchronisation ne tourne que depuis le seed et `carlysctl admin` : le
-- déploiement, lui, ne joue que `prisma migrate deploy`. Sans ces deux
-- insertions, la page « Flux en direct » resterait fermée sur la recette au
-- super-administrateur lui-même, jusqu'au prochain `carlysctl admin` tapé à la
-- main. Les deux sont idempotentes : un `syncAdminRbac` déjà passé, ou passé
-- après, n'y trouve rien à redire (le super-administrateur reçoit TOUTES les
-- permissions de la liste).
--
-- `gen_random_uuid()` : l'identifiant `@default(uuid())` de Prisma est produit
-- par le client, pas par PostgreSQL ; une insertion SQL doit fournir le sien.
INSERT INTO "AdminPermission" ("id", "resource", "action")
VALUES (gen_random_uuid(), 'traffic', 'read')
ON CONFLICT ("resource", "action") DO NOTHING;

-- Un serveur sans rôle `superadmin` (base vierge, avant tout
-- `carlysctl admin`) n'insère rien ici : le rôle, créé plus tard par
-- `syncAdminRbac`, recevra alors la permission avec toutes les autres.
INSERT INTO "AdminRolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "AdminRole" r
JOIN "AdminPermission" p ON p."resource" = 'traffic' AND p."action" = 'read'
WHERE r."slug" = 'superadmin'
ON CONFLICT DO NOTHING;
