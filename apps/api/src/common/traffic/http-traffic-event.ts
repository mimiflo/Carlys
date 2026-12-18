import {
  TRAFFIC_METHODS,
  type TrafficEvent,
  type TrafficMethod,
  type TrafficSource,
} from '@carlys/api-contracts';
import { type Request } from 'express';

const VERSIONED_API = '/api/v1/';
const ADMIN_ROUTES = '/api/v1/admin/';
const WEBHOOK_ROUTES = '/api/v1/webhooks/';
/** Le flux lui-même : il dure deux minutes, il fausserait la médiane et le fil. */
const TRAFFIC_STREAM = '/api/v1/admin/traffic/stream';

/**
 * L'évènement « requête entrante » du flux en direct, ou `undefined` pour ce
 * qui n'est pas du trafic : sondes de santé, collecte Prometheus et routes
 * internes des workers du coach vivent hors de `/api/v1/`, et le flux en
 * direct ne se montre pas lui-même.
 *
 * [route] est le MOTIF déjà calculé pour les métriques (`routeLabel`) : jamais
 * le chemin réel, qui porterait des identifiants. [unmatched] est le libellé
 * unique d'une requête qu'aucune route n'a servie (un robot qui balaie) : elle
 * est du trafic, et son refus se voit.
 */
export function httpTrafficEvent(
  request: Request,
  route: string,
  unmatched: string,
  status: number,
  ms: number,
): TrafficEvent | undefined {
  if ((route !== unmatched && !route.startsWith(VERSIONED_API)) || route === TRAFFIC_STREAM) {
    return undefined;
  }
  return {
    kind: 'http',
    ms,
    ok: status < 500,
    source: sourceOf(request, route),
    method: methodOf(request.method),
    route,
    status,
  };
}

/**
 * D'où vient la requête. La route d'abord : la console et les webhooks ont
 * les leurs. Puis l'en-tête `Origin`, qu'un navigateur pose sur un appel
 * d'une autre origine et que l'appli mobile n'envoie pas.
 */
function sourceOf(request: Request, route: string): TrafficSource {
  if (route.startsWith(ADMIN_ROUTES)) {
    return 'admin';
  }
  if (route.startsWith(WEBHOOK_ROUTES)) {
    return 'webhook';
  }
  return request.headers.origin === undefined ? 'mobile' : 'web';
}

function methodOf(method: string): TrafficMethod {
  return (TRAFFIC_METHODS as readonly string[]).includes(method)
    ? (method as TrafficMethod)
    : 'OTHER';
}
