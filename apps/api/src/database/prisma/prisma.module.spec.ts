import { Test } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaModule } from './prisma.module';
import { PrismaService } from './prisma.service';

/** Le client que sert le module, flux allumé ou non (aucune connexion ouverte). */
async function served(liveTrafficEnabled: boolean): Promise<PrismaService> {
  const moduleRef = await Test.createTestingModule({ imports: [PrismaModule] })
    .useMocker((token) => {
      if (token === AppConfigService) {
        return { liveTrafficEnabled, databaseUrl: 'postgresql://u:p@localhost:5432/x' };
      }
      if (token === getLoggerToken(PrismaService.name)) {
        return { info: jest.fn(), error: jest.fn() };
      }
      return undefined;
    })
    .compile();
  return moduleRef.get(PrismaService);
}

describe('PrismaModule', () => {
  it('flux coupé (la production) : le client tel quel, sans extension ni chronomètre', async () => {
    // Seul le client étendu perd `$on` (Prisma l'y met à `undefined`).
    const client = await served(false);
    expect(typeof client.$on).toBe('function');
  });

  it('flux allumé : le client chronométré, qui garde le cycle de vie du service', async () => {
    const client = await served(true);
    expect('$on' in client && client.$on === undefined).toBe(true);
    expect(typeof client.onModuleInit).toBe('function');
    expect(typeof client.onModuleDestroy).toBe('function');
  });
});
