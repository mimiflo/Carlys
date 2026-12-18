'use client';

import { type CityData } from './city/city-data';
import { COL, QUARTIER, PLACES, ROLE, type ServiceKey } from './city/places';
import { type Hover } from './flux-scene';

const NUMBER = new Intl.NumberFormat('fr-FR');

interface Described {
  name: string;
  meta: string;
  color: string;
}

/** Ce qu'est une tour (un module) ou un monument (un service), en une ligne. */
export function describe(data: CityData, id: string): Described | null {
  if (id.startsWith('svc:')) {
    const key = id.slice(4) as ServiceKey;
    const P = PLACES[key];
    return { name: P.nom, meta: 'sub' in P ? P.sub : 'service', color: P.color };
  }
  const m = data.modules.find((module) => module.id === id);
  if (m === undefined) return null;
  return {
    name: m.nom,
    meta: `${QUARTIER[m.appli]} · ${NUMBER.format(m.lignes)} lignes`,
    color: COL[m.appli],
  };
}

/** L'infobulle qui suit le pointeur au-dessus de la ville. */
export function FluxTooltip({ data, hover }: { data: CityData; hover: Hover | null }) {
  const what = hover === null ? null : describe(data, hover.id);
  if (hover === null || what === null) return null;
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[calc(100%+12px)] rounded-lg bg-[#0e0b1a]/90 px-3 py-2 text-xs text-white shadow-lg"
      style={{ left: hover.x, top: hover.y }}
    >
      <p className="font-semibold">{what.name}</p>
      <p className="text-white/70">{what.meta}</p>
    </div>
  );
}

/** La fiche de la sélection : ce qu'est la tour ou le service, et ses liens. */
export function FluxSelection({
  data,
  selected,
  served,
  onClose,
}: {
  data: CityData;
  selected: string | null;
  /** Requêtes vues par ce module sur la dernière minute (échantillon), pour une tour de l'API. */
  served: number | null;
  onClose: () => void;
}) {
  if (selected === null) return null;
  const what = describe(data, selected);
  if (what === null) return null;
  const isService = selected.startsWith('svc:');
  const tower = isService ? undefined : data.modules.find((m) => m.id === selected);
  const links = data.liens.filter((l) => l.de === selected || l.vers === selected).length;
  return (
    <div className="animate-enter absolute top-3 right-3 z-10 w-72 rounded-xl bg-surface/95 p-4 text-sm shadow-lg backdrop-blur">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 font-semibold">
            <span
              aria-hidden
              className="h-2.5 w-2.5 rounded-full"
              style={{ background: what.color }}
            />
            {what.name}
          </p>
          <p className="mt-0.5 text-xs text-muted">{what.meta}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer la fiche"
          className="h-7 w-7 rounded-md text-muted hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-primary"
        >
          ×
        </button>
      </div>
      {isService ? (
        <p className="mt-3 text-muted">{ROLE[selected.slice(4) as ServiceKey]}</p>
      ) : (
        <>
          <p className="mt-3 text-muted">
            {NUMBER.format(tower?.fichiers ?? 0)} fichiers, {NUMBER.format(links)} liaisons avec
            d’autres modules. Les arcs blancs vont vers ce qu’il utilise, les dorés viennent de ce
            qui l’utilise.
          </p>
          {served !== null && (
            <p className="mt-2 font-medium">
              {NUMBER.format(served)} requête{served > 1 ? 's' : ''} vue{served > 1 ? 's' : ''} sur
              la dernière minute
            </p>
          )}
        </>
      )}
    </div>
  );
}
