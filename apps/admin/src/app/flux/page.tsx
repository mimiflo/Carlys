'use client';

import { useMemo, useRef, useState } from 'react';
import { AdminShell } from '@/components/admin-shell';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ErrorState } from '@/components/ui/states';
import { type TrafficStreamStatus } from '@/lib/traffic-stream';
import { type CityData } from './city/city-data';
import { routeModules } from './city/traffic-routes';
import plan from './city/ville.json';
import { FluxLegend, FluxFigures, FluxRecent } from './flux-panel';
import { FluxSelection, FluxTooltip } from './flux-overlays';
import { FluxScene, type FluxSceneHandle, type Hover } from './flux-scene';
import { reducedMotion } from './reduced-motion';
import { useTraffic } from './use-traffic';

const data = plan as CityData;

const STATUS: Record<
  TrafficStreamStatus,
  { label: string; tone: 'success' | 'warning' | 'neutral' | 'danger' }
> = {
  connecting: { label: 'Connexion…', tone: 'neutral' },
  live: { label: 'En direct', tone: 'success' },
  reconnecting: { label: 'Reconnexion…', tone: 'warning' },
  forbidden: { label: 'Accès refusé', tone: 'danger' },
  disabled: { label: 'Coupé ici', tone: 'neutral' },
  expired: { label: 'Session expirée', tone: 'danger' },
};

/**
 * Flux en direct (ADR 0018) : la ville Carlys, où chaque lumière est une
 * requête réelle de l'appli, de la console ou d'un service tiers. Le flux ne
 * porte que des motifs de route, des statuts et des durées.
 */
export default function FluxPage() {
  const scene = useRef<FluxSceneHandle>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const { status, snapshot, quiet } = useTraffic((batch) => {
    for (const event of batch.events) scene.current?.play(event, Math.random() * batch.windowMs);
  });
  const moduleOf = useMemo(() => routeModules(data.routes), []);
  const served = useMemo(() => {
    if (selected === null || !selected.startsWith('api:')) return null;
    return Object.entries(snapshot.routes).reduce(
      (sum, [route, count]) => sum + (moduleOf(route) === selected ? count : 0),
      0,
    );
  }, [selected, snapshot, moduleOf]);
  const blocked = status === 'forbidden' || status === 'disabled';

  return (
    <AdminShell
      title="Flux en direct"
      description="La ville Carlys, animée par ce qui passe vraiment dans l’appli."
      actions={<Badge status={STATUS[status]} live={status === 'live'} />}
    >
      {status === 'forbidden' && (
        <ErrorState>La permission traffic:read est requise pour voir le flux en direct.</ErrorState>
      )}
      {status === 'disabled' && (
        <Card className="p-5 text-sm">
          <p className="font-medium">Le flux en direct est coupé sur cet environnement.</p>
          <p className="mt-1 text-muted">
            Il n’est allumé que sur la recette (réglage LIVE_TRAFFIC_ENABLED de la configuration du
            serveur).
          </p>
        </Card>
      )}
      {!blocked && (
        <div className="flex flex-col gap-6">
          <FluxScene
            ref={scene}
            data={data}
            selected={selected}
            onSelect={setSelected}
            onHover={setHover}
          >
            <FluxTooltip data={data} hover={hover} />
            <FluxSelection
              data={data}
              selected={selected}
              served={served}
              onClose={() => setSelected(null)}
            />
          </FluxScene>
          <FluxFigures snapshot={snapshot} />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            <div className="lg:col-span-3">
              <FluxRecent snapshot={snapshot} quiet={quiet} />
            </div>
            <div className="lg:col-span-2">
              <FluxLegend snapshot={snapshot} reducedMotion={reducedMotion()} />
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
