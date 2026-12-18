import {
  TRAFFIC_KINDS,
  type TrafficBatch,
  type TrafficEvent,
  type TrafficKind,
} from '@carlys/api-contracts';

/** Évènements DÉTAILLÉS par lot, au plus : la ville n'en montre pas davantage. */
export const MAX_EVENTS_PER_BATCH = 40;
/** Par genre : une rafale de requêtes SQL ne doit pas masquer la requête HTTP qui l'a causée. */
export const MAX_EVENTS_PER_KIND = 12;
const MAX_ROUTE_LENGTH = 200;

type Counts = Partial<Record<TrafficKind, number>>;

/**
 * Ce qu'un exemplaire de l'API a vu depuis le dernier lot. Les COMPTES sont
 * exacts ; les évènements détaillés sont un échantillon borné, et `dropped`
 * dit combien n'y figurent pas.
 *
 * Chaque évènement est RECOPIÉ champ par champ : un point de mesure qui
 * ajouterait un identifiant par mégarde ne le ferait pas sortir.
 */
export class TrafficWindow {
  private counts: Counts = {};
  private errors: Counts = {};
  private perKind: Counts = {};
  private events: TrafficEvent[] = [];
  private dropped = 0;

  constructor(private openedAt: number) {}

  add(event: TrafficEvent): void {
    const { kind } = event;
    if (!TRAFFIC_KINDS.includes(kind)) {
      return;
    }
    this.counts[kind] = (this.counts[kind] ?? 0) + 1;
    if (!event.ok) {
      this.errors[kind] = (this.errors[kind] ?? 0) + 1;
    }
    const kept = this.perKind[kind] ?? 0;
    if (this.events.length >= MAX_EVENTS_PER_BATCH || kept >= MAX_EVENTS_PER_KIND) {
      this.dropped += 1;
      return;
    }
    this.perKind[kind] = kept + 1;
    this.events.push(copy(event));
  }

  /** Le lot de la fenêtre écoulée, ou `undefined` si rien n'est passé. */
  drain(now: number): TrafficBatch | undefined {
    const openedAt = this.openedAt;
    this.openedAt = now;
    if (Object.keys(this.counts).length === 0) {
      return undefined;
    }
    const batch: TrafficBatch = {
      at: now,
      windowMs: Math.max(1, Math.round(now - openedAt)),
      counts: this.counts,
      errors: this.errors,
      events: this.events,
      dropped: this.dropped,
    };
    this.counts = {};
    this.errors = {};
    this.perKind = {};
    this.events = [];
    this.dropped = 0;
    return batch;
  }
}

function copy(event: TrafficEvent): TrafficEvent {
  const ms = Math.round(event.ms * 10) / 10;
  if (event.kind !== 'http') {
    return { kind: event.kind, ms, ok: event.ok };
  }
  return {
    kind: 'http',
    ms,
    ok: event.ok,
    source: event.source,
    method: event.method,
    route: event.route?.slice(0, MAX_ROUTE_LENGTH),
    status: event.status,
  };
}
