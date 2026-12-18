import { type PinoLogger } from 'nestjs-pino';
import { type AppConfigService } from '../../config/app-config.service';
import { RedisService } from './redis.service';

/** Le client est paresseux (`lazyConnect`) : le construire n'ouvre aucune connexion. */
function service(liveTrafficEnabled: boolean): RedisService {
  const config = { redisUrl: 'redis://localhost:6379', liveTrafficEnabled } as AppConfigService;
  return new RedisService(config, { warn: jest.fn() } as unknown as PinoLogger);
}

describe('RedisService et le flux en direct', () => {
  it('flux coupé (la production) : le client partagé reste tel quel', () => {
    const client = service(false).getClient();
    expect(Object.prototype.hasOwnProperty.call(client, 'sendCommand')).toBe(false);
    client.disconnect();
  });

  it('flux allumé : ses commandes sont chronométrées', () => {
    const client = service(true).getClient();
    expect(Object.prototype.hasOwnProperty.call(client, 'sendCommand')).toBe(true);
    client.disconnect();
  });
});
