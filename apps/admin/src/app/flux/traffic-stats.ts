import { type TrafficBatch, type TrafficKind, type TrafficSource } from '@carlys/api-contracts';

/** Une requête du fil « Dernières requêtes ». */
export interface RecentRequest {
  key: number;
  method: string;
  route: string;
  status: number;
  ms: number;
  source: TrafficSource;
}

export interface TrafficSnapshot {
  /** Requêtes HTTP sur la dernière minute (compte exact, tous exemplaires). */
  perMinute: number;
  /** Réponses en panne (5xx) sur la dernière minute (compte exact). */
  failures: number;
  /** Appels de l'API à ses services sur la dernière minute, par genre (comptes exacts). */
  calls: Partial<Record<TrafficKind, number>>;
  /** Temps de réponse médian, en ms, sur l'échantillon de la dernière minute. */
  median: number | null;
  /** Requêtes vues par motif de route sur la dernière minute (échantillon). */
  routes: Record<string, number>;
  /** Dernières requêtes, la plus récente d'abord. */
  recent: RecentRequest[];
  /** Instant de la dernière requête HTTP vue (lots de base ou de cache exclus), ou `null`. */
  lastHttpAt: number | null;
}

const WINDOW_MS = 60_000;
const RECENT = 12;

/**
 * Les chiffres du panneau, tenus sur une minute glissante. Les comptes sont
 * exacts (ceux des lots) ; la médiane et le fil viennent de l'échantillon.
 */
export class TrafficStats {
  private batches: { at: number; batch: TrafficBatch }[] = [];
  private recent: RecentRequest[] = [];
  private lastHttpAt: number | null = null;
  private serial = 0;

  add(batch: TrafficBatch, now: number): void {
    this.batches.push({ at: now, batch });
    if ((batch.counts.http ?? 0) > 0) this.lastHttpAt = now;
    for (const event of batch.events) {
      if (event.kind !== 'http' || event.route === undefined) continue;
      this.serial += 1;
      this.recent.unshift({
        key: this.serial,
        method: event.method ?? 'GET',
        route: event.route,
        status: event.status ?? 0,
        ms: event.ms,
        source: event.source ?? 'mobile',
      });
    }
    this.recent.length = Math.min(this.recent.length, RECENT);
  }

  snapshot(now: number): TrafficSnapshot {
    this.batches = this.batches.filter(({ at }) => now - at <= WINDOW_MS);
    let perMinute = 0;
    let failures = 0;
    const calls: Partial<Record<TrafficKind, number>> = {};
    const durations: number[] = [];
    const routes: Record<string, number> = {};
    for (const { batch } of this.batches) {
      perMinute += batch.counts.http ?? 0;
      failures += batch.errors.http ?? 0;
      for (const [kind, count] of Object.entries(batch.counts) as [TrafficKind, number][]) {
        if (kind !== 'http') calls[kind] = (calls[kind] ?? 0) + count;
      }
      for (const event of batch.events) {
        if (event.kind !== 'http') continue;
        durations.push(event.ms);
        if (event.route !== undefined) routes[event.route] = (routes[event.route] ?? 0) + 1;
      }
    }
    return {
      perMinute,
      failures,
      calls,
      median: median(durations),
      routes,
      recent: [...this.recent],
      lastHttpAt: this.lastHttpAt,
    };
  }
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? hi : ((sorted[mid - 1] ?? hi) + hi) / 2;
}
