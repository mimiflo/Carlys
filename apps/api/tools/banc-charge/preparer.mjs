// Banc de charge — ce que la pile locale doit avoir AVANT les paliers, et
// que le serveur obtient autrement (minio-init, carlysctl, l'opérateur) :
//   • les deux buckets du stockage objet (médias publics, photos privées) ;
//   • ADMINS comptes d'administration (`banc-admin-<n>@carlys-bench.invalid`)
//     créés par le code de `admin-bootstrap`, puis connectés par l'API comme
//     l'admin le fait (mot de passe, puis code TOTP) : leurs jetons partent
//     dans <sortie>, que le scénario lit (`open()` de k6).
//
//   node preparer.mjs <sortie.json>
// Variables : DATABASE_URL, JWT_ACCESS_SECRET (le coffre des secrets TOTP
// en dérive), S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, BANC_URL, ADMINS (3).
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { randomBytes } from 'node:crypto';
import { chmodSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const dist = join(dirname(fileURLToPath(import.meta.url)), '../../dist');
const argon2 = require('argon2');
const { PrismaClient } = require('@prisma/client');
const { bootstrapAdmin, issueAdminTotp } = require(join(dist, 'cli/admin-bootstrap'));
const { totpCode } = require(join(dist, 'modules/admin/application/totp'));
const { totpVaultKey } = require(join(dist, 'modules/admin/application/totp-vault'));

const sortie = process.argv[2];
const url = (process.env.BANC_URL ?? 'http://127.0.0.1:8080') + '/api/v1';
const admins = Number(process.env.ADMINS ?? 3);
// Tiré à chaque préparation : il ne sert qu'à connecter ces comptes, ici.
const MOT_DE_PASSE = randomBytes(24).toString('base64url');

// Le même garde-fou que garde.sql : une base du banc, qui ne porte que des
// comptes du banc. Rien n'est créé ailleurs — ni bucket, ni administrateur.
const base = decodeURIComponent(new URL(process.env.DATABASE_URL ?? '').pathname.slice(1));
if (!base.startsWith('carlys_charge')) {
  console.error(`preparer.mjs : « ${base} » n'est pas une base du banc (carlys_charge…)`);
  process.exit(2);
}
const prisma = new PrismaClient();
// Le serveur lui-même : une socket locale (NULL) ou la boucle locale.
const [{ adresse }] = await prisma.$queryRaw`SELECT host(inet_server_addr()) AS adresse`;
if (adresse !== null && !/^127\.|^::1$/.test(adresse)) {
  console.error(`preparer.mjs : le serveur ${adresse} n'est pas sur la boucle locale`);
  await prisma.$disconnect();
  process.exit(2);
}
const etrangers = await prisma.user.count({
  where: { NOT: { email: { startsWith: 'banc-', endsWith: '@carlys-bench.invalid' } } },
});
if (etrangers > 0) {
  console.error(`preparer.mjs : « ${base} » porte ${etrangers} compte(s) hors du banc`);
  await prisma.$disconnect();
  process.exit(2);
}

const s3 = new S3Client({
  endpoint: 'http://127.0.0.1:9000',
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
  },
});
for (const Bucket of ['carlys-media', 'carlys-private']) {
  await s3.send(new CreateBucketCommand({ Bucket })).catch((error) => {
    if (error.name !== 'BucketAlreadyOwnedByYou') throw error;
  });
}

const passwords = {
  hash: (p) =>
    argon2.hash(p, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 }),
};
const post = async (path, body) => {
  const res = await fetch(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.250.0.1' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} : ${res.status} ${await res.text()}`);
  return (await res.json()).data;
};

const jetons = [];
for (let n = 1; n <= admins; n += 1) {
  const email = `banc-admin-${n}@carlys-bench.invalid`;
  const args = {
    email,
    role: 'superadmin',
    displayName: `Banc ${n}`,
    resetPassword: true,
    roleExplicite: true,
    resetTotp: false,
  };
  await bootstrapAdmin(args, MOT_DE_PASSE, prisma, passwords);
  const secret = await issueAdminTotp(email, prisma, totpVaultKey(process.env.JWT_ACCESS_SECRET));
  const { challengeToken } = await post('/admin/auth/login', { email, password: MOT_DE_PASSE });
  const code = totpCode(secret, Math.floor(Date.now() / 1000));
  const session = await post('/admin/auth/totp', { challengeToken, code });
  jetons.push(session.accessToken);
}
await prisma.$disconnect();
// Des jetons d'administration valables : lisibles par leur seul
// propriétaire, dans le dossier privé du banc.
writeFileSync(sortie, JSON.stringify({ admins: jetons }), { mode: 0o600 });
// `mode` ne vaut qu'à la création : un fichier d'une préparation précédente
// garderait ses droits.
chmodSync(sortie, 0o600);
console.log(`buckets prêts, ${jetons.length} admin(s) connecté(s) → ${sortie}`);
