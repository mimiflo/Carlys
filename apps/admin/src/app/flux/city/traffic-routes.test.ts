import { type TrafficEvent } from '@carlys/api-contracts';
import { describe, expect, it } from 'vitest';
import { PLACES } from './places';
import { routeModules, TRAFFIC_COLORS, tripOf } from './traffic-routes';

const moduleOf = routeModules({
  exercises: 'api:exercises',
  admin: 'api:admin',
  'admin/traffic': 'api:traffic',
  'nutrition/meal-scans': 'api:coach',
  nutrition: 'api:nutrition',
  webhooks: 'api:webhooks',
});
const http = (over: Partial<TrafficEvent>): TrafficEvent => ({
  kind: 'http',
  ms: 12,
  ok: true,
  method: 'GET',
  route: '/api/v1/exercises/:idOrSlug',
  status: 200,
  source: 'mobile',
  ...over,
});

describe('routeModules', () => {
  it('trouve le module par le plus long préfixe de contrôleur', () => {
    expect(moduleOf('/api/v1/exercises/:idOrSlug')).toBe('api:exercises');
    expect(moduleOf('/api/v1/admin/traffic/stream')).toBe('api:traffic');
    expect(moduleOf('/api/v1/admin/users/:id')).toBe('api:admin');
    expect(moduleOf('/api/v1/nutrition/meal-scans')).toBe('api:coach');
    expect(moduleOf('/api/v1/nutrition/foods')).toBe('api:nutrition');
  });

  it('ne confond pas un préfixe avec le début d’un autre mot, et ignore ce qui sort de /api/v1', () => {
    expect(moduleOf('/api/v1/exercisesx')).toBeUndefined();
    expect(moduleOf('(inconnue)')).toBeUndefined();
  });
});

describe('tripOf', () => {
  it("une requête de l'appli passe la porte, entre dans la Cité, et sa réponse revient", () => {
    expect(tripOf(http({}), moduleOf)).toEqual({
      out: [
        { road: 'mobile-nginx', dir: 1, color: TRAFFIC_COLORS.request },
        { road: 'nginx-api', dir: 1, color: TRAFFIC_COLORS.request },
      ],
      back: [
        { road: 'nginx-api', dir: -1, color: TRAFFIC_COLORS.response },
        { road: 'mobile-nginx', dir: -1, color: TRAFFIC_COLORS.response },
      ],
      module: 'api:exercises',
    });
  });

  it('la console et les pages web arrivent par le quartier Admin', () => {
    expect(
      tripOf(http({ source: 'admin', route: '/api/v1/admin/users/:id' }), moduleOf).out[0]?.road,
    ).toBe('admin-nginx');
    expect(tripOf(http({ source: 'web' }), moduleOf).out[0]?.road).toBe('admin-nginx');
  });

  it('la réponse dit le refus (4xx) ou la panne (5xx)', () => {
    expect(tripOf(http({ status: 401 }), moduleOf).back[0]?.color).toBe(TRAFFIC_COLORS.refused);
    expect(tripOf(http({ status: 503, ok: false }), moduleOf).back[0]?.color).toBe(
      TRAFFIC_COLORS.failed,
    );
  });

  it('un webhook arrive de la banque Stripe', () => {
    const trip = tripOf(
      http({ source: 'webhook', method: 'POST', route: '/api/v1/webhooks/stripe' }),
      moduleOf,
    );
    expect(trip.out).toEqual([{ road: 'api-stripe', dir: -1, color: PLACES.stripe.color }]);
    expect(trip.module).toBe('api:webhooks');
  });

  it('un appel à la base fait l’aller-retour sur le pont du port, rouge s’il échoue', () => {
    expect(tripOf({ kind: 'db', ms: 2, ok: true }, moduleOf)).toEqual({
      out: [{ road: 'api-postgres', dir: 1, color: PLACES.postgres.color }],
      back: [{ road: 'api-postgres', dir: -1, color: PLACES.postgres.color }],
      wave: false,
    });
    expect(tripOf({ kind: 'cache', ms: 2, ok: false }, moduleOf).back[0]?.color).toBe(
      TRAFFIC_COLORS.failed,
    );
  });

  it("une notification file jusqu'au téléphone et fait vibrer l'antenne ; un e-mail ne revient pas", () => {
    const push = tripOf({ kind: 'push', ms: 30, ok: true }, moduleOf);
    expect(push.out.map((leg) => leg.road)).toEqual(['api-fcm', 'fcm-mobile']);
    expect(push.back).toEqual([]);
    expect(push.wave).toBe(true);
    expect(tripOf({ kind: 'email', ms: 80, ok: false }, moduleOf)).toEqual({
      out: [{ road: 'api-smtp', dir: 1, color: TRAFFIC_COLORS.failed }],
      back: [],
      wave: false,
    });
  });
});
