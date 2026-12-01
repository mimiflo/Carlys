import { type PinoLogger } from 'nestjs-pino';
import { type AppConfigService } from '../../config/app-config.service';
import { type RedisService } from '../cache/redis.service';
import { PresenceService } from './presence.service';

/** Redis factice : compte les aller-retours (`exec`) et les ajouts. */
function stubs() {
  const pfadd = jest.fn<void, [key: string, member: string]>();
  const exec = jest.fn().mockResolvedValue([]);
  const pipeline = {
    pfadd: (key: string, member: string) => {
      pfadd(key, member);
      return pipeline;
    },
    expire: () => pipeline,
    exec,
  };
  const redis = { getClient: () => ({ pipeline: () => pipeline }) } as unknown as RedisService;
  const config = { presenceWindowSeconds: 300 } as AppConfigService;
  const warn = jest.fn();
  const logger = { warn } as unknown as PinoLogger;
  return { service: new PresenceService(redis, config, logger), pfadd, exec, warn };
}

describe('PresenceService.touch', () => {
  afterEach(() => jest.useRealTimers());

  it('un utilisateur ne s’écrit qu’UNE fois par minute, quel que soit son nombre de requêtes', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-06T10:00:05Z') });
    const { service, exec, pfadd } = stubs();

    await service.touch('u1');
    await service.touch('u1');
    await service.touch('u1');
    await service.touch('u2');

    // Le seau de la minute reçoit chaque personne : le compte est inchangé,
    // seuls les aller-retours redondants disparaissent.
    expect(exec).toHaveBeenCalledTimes(2);
    expect(pfadd.mock.calls.map(([, member]) => member)).toEqual(['u1', 'u2']);
  });

  it('la minute suivante, il s’écrit de nouveau, dans le seau suivant', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-06T10:00:50Z') });
    const { service, pfadd } = stubs();

    await service.touch('u1');
    jest.setSystemTime(new Date('2026-11-06T10:01:02Z'));
    await service.touch('u1');

    const [premier, second] = pfadd.mock.calls.map(([key]) => key);
    expect(pfadd).toHaveBeenCalledTimes(2);
    expect(premier).not.toBe(second);
  });

  it('une écriture ÉCHOUÉE ne compte pas : la requête suivante réessaie', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-06T10:00:05Z') });
    const { service, exec } = stubs();
    exec.mockRejectedValueOnce(new Error('Redis indisponible'));

    await service.touch('u1');
    await service.touch('u1');

    expect(exec).toHaveBeenCalledTimes(2);
  });

  it('une COMMANDE refusée par Redis (pipeline résolu avec erreur) ne compte pas non plus', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-06T10:00:05Z') });
    const { service, exec, warn } = stubs();
    // ioredis ne rejette pas un pipeline dont une commande échoue : il rend
    // [[erreur, null], …]. Sans lecture, la personne restait marquée.
    exec.mockResolvedValueOnce([
      [new Error('WRONGTYPE Operation against a key holding the wrong kind of value'), null],
      [null, 1],
    ]);

    await service.touch('u1');
    await service.touch('u1');

    expect(exec).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
