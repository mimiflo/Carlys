import { type TrafficEvent } from '@carlys/api-contracts';
import { Command, type Redis } from 'ioredis';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { TRAFFIC_CHANNEL_NAME } from '../../common/traffic/traffic-channel';
import { instrumentRedisTraffic } from './redis-traffic';

/** Un client dont `sendCommand` résout ou rejette la commande sans réseau. */
function fakeClient(outcome: 'ok' | 'ko'): { client: Redis; sent: Command[] } {
  const sent: Command[] = [];
  const client = {
    sendCommand(command: Command): unknown {
      sent.push(command);
      if (outcome === 'ok') command.resolve('OK');
      else command.reject(new Error('READONLY'));
      return command.promise;
    },
  } as unknown as Redis;
  return { client, sent };
}

describe('instrumentRedisTraffic', () => {
  let seen: TrafficEvent[];
  const listen = (message: unknown): void => {
    seen.push(message as TrafficEvent);
  };

  beforeEach(() => {
    seen = [];
    subscribe(TRAFFIC_CHANNEL_NAME, listen);
  });
  afterEach(() => unsubscribe(TRAFFIC_CHANNEL_NAME, listen));

  it("publie la durée et l'issue de chaque commande, jamais son nom ni sa clé", async () => {
    const { client, sent } = fakeClient('ok');
    instrumentRedisTraffic(client);

    await expect(client.sendCommand(new Command('get', ['session:42']))).resolves.toBe('OK');

    expect(sent).toHaveLength(1);
    expect(seen).toEqual([{ kind: 'cache', ms: expect.any(Number) as number, ok: true }]);
  });

  it("compte l'échec et laisse l'erreur à l'appelant", async () => {
    const { client } = fakeClient('ko');
    instrumentRedisTraffic(client);

    await expect(client.sendCommand(new Command('set', ['k', 'v']))).rejects.toThrow('READONLY');

    expect(seen).toEqual([expect.objectContaining({ kind: 'cache', ok: false })]);
  });

  it('sans abonné, la commande passe sans être chronométrée', async () => {
    unsubscribe(TRAFFIC_CHANNEL_NAME, listen);
    const { client } = fakeClient('ok');
    instrumentRedisTraffic(client);

    await client.sendCommand(new Command('ping', []));

    expect(seen).toEqual([]);
  });
});
