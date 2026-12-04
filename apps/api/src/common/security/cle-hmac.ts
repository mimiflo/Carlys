import { createSecretKey, type KeyObject } from 'node:crypto';

/**
 * La clé HMAC des jetons d'accès, construite UNE fois.
 *
 * Passé en chaîne, le secret fait refaire à jsonwebtoken, à CHAQUE
 * vérification, la même conversion : un essai de `createPublicKey` (qui
 * échoue sur un secret HMAC, en levant), puis `createSecretKey(Buffer.from
 * (secret))` — 1,9 % du processeur d'un exemplaire au banc de charge
 * (docs/deployment/capacite.md). Rendue en `KeyObject`, la clé est déjà ce
 * que jsonwebtoken fabriquait : il la prend telle quelle, et la vérification
 * (algorithme, signature, expiration, émetteur, audience) ne change pas.
 *
 * Une seule entrée, par secret : un secret changé (tests, rotation au
 * redémarrage) reconstruit la clé.
 *
 * Le type : `@nestjs/jwt` déclare `secret?: string | Buffer`, plus étroit que
 * jsonwebtoken, qui accepte un `KeyObject` (verify.js : `instanceof
 * KeyObject`). La conversion `as unknown as Buffer` vit dans
 * [secretDeVerification], et nulle part ailleurs.
 */
let derniere: { secret: string; cle: KeyObject } | undefined;

export function cleHmac(secret: string): KeyObject {
  if (derniere?.secret !== secret) {
    derniere = { secret, cle: createSecretKey(Buffer.from(secret)) };
  }
  return derniere.cle;
}

/**
 * La clé, sous le type que `@nestjs/jwt` déclare pour `secret` (voir plus
 * haut) : la seule conversion du dépôt.
 */
export function secretDeVerification(secret: string): Buffer {
  return cleHmac(secret) as unknown as Buffer;
}
