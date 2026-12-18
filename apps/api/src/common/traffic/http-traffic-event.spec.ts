import { type Request } from 'express';
import { httpTrafficEvent } from './http-traffic-event';

const UNMATCHED = '(inconnue)';
const request = (headers: Record<string, string> = {}, method = 'GET'): Request =>
  ({ method, headers }) as unknown as Request;

describe('httpTrafficEvent', () => {
  it("décrit une requête de l'appli : motif de route, statut, durée — rien d'autre", () => {
    expect(
      httpTrafficEvent(request(), '/api/v1/workout-sessions/:id', UNMATCHED, 200, 31.5),
    ).toEqual({
      kind: 'http',
      ms: 31.5,
      ok: true,
      source: 'mobile',
      method: 'GET',
      route: '/api/v1/workout-sessions/:id',
      status: 200,
    });
  });

  it.each([
    ['/api/v1/admin/users/:id', {}, 'admin'],
    ['/api/v1/webhooks/stripe', { origin: 'https://stripe.test' }, 'webhook'],
    ['/api/v1/auth/password-reset', { origin: 'https://app.carlys.test' }, 'web'],
    ['/api/v1/exercises', {}, 'mobile'],
  ])('%s (en-têtes %j) vient de « %s »', (route, headers, source) => {
    expect(httpTrafficEvent(request(headers), route, UNMATCHED, 200, 1)?.source).toBe(source);
  });

  it("une 5xx est un échec, une 4xx une réponse (refusée, mais l'API a tenu)", () => {
    expect(httpTrafficEvent(request(), '/api/v1/coach', UNMATCHED, 503, 1)?.ok).toBe(false);
    expect(httpTrafficEvent(request(), '/api/v1/coach', UNMATCHED, 401, 1)?.ok).toBe(true);
  });

  it("écarte sondes, métriques et routes internes : ce n'est pas du trafic", () => {
    for (const route of ['/health/ready', '/metrics', '/api/internal/ai/health']) {
      expect(httpTrafficEvent(request(), route, UNMATCHED, 200, 1)).toBeUndefined();
    }
  });

  it('ne montre pas le flux lui-même : il dure deux minutes', () => {
    expect(
      httpTrafficEvent(request(), '/api/v1/admin/traffic/stream', UNMATCHED, 200, 120_000),
    ).toBeUndefined();
  });

  it('range une méthode exotique sous OTHER : elle ne rend pas le lot illisible', () => {
    expect(httpTrafficEvent(request({}, 'UNSUBSCRIBE'), UNMATCHED, UNMATCHED, 404, 1)?.method).toBe(
      'OTHER',
    );
    expect(
      httpTrafficEvent(request({}, 'PATCH'), '/api/v1/users/me', UNMATCHED, 200, 1)?.method,
    ).toBe('PATCH');
  });

  it("garde une requête qu'aucune route n'a servie, sous son libellé unique", () => {
    expect(httpTrafficEvent(request(), UNMATCHED, UNMATCHED, 404, 1)?.route).toBe(UNMATCHED);
  });
});
