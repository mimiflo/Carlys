import { type TrafficEvent, type TrafficKind } from '@carlys/api-contracts';
import { PLACES, type RoadKey } from './places';

/** Les couleurs de la légende : ce que voit l'administrateur, et ce que dit la page. */
export const TRAFFIC_COLORS = {
  request: '#7FD8FF',
  response: '#F4F0FB',
  refused: '#FFC857',
  failed: '#FF3B4E',
} as const;

/** Un appel de l'API vers un service suit le pont de ce service, à sa couleur. */
export const SERVICE_TRIPS: Record<
  Exclude<TrafficKind, 'http'>,
  { road: RoadKey; color: string }
> = {
  db: { road: 'api-postgres', color: PLACES.postgres.color },
  cache: { road: 'api-redis', color: '#FF8C69' },
  storage: { road: 'api-s3', color: PLACES.s3.color },
  llm: { road: 'api-llm', color: PLACES.llm.color },
  payment: { road: 'api-stripe', color: PLACES.stripe.color },
  push: { road: 'api-fcm', color: PLACES.fcm.color },
  email: { road: 'api-smtp', color: PLACES.smtp.color },
  food: { road: 'api-off', color: PLACES.off.color },
  identity: { road: 'api-sso', color: PLACES.sso.color },
};

export interface Leg {
  road: RoadKey;
  dir: 1 | -1;
  color: string;
}

/** Le trajet d'un évènement : l'aller, puis le retour (la réponse). */
export interface Trip {
  out: Leg[];
  back: Leg[];
  /** Module de l'API qui a servi la requête : sa tour s'illumine à l'arrivée. */
  module?: string;
  /** Une notification fait vibrer l'antenne. */
  wave?: boolean;
}

function responseColor(status: number | undefined, ok: boolean): string {
  if (!ok || (status !== undefined && status >= 500)) return TRAFFIC_COLORS.failed;
  if (status !== undefined && status >= 400) return TRAFFIC_COLORS.refused;
  return TRAFFIC_COLORS.response;
}

/**
 * Le chemin d'un évènement dans la ville. Une requête de l'appli passe la
 * porte Nginx puis entre dans la Cité API, et sa réponse refait le chemin en
 * sens inverse ; la console (et les pages publiques qu'elle sert) arrive par
 * son quartier ; un webhook arrive de la banque Stripe.
 */
export function tripOf(event: TrafficEvent, moduleOf: (route: string) => string | undefined): Trip {
  if (event.kind !== 'http') {
    const { road, color } = SERVICE_TRIPS[event.kind];
    const back =
      event.kind === 'email' || event.kind === 'push'
        ? []
        : [{ road, dir: -1 as const, color: event.ok ? color : TRAFFIC_COLORS.failed }];
    const out: Leg[] = [
      { road, dir: 1, color: event.ok || back.length > 0 ? color : TRAFFIC_COLORS.failed },
    ];
    if (event.kind === 'push') out.push({ road: 'fcm-mobile', dir: 1, color });
    return { out, back, wave: event.kind === 'push' };
  }
  const answer = responseColor(event.status, event.ok);
  const owner = event.route === undefined ? undefined : moduleOf(event.route);
  if (event.source === 'webhook') {
    return {
      out: [{ road: 'api-stripe', dir: -1, color: PLACES.stripe.color }],
      back: [{ road: 'api-stripe', dir: 1, color: answer }],
      module: owner,
    };
  }
  const entry: RoadKey =
    event.source === 'admin' || event.source === 'web' ? 'admin-nginx' : 'mobile-nginx';
  return {
    out: [
      { road: entry, dir: 1, color: TRAFFIC_COLORS.request },
      { road: 'nginx-api', dir: 1, color: TRAFFIC_COLORS.request },
    ],
    back: [
      { road: 'nginx-api', dir: -1, color: answer },
      { road: entry, dir: -1, color: answer },
    ],
    module: owner,
  };
}

const API_PREFIX = '/api/v1/';

/**
 * Le module de l'API qui sert une route, d'après les préfixes de ses
 * contrôleurs (`scripts/ville_du_code.py`) : le plus long qui correspond.
 */
export function routeModules(
  prefixes: Readonly<Record<string, string>>,
): (route: string) => string | undefined {
  const sorted = Object.entries(prefixes).sort(([a], [b]) => b.length - a.length);
  return (route) => {
    if (!route.startsWith(API_PREFIX)) return undefined;
    const path = route.slice(API_PREFIX.length);
    return sorted.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1];
  };
}
