import { type TrafficBatch } from '@carlys/api-contracts';
import { describe, expect, it } from 'vitest';
import { TrafficStats } from './traffic-stats';

const batch = (over: Partial<TrafficBatch> = {}): TrafficBatch => ({
  at: 0,
  windowMs: 250,
  counts: { http: 3, db: 5, cache: 2 },
  errors: { http: 1 },
  events: [
    {
      kind: 'http',
      ms: 10,
      ok: true,
      source: 'mobile',
      method: 'GET',
      route: '/api/v1/exercises',
      status: 200,
    },
    {
      kind: 'http',
      ms: 30,
      ok: false,
      source: 'admin',
      method: 'POST',
      route: '/api/v1/admin/users',
      status: 503,
    },
    { kind: 'db', ms: 1, ok: true },
  ],
  dropped: 2,
  ...over,
});

describe('TrafficStats', () => {
  it('somme les comptes EXACTS des lots sur la dernière minute, tous exemplaires confondus', () => {
    const stats = new TrafficStats();
    stats.add(batch(), 1_000);
    stats.add(batch(), 1_100);

    const snapshot = stats.snapshot(2_000);
    expect(snapshot.perMinute).toBe(6);
    expect(snapshot.failures).toBe(2);
    expect(snapshot.calls).toEqual({ db: 10, cache: 4 });
    expect(snapshot.median).toBe(20);
    expect(snapshot.routes).toEqual({ '/api/v1/exercises': 2, '/api/v1/admin/users': 2 });
  });

  it('le silence se compte depuis la dernière requête HTTP, pas depuis un lot de cache', () => {
    const stats = new TrafficStats();
    stats.add(batch(), 1_000);
    stats.add(batch({ counts: { cache: 4 }, errors: {}, events: [] }), 40_000);

    expect(stats.snapshot(41_000).lastHttpAt).toBe(1_000);
  });

  it('oublie ce qui a plus d’une minute', () => {
    const stats = new TrafficStats();
    stats.add(batch(), 0);
    stats.add(batch({ counts: { http: 1 }, errors: {} }), 50_000);

    expect(stats.snapshot(70_000).perMinute).toBe(1);
  });

  it('tient le fil des douze dernières requêtes, la plus récente d’abord', () => {
    const stats = new TrafficStats();
    for (let i = 0; i < 10; i++) stats.add(batch(), i);

    const { recent, lastHttpAt } = stats.snapshot(10);
    expect(recent).toHaveLength(12);
    expect(recent[0]).toMatchObject({
      method: 'POST',
      route: '/api/v1/admin/users',
      status: 503,
      source: 'admin',
    });
    expect(new Set(recent.map((r) => r.key)).size).toBe(12);
    expect(lastHttpAt).toBe(9);
  });

  it('sans rien reçu : des zéros et pas de médiane', () => {
    expect(new TrafficStats().snapshot(0)).toMatchObject({
      perMinute: 0,
      failures: 0,
      median: null,
      recent: [],
      lastHttpAt: null,
    });
  });
});
