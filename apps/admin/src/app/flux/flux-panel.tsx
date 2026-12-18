'use client';

import { Card, Section } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/states';
import { SERVICE_TRIPS, TRAFFIC_COLORS } from './city/traffic-routes';
import { type RecentRequest, type TrafficSnapshot } from './traffic-stats';

const NUMBER = new Intl.NumberFormat('fr-FR');
const MS = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

/** Les appels aux services, dans l'ordre des ponts de la ville, à la couleur de leurs paquets. */
const SERVICES: ReadonlyArray<{ kind: keyof typeof SERVICE_TRIPS; label: string }> = [
  { kind: 'db', label: 'PostgreSQL' },
  { kind: 'cache', label: 'Redis' },
  { kind: 'storage', label: 'Stockage S3' },
  { kind: 'llm', label: 'IA du coach' },
  { kind: 'payment', label: 'Stripe' },
  { kind: 'push', label: 'Notifications' },
  { kind: 'email', label: 'E-mails' },
  { kind: 'food', label: 'Open Food Facts' },
  { kind: 'identity', label: 'Google et Apple' },
];

const LEGEND = [
  { color: TRAFFIC_COLORS.request, label: 'Requête' },
  { color: TRAFFIC_COLORS.response, label: 'Réponse' },
  { color: TRAFFIC_COLORS.refused, label: 'Refus (4xx)' },
  { color: TRAFFIC_COLORS.failed, label: 'Panne (5xx)' },
] as const;

const SOURCE: Record<RecentRequest['source'], string> = {
  mobile: 'appli',
  admin: 'console',
  web: 'page web',
  webhook: 'webhook',
};

function statusTone(status: number): string {
  if (status >= 500) return 'text-danger-ink';
  if (status >= 400) return 'text-foreground';
  return 'text-muted';
}

function Figure({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card className="p-4">
      <p className="text-sm font-medium text-muted">{label}</p>
      <p className="mt-2 tabular-nums text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-1 text-xs text-muted">{hint}</p>
    </Card>
  );
}

/** Les chiffres de la dernière minute, tous exemplaires de l'API confondus. */
export function FluxFigures({ snapshot }: { snapshot: TrafficSnapshot }) {
  const calls = SERVICES.reduce((sum, { kind }) => sum + (snapshot.calls[kind] ?? 0), 0);
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Figure
        label="Requêtes"
        value={NUMBER.format(snapshot.perMinute)}
        hint="sur la dernière minute"
      />
      <Figure
        label="Pannes (5xx)"
        value={NUMBER.format(snapshot.failures)}
        hint={snapshot.perMinute === 0 ? 'aucune requête' : 'réponses en erreur serveur'}
      />
      <Figure
        label="Temps médian"
        value={snapshot.median === null ? '—' : `${MS.format(snapshot.median)} ms`}
        hint="des requêtes échantillonnées"
      />
      <Figure
        label="Appels aux services"
        value={NUMBER.format(calls)}
        hint="base, cache, IA, paiements…"
      />
    </div>
  );
}

/** La légende des lumières, et la part de chaque service dans la dernière minute. */
export function FluxLegend({
  snapshot,
  reducedMotion,
}: {
  snapshot: TrafficSnapshot;
  reducedMotion: boolean;
}) {
  return (
    <Section
      title="Ce qui circule"
      description="Une lumière par évènement réel, à la couleur de son pont."
    >
      <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        {LEGEND.map(({ color, label }) => (
          <li key={label} className="flex items-center gap-2">
            <span
              aria-hidden
              className="h-2.5 w-2.5 rounded-full ring-1 ring-foreground/20"
              style={{ background: color }}
            />
            {label}
          </li>
        ))}
      </ul>
      <ul className="mt-4 grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
        {SERVICES.map(({ kind, label }) => (
          <li
            key={kind}
            className="flex items-center justify-between gap-3 rounded-lg px-2 py-1 hover:bg-foreground/4"
          >
            <span className="flex items-center gap-2">
              <span
                aria-hidden
                className="h-2.5 w-2.5 rounded-full"
                style={{ background: SERVICE_TRIPS[kind].color }}
              />
              {label}
            </span>
            <span className="tabular-nums text-muted">
              {NUMBER.format(snapshot.calls[kind] ?? 0)}
            </span>
          </li>
        ))}
      </ul>
      {reducedMotion && (
        <p className="mt-4 text-xs text-muted">
          Animations réduites : la ville reste immobile, les tours s’allument quand elles servent
          une requête.
        </p>
      )}
    </Section>
  );
}

/** Le fil des dernières requêtes : motif de route, statut, durée — jamais qui les a faites. */
export function FluxRecent({ snapshot, quiet }: { snapshot: TrafficSnapshot; quiet: boolean }) {
  return (
    <Section title="Dernières requêtes" description="Un échantillon, la plus récente en haut.">
      {quiet && snapshot.recent.length > 0 && (
        <p role="status" className="mb-3 text-sm text-muted">
          Aucune requête depuis 30 secondes : la ville attend.
        </p>
      )}
      {snapshot.recent.length === 0 ? (
        <EmptyState>
          {quiet
            ? 'Aucune requête depuis 30 secondes : la ville attend.'
            : 'Les premières requêtes arrivent…'}
        </EmptyState>
      ) : (
        <ol
          aria-label="Dernières requêtes"
          className="flex flex-col divide-y divide-border text-sm"
        >
          {snapshot.recent.map((request) => (
            <li key={request.key} className="flex items-center gap-3 py-2">
              <span className="w-14 shrink-0 font-mono text-xs font-semibold text-muted">
                {request.method}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs" title={request.route}>
                {request.route}
              </span>
              <span className="hidden w-16 shrink-0 text-right text-xs text-muted sm:inline">
                {SOURCE[request.source]}
              </span>
              <span
                className={`w-10 shrink-0 text-right tabular-nums font-medium ${statusTone(request.status)}`}
              >
                {request.status}
              </span>
              <span className="w-16 shrink-0 text-right tabular-nums text-xs text-muted">
                {MS.format(request.ms)} ms
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
