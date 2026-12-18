import { type TrafficBatch } from '@carlys/api-contracts';
import { type PinoLogger } from 'nestjs-pino';
import { publishTraffic, trafficWatched } from '../../../common/traffic/traffic-channel';
import { type AppConfigService } from '../../../config/app-config.service';
import { type RedisService } from '../../../infrastructure/cache/redis.service';
import { TRAFFIC_REDIS_CHANNEL } from '../traffic.constants';
import { TrafficCollector } from './traffic-collector';

function collector(enabled: boolean) {
  const publisher = {
    on: jest.fn(),
    publish: jest.fn().mockResolvedValue(0),
    disconnect: jest.fn(),
  };
  const duplicate = jest.fn(() => publisher);
  const redis = { getClient: () => ({ duplicate }) } as unknown as RedisService;
  const config = { liveTrafficEnabled: enabled } as AppConfigService;
  const logger = { warn: jest.fn() } as unknown as PinoLogger;
  return { collector: new TrafficCollector(config, redis, logger), publisher, duplicate };
}

const published = (publish: jest.Mock): TrafficBatch[] =>
  publish.mock.calls.map(([, json]) => JSON.parse(json as string) as TrafficBatch);

describe('TrafficCollector', () => {
  let current: TrafficCollector | undefined;
  afterEach(() => current?.onModuleDestroy());

  it("désactivé : ne s'abonne à rien, n'ouvre aucune connexion", () => {
    const { collector: c, duplicate } = collector(false);
    current = c;
    c.onModuleInit();

    expect(trafficWatched()).toBe(false);
    expect(duplicate).not.toHaveBeenCalled();
  });

  it('activé : regroupe ce qui passe et publie le lot sur une connexion à part', () => {
    const { collector: c, publisher, duplicate } = collector(true);
    current = c;
    c.onModuleInit();
    expect(trafficWatched()).toBe(true);
    expect(duplicate).toHaveBeenCalledTimes(1);

    publishTraffic({
      kind: 'http',
      ms: 8,
      ok: true,
      method: 'GET',
      route: '/api/v1/x',
      status: 200,
    });
    publishTraffic({ kind: 'db', ms: 2, ok: true });
    c.flush(Date.now() + 250);

    expect(publisher.publish).toHaveBeenCalledWith(TRAFFIC_REDIS_CHANNEL, expect.any(String));
    const [batch] = published(publisher.publish);
    expect(batch?.counts).toEqual({ http: 1, db: 1 });
  });

  it('ne publie pas de lot vide : un exemplaire au repos se tait', () => {
    const { collector: c, publisher } = collector(true);
    current = c;
    c.onModuleInit();

    c.flush();

    expect(publisher.publish).not.toHaveBeenCalled();
  });

  it("se désabonne à l'arrêt", () => {
    const { collector: c, publisher } = collector(true);
    c.onModuleInit();
    c.onModuleDestroy();

    expect(trafficWatched()).toBe(false);
    expect(publisher.disconnect).toHaveBeenCalled();
  });
});
