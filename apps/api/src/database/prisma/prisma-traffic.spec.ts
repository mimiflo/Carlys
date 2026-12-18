import { type TrafficEvent } from '@carlys/api-contracts';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { TRAFFIC_CHANNEL_NAME } from '../../common/traffic/traffic-channel';
import { withTrafficTiming } from './prisma-traffic';
import { type PrismaService } from './prisma.service';

type Hook = (params: { args: unknown; query: (args: unknown) => Promise<unknown> }) => unknown;

/** Le crochet `$allOperations` que `withTrafficTiming` pose sur le client. */
function hook(): Hook {
  let extension: { query: { $allOperations: Hook } } | undefined;
  const client = {
    $extends: (ext: typeof extension) => {
      extension = ext;
      return client;
    },
  } as unknown as PrismaService;
  withTrafficTiming(client);
  if (extension === undefined) throw new Error('aucune extension posée');
  return extension.query.$allOperations;
}

describe('withTrafficTiming', () => {
  const seen: TrafficEvent[] = [];
  const listen = (message: unknown) => seen.push(message as TrafficEvent);
  afterEach(() => {
    unsubscribe(TRAFFIC_CHANNEL_NAME, listen);
    seen.length = 0;
  });

  it('personne ne regarde : rend la requête de Prisma telle quelle, sans rien publier', () => {
    const pending = Promise.resolve('ligne');
    const query = jest.fn(() => pending);

    expect(hook()({ args: { where: {} }, query })).toBe(pending);
    expect(query).toHaveBeenCalledWith({ where: {} });
    expect(seen).toEqual([]);
  });

  it('une console regarde : publie la durée sous `db`, et rend le résultat', async () => {
    subscribe(TRAFFIC_CHANNEL_NAME, listen);

    await expect(hook()({ args: {}, query: () => Promise.resolve('ligne') })).resolves.toBe(
      'ligne',
    );
    expect(seen).toEqual([{ kind: 'db', ms: expect.any(Number) as number, ok: true }]);
  });

  it('une opération en échec part en rouge, et son erreur repart telle quelle', async () => {
    subscribe(TRAFFIC_CHANNEL_NAME, listen);
    const failure = new Error('P2002');

    await expect(hook()({ args: {}, query: () => Promise.reject(failure) })).rejects.toBe(failure);
    expect(seen).toEqual([{ kind: 'db', ms: expect.any(Number) as number, ok: false }]);
  });
});
