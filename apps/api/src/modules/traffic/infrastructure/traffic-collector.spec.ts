import { type TrafficBatch } from '@carlys/api-contracts';
import { type PinoLogger } from 'nestjs-pino';
import { publishTraffic, trafficWatched } from '../../../common/traffic/traffic-channel';
import { type AppConfigService } from '../../../config/app-config.service';
import { type RedisService } from '../../../infrastructure/cache/redis.service';
import {
  TRAFFIC_BATCH_MS,
  TRAFFIC_REDIS_CHANNEL,
  TRAFFIC_WATCH_GRACE_MS,
  TRAFFIC_WATCH_POLL_MS,
} from '../traffic.constants';
import { TrafficCollector } from './traffic-collector';

/** [watchers] : ce que Redis répond à `PUBSUB NUMSUB` (une erreur s'il est injoignable). */
function collector(enabled: boolean) {
  const redis = { watchers: 0 as number | Error };
  const publisher = {
    on: jest.fn(),
    publish: jest.fn().mockResolvedValue(0),
    pubsub: jest.fn((): Promise<unknown[]> =>
      redis.watchers instanceof Error
        ? Promise.reject(redis.watchers)
        : Promise.resolve([TRAFFIC_REDIS_CHANNEL, redis.watchers]),
    ),
    disconnect: jest.fn(),
  };
  const duplicate = jest.fn(() => publisher);
  const service = { getClient: () => ({ duplicate }) } as unknown as RedisService;
  const config = { liveTrafficEnabled: enabled } as AppConfigService;
  const log = { warn: jest.fn(), info: jest.fn(), debug: jest.fn() };
  const logger = log as unknown as PinoLogger;
  return {
    collector: new TrafficCollector(config, service, logger),
    publisher,
    duplicate,
    redis,
    log,
  };
}

const published = (publish: jest.Mock): TrafficBatch[] =>
  publish.mock.calls.map(([, json]) => JSON.parse(json as string) as TrafficBatch);

const request = () =>
  publishTraffic({ kind: 'http', ms: 8, ok: true, method: 'GET', route: '/api/v1/x', status: 200 });

describe('TrafficCollector', () => {
  let current: TrafficCollector | undefined;
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    current?.onModuleDestroy();
    current = undefined;
    jest.useRealTimers();
  });

  /** Un tour d'horloge, puis les réponses de Redis qu'il a demandées. */
  const tick = async (ms: number) => {
    await jest.advanceTimersByTimeAsync(ms);
  };

  it("désactivé : n'ouvre aucune connexion, ne demande rien à Redis", async () => {
    const { collector: c, duplicate } = collector(false);
    current = c;
    c.onModuleInit();
    await tick(TRAFFIC_WATCH_POLL_MS * 3);

    expect(duplicate).not.toHaveBeenCalled();
    expect(trafficWatched()).toBe(false);
  });

  it('personne ne regarde : rien ne se mesure, rien ne se publie, une seule question par tour', async () => {
    const { collector: c, publisher } = collector(true);
    current = c;
    c.onModuleInit();
    await tick(TRAFFIC_WATCH_POLL_MS * 3);
    request();
    await tick(TRAFFIC_BATCH_MS * 4);

    expect(trafficWatched()).toBe(false);
    expect(publisher.publish).not.toHaveBeenCalled();
    expect(publisher.pubsub).toHaveBeenCalledWith('NUMSUB', TRAFFIC_REDIS_CHANNEL);
    expect(publisher.pubsub.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it('une console regarde : la mesure démarre et les lots partent sur la connexion à part', async () => {
    const { collector: c, publisher, redis } = collector(true);
    current = c;
    redis.watchers = 1;
    c.onModuleInit();
    await tick(0);
    expect(trafficWatched()).toBe(true);

    request();
    publishTraffic({ kind: 'db', ms: 2, ok: true });
    await tick(TRAFFIC_BATCH_MS);

    expect(publisher.publish).toHaveBeenCalledWith(TRAFFIC_REDIS_CHANNEL, expect.any(String));
    expect(published(publisher.publish)[0]?.counts).toEqual({ http: 1, db: 1 });
  });

  it('ne publie pas de lot vide : un exemplaire au repos se tait, même regardé', async () => {
    const { collector: c, publisher, redis } = collector(true);
    current = c;
    redis.watchers = 1;
    c.onModuleInit();
    await tick(TRAFFIC_BATCH_MS * 4);

    expect(publisher.publish).not.toHaveBeenCalled();
  });

  it("la dernière console fermée, la mesure s'arrête après le délai de grâce, pas avant", async () => {
    const { collector: c, publisher, redis } = collector(true);
    current = c;
    redis.watchers = 1;
    c.onModuleInit();
    await tick(TRAFFIC_WATCH_POLL_MS);

    redis.watchers = 0;
    await tick(TRAFFIC_WATCH_GRACE_MS - TRAFFIC_WATCH_POLL_MS);
    expect(trafficWatched()).toBe(true);

    await tick(TRAFFIC_WATCH_POLL_MS * 2);
    expect(trafficWatched()).toBe(false);
    publisher.publish.mockClear();
    request();
    await tick(TRAFFIC_BATCH_MS * 4);
    expect(publisher.publish).not.toHaveBeenCalled();
  });

  it('Redis injoignable : la mesure en cours finit par s’arrêter, sans erreur', async () => {
    const { collector: c, redis } = collector(true);
    current = c;
    redis.watchers = 1;
    c.onModuleInit();
    await tick(0);
    expect(trafficWatched()).toBe(true);

    redis.watchers = new Error('ECONNREFUSED');
    await tick(TRAFFIC_WATCH_GRACE_MS + TRAFFIC_WATCH_POLL_MS * 2);

    expect(trafficWatched()).toBe(false);
  });

  it('une console qui revient après l’arrêt ne reçoit rien de ce qui précède', async () => {
    const { collector: c, publisher, redis } = collector(true);
    current = c;
    redis.watchers = 1;
    c.onModuleInit();
    await tick(0);
    redis.watchers = 0;
    await tick(TRAFFIC_WATCH_GRACE_MS + TRAFFIC_WATCH_POLL_MS);
    expect(trafficWatched()).toBe(false);

    request();
    redis.watchers = 1;
    await tick(TRAFFIC_WATCH_POLL_MS + TRAFFIC_BATCH_MS * 4);

    expect(trafficWatched()).toBe(true);
    expect(publisher.publish).not.toHaveBeenCalled();
  });

  it('une question refusée se signale une fois par série, pas à chaque tour', async () => {
    const { collector: c, redis, log } = collector(true);
    current = c;
    redis.watchers = new Error('NOPERM');
    c.onModuleInit();
    await tick(TRAFFIC_WATCH_POLL_MS * 3);
    expect(log.warn).toHaveBeenCalledTimes(1);

    redis.watchers = 0;
    await tick(TRAFFIC_WATCH_POLL_MS);
    redis.watchers = new Error('NOPERM');
    await tick(TRAFFIC_WATCH_POLL_MS);
    expect(log.warn).toHaveBeenCalledTimes(2);
  });

  it("arrêté pendant qu'il interroge Redis : ne rallume rien en recevant la réponse", async () => {
    const { collector: c, publisher, redis } = collector(true);
    redis.watchers = 1;
    let answer: (reply: unknown[]) => void = () => undefined;
    publisher.pubsub.mockImplementationOnce(
      () => new Promise<unknown[]>((resolve) => (answer = resolve)),
    );
    c.onModuleInit();
    c.onModuleDestroy();
    answer([TRAFFIC_REDIS_CHANNEL, 1]);
    await tick(TRAFFIC_BATCH_MS * 4);

    expect(trafficWatched()).toBe(false);
  });

  it("se désabonne et ferme sa connexion à l'arrêt", async () => {
    const { collector: c, publisher, redis } = collector(true);
    redis.watchers = 1;
    c.onModuleInit();
    await tick(0);
    c.onModuleDestroy();

    expect(trafficWatched()).toBe(false);
    expect(publisher.disconnect).toHaveBeenCalled();
    publisher.pubsub.mockClear();
    await tick(TRAFFIC_WATCH_POLL_MS * 3);
    expect(publisher.pubsub).not.toHaveBeenCalled();
  });
});
