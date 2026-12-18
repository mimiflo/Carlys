import { type TrafficBatch } from '@carlys/api-contracts';
import { type Response } from 'express';
import { EventEmitter } from 'node:events';
import { type TrafficListener, type TrafficRelay } from '../../infrastructure/traffic-relay';
import { TRAFFIC_KEEPALIVE_MS, TRAFFIC_STREAM_LIFETIME_MS } from '../../traffic.constants';
import { AdminTrafficController } from './admin-traffic.controller';

/** Une réponse Express réduite à ce que l'émetteur SSE touche. */
class FakeResponse extends EventEmitter {
  chunks: string[] = [];
  headersSent = false;
  writableEnded = false;
  writableNeedDrain = false;
  destroyed = false;
  status = jest.fn(() => this);
  set = jest.fn(() => this);
  flushHeaders = jest.fn(() => {
    this.headersSent = true;
  });
  write = jest.fn((chunk: string) => {
    this.chunks.push(chunk);
    return true;
  });
  end = jest.fn(() => {
    this.writableEnded = true;
    this.emit('close');
  });
}

function setup(response = new FakeResponse()) {
  let listener: TrafficListener | undefined;
  let end: (() => void) | undefined;
  const close = jest.fn();
  const open = jest.fn((l: TrafficListener, e: () => void) => {
    listener = l;
    end = e;
    return close;
  });
  const relay = { open } as unknown as TrafficRelay;
  new AdminTrafficController(relay).stream(response as unknown as Response);
  return {
    response,
    close,
    open,
    send: (batch: TrafficBatch) => listener?.(batch),
    end: () => end?.(),
  };
}

describe('AdminTrafficController', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('annonce le flux, puis relaie chaque lot en évènement SSE', () => {
    const { response, send } = setup();
    const batch: TrafficBatch = {
      at: 1,
      windowMs: 250,
      counts: { db: 3 },
      errors: {},
      events: [],
      dropped: 0,
    };

    send(batch);

    expect(response.chunks).toEqual([
      'event: ready\ndata: {}\n\n',
      `event: batch\ndata: ${JSON.stringify(batch)}\n\n`,
    ]);
  });

  it('bat toutes les 15 s, puis ferme le flux à son terme et libère tout', () => {
    const { response, close } = setup();

    jest.advanceTimersByTime(TRAFFIC_KEEPALIVE_MS);
    expect(response.chunks.at(-1)).toBe(': ping\n\n');

    jest.advanceTimersByTime(TRAFFIC_STREAM_LIFETIME_MS);
    expect(response.end).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('la console partie pendant les gardes : rien ne s’ouvre, rien ne reste', () => {
    const gone = new FakeResponse();
    gone.destroyed = true;
    const { open } = setup(gone);

    expect(open).not.toHaveBeenCalled();
    expect(gone.chunks).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('un lecteur trop lent perd des lots au lieu de faire grossir la mémoire', () => {
    const { response, send } = setup();
    const batch: TrafficBatch = {
      at: 1,
      windowMs: 250,
      counts: { db: 1 },
      errors: {},
      events: [],
      dropped: 0,
    };

    response.writableNeedDrain = true;
    send(batch);
    response.writableNeedDrain = false;
    send(batch);

    expect(response.chunks.filter((chunk) => chunk.startsWith('event: batch'))).toHaveLength(1);
  });

  it("l'arrêt de l'exemplaire ferme le flux", () => {
    const { response, end, close } = setup();

    end();

    expect(response.end).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('libère tout quand la console part avant le terme', () => {
    const { response, close } = setup();

    response.emit('close');

    expect(close).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});
