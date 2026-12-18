import { type TrafficBatch } from '@carlys/api-contracts';
import { HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { type PinoLogger } from 'nestjs-pino';
import { type AppConfigService } from '../../../config/app-config.service';
import { type RedisService } from '../../../infrastructure/cache/redis.service';
import { TRAFFIC_MAX_STREAMS, TRAFFIC_REDIS_CHANNEL } from '../traffic.constants';
import { TrafficRelay } from './traffic-relay';

const BATCH: TrafficBatch = {
  at: 1,
  windowMs: 250,
  counts: { http: 1 },
  errors: {},
  events: [{ kind: 'http', ms: 3, ok: true, route: '/api/v1/x', status: 200 }],
  dropped: 0,
};

function relay(enabled = true, subscribe: () => Promise<number> = () => Promise.resolve(1)) {
  const handlers = new Map<string, (...args: string[]) => void>();
  const subscriber = {
    on: jest.fn((event: string, handler: (...args: string[]) => void) => {
      handlers.set(event, handler);
    }),
    subscribe: jest.fn(subscribe),
    disconnect: jest.fn(),
  };
  const duplicate = jest.fn(() => subscriber);
  const redis = { getClient: () => ({ duplicate }) } as unknown as RedisService;
  const warn = jest.fn();
  const logger = { warn } as unknown as PinoLogger;
  const config = { liveTrafficEnabled: enabled } as AppConfigService;
  const deliver = (message: string): void =>
    handlers.get('message')?.(TRAFFIC_REDIS_CHANNEL, message);
  return { relay: new TrafficRelay(config, redis, logger), subscriber, duplicate, deliver, warn };
}

const refusal = (open: () => unknown): unknown => {
  try {
    open();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe('TrafficRelay', () => {
  it('coupé sur cet environnement : 404, sans rien ouvrir', () => {
    const { relay: r, duplicate } = relay(false);
    expect(() => r.open(jest.fn(), jest.fn())).toThrow(NotFoundException);
    expect(duplicate).not.toHaveBeenCalled();
  });

  it("n'écoute Redis qu'entre le premier flux ouvert et le dernier fermé", () => {
    const { relay: r, subscriber, duplicate } = relay();
    const closeA = r.open(jest.fn(), jest.fn());
    const closeB = r.open(jest.fn(), jest.fn());

    expect(duplicate).toHaveBeenCalledTimes(1);
    expect(subscriber.subscribe).toHaveBeenCalledWith(TRAFFIC_REDIS_CHANNEL);

    closeA();
    expect(subscriber.disconnect).not.toHaveBeenCalled();
    closeB();
    expect(subscriber.disconnect).toHaveBeenCalledTimes(1);
  });

  it('relaie chaque lot à tous les flux ouverts', () => {
    const { relay: r, deliver } = relay();
    const a = jest.fn();
    const b = jest.fn();
    r.open(a, jest.fn());
    r.open(b, jest.fn());

    deliver(JSON.stringify(BATCH));

    expect(a).toHaveBeenCalledWith(BATCH);
    expect(b).toHaveBeenCalledWith(BATCH);
  });

  it('écarte un évènement illisible sans perdre les comptes du lot', () => {
    const { relay: r, deliver } = relay();
    const send = jest.fn();
    r.open(send, jest.fn());

    deliver(
      JSON.stringify({
        ...BATCH,
        events: [...BATCH.events, { kind: 'http', ms: 1, ok: true, method: 'UNSUBSCRIBE' }],
      }),
    );

    expect(send).toHaveBeenCalledWith({ ...BATCH, dropped: 1 });
  });

  it('ignore et signale un lot illisible ou démesuré', () => {
    const { relay: r, deliver, warn } = relay();
    const send = jest.fn();
    r.open(send, jest.fn());

    deliver('{pas du json');
    deliver(JSON.stringify({ ...BATCH, counts: 'beaucoup' }));
    deliver(JSON.stringify({ ...BATCH, filler: 'x'.repeat(70_000) }));

    expect(send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('refuse en 429 au-delà des flux simultanés permis', () => {
    const { relay: r } = relay();
    for (let i = 0; i < TRAFFIC_MAX_STREAMS; i += 1) r.open(jest.fn(), jest.fn());

    const error = refusal(() => r.open(jest.fn(), jest.fn()));
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
  });

  it("à l'arrêt : ferme les flux ouverts (le serveur HTTP peut s'arrêter) et refuse les nouveaux en 503", () => {
    const { relay: r, subscriber } = relay();
    const endA = jest.fn();
    const endB = jest.fn();
    r.open(jest.fn(), endA);
    r.open(jest.fn(), endB);

    r.onModuleDestroy();

    expect(endA).toHaveBeenCalledTimes(1);
    expect(endB).toHaveBeenCalledTimes(1);
    expect(subscriber.disconnect).toHaveBeenCalledTimes(1);
    expect(refusal(() => r.open(jest.fn(), jest.fn()))).toBeInstanceOf(ServiceUnavailableException);
  });

  it('abonnement Redis impossible : ferme les flux pour que la console se reconnecte', async () => {
    const { relay: r, warn } = relay(true, () => Promise.reject(new Error('Redis absent')));
    const end = jest.fn();
    r.open(jest.fn(), end);

    await new Promise(setImmediate);

    expect(end).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("un abonnement interrompu parce que le dernier flux est parti n'est pas une erreur", async () => {
    const { relay: r, warn } = relay(true, () =>
      Promise.reject(new Error('Connection is closed.')),
    );
    const close = r.open(jest.fn(), jest.fn());
    close();

    await new Promise(setImmediate);

    expect(warn).not.toHaveBeenCalled();
  });
});
