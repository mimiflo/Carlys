import { type TrafficEvent } from '@carlys/api-contracts';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import {
  TRAFFIC_CHANNEL_NAME,
  publishTraffic,
  tracked,
  trackedFetch,
  trafficWatched,
} from './traffic-channel';

describe('canal du flux en direct', () => {
  let seen: TrafficEvent[];
  const listen = (message: unknown): void => {
    seen.push(message as TrafficEvent);
  };

  beforeEach(() => {
    seen = [];
  });
  afterEach(() => {
    unsubscribe(TRAFFIC_CHANNEL_NAME, listen);
    jest.restoreAllMocks();
  });

  it("sans abonné, ne publie rien et le dit (rien n'est construit en production)", async () => {
    expect(trafficWatched()).toBe(false);
    publishTraffic({ kind: 'db', ms: 1, ok: true });
    await expect(tracked('email', () => Promise.resolve('envoyé'))).resolves.toBe('envoyé');
    subscribe(TRAFFIC_CHANNEL_NAME, listen);
    expect(seen).toEqual([]);
  });

  it('chronomètre un appel réussi et rend sa valeur', async () => {
    subscribe(TRAFFIC_CHANNEL_NAME, listen);
    await expect(tracked('push', () => Promise.resolve(42))).resolves.toBe(42);
    expect(seen).toEqual([{ kind: 'push', ms: expect.any(Number) as number, ok: true }]);
  });

  it("publie l'échec puis relance l'erreur telle quelle", async () => {
    subscribe(TRAFFIC_CHANNEL_NAME, listen);
    const panne = new Error('SMTP muet');
    await expect(tracked('email', () => Promise.reject(panne))).rejects.toBe(panne);
    expect(seen).toEqual([expect.objectContaining({ kind: 'email', ok: false })]);
  });

  it('juge une réponse reçue : un 503 a répondu, mais a échoué', async () => {
    subscribe(TRAFFIC_CHANNEL_NAME, listen);
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(new Response('', { status: 404 }));

    await trackedFetch('payment')('https://api.stripe.test/v1/x');
    await trackedFetch('food', (response) => response.status === 404)('https://off.test/p/1');

    expect(seen).toEqual([
      expect.objectContaining({ kind: 'payment', ok: false }),
      expect.objectContaining({ kind: 'food', ok: true }),
    ]);
  });
});
