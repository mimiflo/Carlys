import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { generateKeyPairSync } from 'node:crypto';
import { AdminUserStatus } from '@prisma/client';
import { type AppConfigService } from '../../../../config/app-config.service';
import { ADMIN_JWT_AUDIENCE } from '../../application/admin-auth.service';
import { ADMIN_MFA_AUDIENCE } from '../../application/admin-totp.service';
import { type AdminRepository } from '../../infrastructure/admin.repository';
import { AdminAuthGuard } from './admin-auth.guard';

/** De VRAIS jetons d'administration, vérifiés avec la clé construite une fois. */
const SECRET = 'secret-de-test-uniquement-32-caracteres-mini';
const jwt = new JwtService({});

function garde(): AdminAuthGuard {
  const config = {
    jwtAccessSecret: SECRET,
    jwtIssuer: 'carlys-api',
  } as unknown as AppConfigService;
  const admins = {
    findAdminById: jest.fn().mockResolvedValue({
      id: 'admin-1',
      email: 'support@carlys.local',
      status: AdminUserStatus.ACTIVE,
      sessionEpoch: 3,
      roles: [],
    }),
  } as unknown as AdminRepository;
  return new AdminAuthGuard(jwt, config, admins);
}

function avec(jeton: string): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: `Bearer ${jeton}` } }) }),
  } as unknown as ExecutionContext;
}

function signer(secret: string, expiresIn: number): Promise<string> {
  return jwt.signAsync(
    { sub: 'admin-1', adm: true, mfa: true, ep: 3 },
    { secret, expiresIn, issuer: 'carlys-api', audience: ADMIN_JWT_AUDIENCE, algorithm: 'HS256' },
  );
}

describe('AdminAuthGuard — vrais jetons, clé construite une fois', () => {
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
  it('refuse un jeton non signé (alg: none)', async () => {
    const b64 = (objet: object) => Buffer.from(JSON.stringify(objet)).toString('base64url');
    const maintenant = Math.floor(Date.now() / 1000);
    const jeton = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
      ...{ sub: 'admin-1', adm: true, mfa: true, ep: 3 },
      iss: 'carlys-api',
      aud: ADMIN_JWT_AUDIENCE,
      iat: maintenant,
      exp: maintenant + 60,
    })}.`;
    await expect(garde().canActivate(avec(jeton))).rejects.toThrow(UnauthorizedException);
  });

  it('refuse un jeton signé RS256, même valide pour sa propre clé', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jeton = await jwt.signAsync(
      { sub: 'admin-1', adm: true, mfa: true, ep: 3 },
      {
        privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        algorithm: 'RS256',
        expiresIn: 60,
        issuer: 'carlys-api',
        audience: ADMIN_JWT_AUDIENCE,
      },
    );
    await expect(garde().canActivate(avec(jeton))).rejects.toThrow(UnauthorizedException);
  });

  it('refuse un jeton de l’application mobile (audience carlys-mobile)', async () => {
    const mobile = await jwt.signAsync(
      { sub: 'admin-1', sid: 'session-1' },
      { secret: SECRET, expiresIn: 60, issuer: 'carlys-api', audience: 'carlys-mobile' },
    );
    await expect(garde().canActivate(avec(mobile))).rejects.toThrow(UnauthorizedException);
  });

  it('refuse le jeton de défi de la double authentification', async () => {
    // Émis après le seul mot de passe, AVANT le code TOTP : il ne doit
    // jamais ouvrir une session d'administration.
    const defi = await jwt.signAsync(
      { mfa: 'pending', ep: 3 },
      {
        subject: 'admin-1',
        secret: SECRET,
        expiresIn: 60,
        issuer: 'carlys-api',
        audience: ADMIN_MFA_AUDIENCE,
      },
    );
    await expect(garde().canActivate(avec(defi))).rejects.toThrow(UnauthorizedException);
  });
});
