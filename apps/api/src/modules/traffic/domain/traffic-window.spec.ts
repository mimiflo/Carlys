import { type TrafficEvent } from '@carlys/api-contracts';
import { MAX_EVENTS_PER_BATCH, MAX_EVENTS_PER_KIND, TrafficWindow } from './traffic-window';

const http = (over: Partial<TrafficEvent> = {}): TrafficEvent => ({
  kind: 'http',
  ms: 12.345,
  ok: true,
  source: 'mobile',
  method: 'GET',
  route: '/api/v1/exercises/:id',
  status: 200,
  ...over,
});

describe('TrafficWindow', () => {
  it('ne rend rien tant que rien ne passe', () => {
    const window = new TrafficWindow(1_000);
    expect(window.drain(1_250)).toBeUndefined();
  });

  it('compte chaque évènement, ses erreurs, et rend la durée de la fenêtre', () => {
    const window = new TrafficWindow(1_000);
    window.add(http());
    window.add(http({ ok: false, status: 503 }));
    window.add({ kind: 'db', ms: 1.2, ok: true });

    expect(window.drain(1_250)).toEqual({
      at: 1_250,
      windowMs: 250,
      counts: { http: 2, db: 1 },
      errors: { http: 1 },
      events: [
        http({ ms: 12.3 }),
        http({ ms: 12.3, ok: false, status: 503 }),
        { kind: 'db', ms: 1.2, ok: true },
      ],
      dropped: 0,
    });
  });

  it('repart de zéro après un lot', () => {
    const window = new TrafficWindow(1_000);
    window.add(http());
    window.drain(1_250);
    window.add({ kind: 'cache', ms: 0.4, ok: true });

    const next = window.drain(1_500);
    expect(next?.counts).toEqual({ cache: 1 });
    expect(next?.windowMs).toBe(250);
  });

  it('échantillonne : les comptes restent exacts, les détails sont bornés par genre et par lot', () => {
    const window = new TrafficWindow(0);
    for (let i = 0; i < 100; i += 1) window.add({ kind: 'db', ms: 1, ok: true });
    for (let i = 0; i < 100; i += 1) window.add(http());

    const batch = window.drain(250);
    expect(batch?.counts).toEqual({ db: 100, http: 100 });
    expect(batch?.events.filter((e) => e.kind === 'db')).toHaveLength(MAX_EVENTS_PER_KIND);
    expect(batch?.events.length).toBeLessThanOrEqual(MAX_EVENTS_PER_BATCH);
    expect(batch?.dropped).toBe(200 - (batch?.events.length ?? 0));
  });

  it("ne laisse passer que les champs du contrat, jamais ce qu'un point de mesure y aurait ajouté", () => {
    const window = new TrafficWindow(0);
    window.add({ ...http(), userId: 'u-1', path: '/api/v1/users/42' } as TrafficEvent);
    window.add({
      kind: 'cache',
      ms: 1,
      ok: true,
      route: '/fuite',
      key: 'session:42',
    } as TrafficEvent);

    const [entrante, cache] = window.drain(250)?.events ?? [];
    expect(entrante).toEqual(http({ ms: 12.3 }));
    expect(cache).toEqual({ kind: 'cache', ms: 1, ok: true });
  });

  it('écarte un évènement de genre inconnu sans le compter', () => {
    const window = new TrafficWindow(0);
    window.add({ kind: 'telepathie', ms: 1, ok: true } as unknown as TrafficEvent);
    expect(window.drain(250)).toBeUndefined();
  });
});
