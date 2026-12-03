import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { type Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { generateKeyPairSync } from 'node:crypto';
import { type AppConfigService } from '../../config/app-config.service';
import { type PrismaService } from '../../database/prisma/prisma.service';
import { type SessionCache } from '../../infrastructure/cache/session-cache';
import { cleHmac } from '../security/cle-hmac';
import { JwtAuthGuard } from './jwt-auth.guard';

/**
 * De VRAIS jetons, signés et vérifiés par la vraie bibliothèque : la clé de
 * vérification est construite une seule fois (`cleHmac`), et la décision
 * doit rester exactement celle d'avant — valide, expiré, mal signé.
 */
const SECRET = 'secret-de-test-uniquement-32-caracteres-mini';
const config = {
  jwtAccessSecret: SECRET,
  jwtIssuer: 'carlys-api',
  jwtAudience: 'carlys-mobile',
} as unknown as AppConfigService;
const jwt = new JwtService({});

function garde(): JwtAuthGuard {
  const prisma = {
    userSession: {
      findUnique: jest.fn().mockResolvedValue({
        userId: 'user-1',
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      }),
    },
  } as unknown as PrismaService;
  const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
  const sessions = { lookup: jest.fn().mockResolvedValue(null) } as unknown as SessionCache;
  return new JwtAuthGuard(reflector, jwt, config, prisma, sessions);
}

function avec(jeton: string): ExecutionContext {
  return {
    getHandler: () => function handler() {},
    getClass: () => class Controller {},
    switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: `Bearer ${jeton}` } }) }),
  } as unknown as ExecutionContext;
}

/** Signé comme `TokenService.signAccessToken` : secret en chaîne, HS256. */
function signer(secret: string, expiresIn: number): Promise<string> {
  return jwt.signAsync(
    { sub: 'user-1', sid: 'session-1' },
    { secret, expiresIn, issuer: 'carlys-api', audience: 'carlys-mobile', algorithm: 'HS256' },
  );
}

describe('JwtAuthGuard — vrais jetons, clé construite une fois', () => {
  it('la clé HMAC est la même instance d’un appel à l’autre', () => {
    expect(cleHmac(SECRET)).toBe(cleHmac(SECRET));
    expect(cleHmac(SECRET).type).toBe('secret');
  });

  it('accepte un jeton valide', async () => {
    await expect(garde().canActivate(avec(await signer(SECRET, 60)))).resolves.toBe(true);
  });

  it('refuse un jeton expiré', async () => {
    await expect(garde().canActivate(avec(await signer(SECRET, -10)))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('refuse un jeton signé par un autre secret', async () => {
    const autre = 'un-autre-secret-de-test-de-32-caracteres';
    await expect(garde().canActivate(avec(await signer(autre, 60)))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('une clé construite d’un AUTRE secret ne vérifie pas le jeton', async () => {
    const jeton = await signer(SECRET, 60);
    await expect(
      jwt.verifyAsync(jeton, {
        // Même conversion que dans le garde (voir cle-hmac.ts).
        secret: cleHmac('un-autre-secret-de-test-de-32-caracteres') as unknown as Buffer,
        algorithms: ['HS256'],
      }),
    ).rejects.toThrow();
  });
  it('refuse un jeton non signé (alg: none)', async () => {
    const b64 = (objet: object) => Buffer.from(JSON.stringify(objet)).toString('base64url');
    const maintenant = Math.floor(Date.now() / 1000);
    const jeton = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
      ...{ sub: 'user-1', sid: 'session-1' },
      iss: 'carlys-api',
      aud: 'carlys-mobile',
      iat: maintenant,
      exp: maintenant + 60,
    })}.`;
    await expect(garde().canActivate(avec(jeton))).rejects.toThrow(UnauthorizedException);
  });

  it('refuse un jeton signé RS256, même valide pour sa propre clé', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jeton = await jwt.signAsync(
      { sub: 'user-1', sid: 'session-1' },
      {
        privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        algorithm: 'RS256',
        expiresIn: 60,
        issuer: 'carlys-api',
        audience: 'carlys-mobile',
      },
    );
    await expect(garde().canActivate(avec(jeton))).rejects.toThrow(UnauthorizedException);
  });
});
