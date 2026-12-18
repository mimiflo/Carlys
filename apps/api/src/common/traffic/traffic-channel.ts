import { type TrafficEvent, type TrafficKind } from '@carlys/api-contracts';
import { channel } from 'node:diagnostics_channel';

/**
 * Le canal interne du flux en direct (ADR 0018), de la bibliothèque standard.
 *
 * Les points de mesure (intergiciel HTTP, Redis, Prisma, e-mails, appels
 * sortants) y PUBLIENT ; seul le collecteur du module `traffic` s'y abonne,
 * et seulement pendant qu'une console regarde (`LIVE_TRAFFIC_ENABLED` vrai,
 * et un relais abonné aux lots). Sans abonné, publier ne coûte qu'un test de
 * `hasSubscribers` : personne ne regarde, personne ne paie.
 *
 * La référence est gardée au niveau du module : un canal sans abonné peut
 * sinon être ramassé, et son nom recréé ailleurs n'aurait plus d'abonnés.
 */
export const TRAFFIC_CHANNEL_NAME = 'carlys:trafic';
const trafficChannel = channel(TRAFFIC_CHANNEL_NAME);

/** Quelqu'un écoute-t-il ? Avant de CONSTRUIRE un évènement coûteux. */
export function trafficWatched(): boolean {
  return trafficChannel.hasSubscribers;
}

export function publishTraffic(event: TrafficEvent): void {
  if (trafficChannel.hasSubscribers) {
    trafficChannel.publish(event);
  }
}

/**
 * Chronomètre un appel de l'API vers un service (base comprise, par
 * l'extension de `prisma-traffic.ts`) et publie sa durée et son issue.
 * L'erreur éventuelle repart telle quelle ; [ok] juge une réponse reçue (un
 * `fetch` qui rend 503 a « répondu », mais a échoué).
 */
export async function tracked<T>(
  kind: TrafficKind,
  run: () => Promise<T>,
  ok: (value: T) => boolean = () => true,
): Promise<T> {
  if (!trafficChannel.hasSubscribers) {
    return run();
  }
  const startedAt = performance.now();
  try {
    const value = await run();
    publishTraffic({ kind, ms: performance.now() - startedAt, ok: ok(value) });
    return value;
  } catch (error) {
    publishTraffic({ kind, ms: performance.now() - startedAt, ok: false });
    throw error;
  }
}

/**
 * `fetch`, chronométré sous [kind] pour le flux en direct. Une réponse reçue
 * « réussit » si [ok] le dit (`response.ok` par défaut).
 */
export function trackedFetch(
  kind: TrafficKind,
  ok: (response: Response) => boolean = (response) => response.ok,
): typeof fetch {
  return (input, init) => tracked(kind, () => fetch(input, init), ok);
}
