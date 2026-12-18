import { type TrafficBatch } from '@carlys/api-contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openTrafficStream, type TrafficStreamStatus } from './traffic-stream';

const BATCH: TrafficBatch = {
  at: 1,
  windowMs: 250,
  counts: { http: 1 },
  errors: {},
  events: [
    {
      kind: 'http',
      ms: 4,
      ok: true,
      source: 'mobile',
      method: 'GET',
      route: '/api/v1/exercises',
      status: 200,
    },
  ],
  dropped: 0,
};

/** Une réponse dont le corps est un flux SSE qui se termine. */
function sse(...blocks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const block of blocks) controller.enqueue(encoder.encode(block));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const READY = 'event: ready\ndata: {"batchMs":250,"lifetimeMs":600000}\n\n';

function open(fetchImpl: typeof fetch, token: string | null = 'jeton') {
  vi.stubGlobal('fetch', fetchImpl);
  const statuses: TrafficStreamStatus[] = [];
  const batches: TrafficBatch[] = [];
  const onExpired = vi.fn();
  const wait = vi.fn((_ms: number, _signal: AbortSignal) => Promise.resolve());
  const close = openTrafficStream({
    token: () => token,
    onBatch: (batch) => batches.push(batch),
    onStatus: (status) => statuses.push(status),
    onExpired,
    wait,
  });
  return { statuses, batches, onExpired, wait, close };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('openTrafficStream', () => {
  it('envoie le jeton, passe « en direct » à `ready` et rend chaque lot valide', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        sse(
          READY,
          `event: batch\ndata: ${JSON.stringify(BATCH)}\n\n`,
          'event: batch\ndata: {"faux":1}\n\n',
        ),
      )
      .mockImplementation(() => new Promise(() => undefined));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const stream = open(fetchImpl);

    await vi.waitFor(() => expect(stream.batches).toEqual([BATCH]));
    expect(stream.statuses.slice(0, 2)).toEqual(['connecting', 'live']);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(typeof url === 'string' ? url : '').toMatch(/\/api\/v1\/admin\/traffic\/stream$/);
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer jeton');
    stream.close();
  });

  it('fin normale du flux, après ses deux minutes : reconnexion immédiate, sans attente', async () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(120_000);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(sse(READY))
      .mockImplementation(() => new Promise(() => undefined));
    const stream = open(fetchImpl);

    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    expect(stream.wait).not.toHaveBeenCalled();
    expect(stream.statuses).toEqual(['connecting', 'live']);
    stream.close();
  });

  it('un flux fermé juste après `ready` est une panne : on attend avant de revenir', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(sse(READY))
      .mockImplementation(() => new Promise(() => undefined));
    const stream = open(fetchImpl);

    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    expect(stream.wait.mock.calls.map(([ms]) => ms)).toEqual([1000]);
    expect(stream.statuses).toEqual(['connecting', 'live', 'reconnecting']);
    stream.close();
  });

  it.each([
    [403, 'forbidden'],
    [404, 'disabled'],
  ] as const)('%i : s’arrête sur « %s », sans réessayer', async (status, expected) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    const stream = open(fetchImpl);

    await vi.waitFor(() => expect(stream.statuses.at(-1)).toBe(expected));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('401 : oublie la session (la coquille renvoie vers la connexion)', async () => {
    const stream = open(
      vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 })),
    );

    await vi.waitFor(() => expect(stream.statuses.at(-1)).toBe('expired'));
    expect(stream.onExpired).toHaveBeenCalledTimes(1);
  });

  it('coupure réseau : « reconnexion », puis nouvel essai après une attente croissante', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(sse(READY))
      .mockImplementation(() => new Promise(() => undefined));
    const stream = open(fetchImpl);

    await vi.waitFor(() => expect(stream.statuses).toContain('live'));
    expect(stream.statuses.slice(0, 4)).toEqual([
      'connecting',
      'reconnecting',
      'reconnecting',
      'live',
    ]);
    expect(stream.wait.mock.calls.map(([ms]) => ms).slice(0, 2)).toEqual([1000, 2000]);
    stream.close();
  });

  it('sans jeton, ne se connecte même pas', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const stream = open(fetchImpl, null);

    await vi.waitFor(() => expect(stream.statuses.at(-1)).toBe('expired'));
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
