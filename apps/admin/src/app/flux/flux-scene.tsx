'use client';

import { type TrafficEvent } from '@carlys/api-contracts';
import {
  type ReactNode,
  type Ref,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Segmented } from '@/components/ui/segmented';
import { autoAmbiance, type ChoixAmbiance, LIBELLE_AMBIANCE } from './city/ambiances';
// Type seul : la ville (et three.js) ne se charge que par l'import dynamique plus bas.
import type { City } from './city/city';
import { type CityData } from './city/city-data';
import { reducedMotion } from './reduced-motion';

export interface FluxSceneHandle {
  play(event: TrafficEvent, delayMs: number): void;
}

export interface Hover {
  id: string;
  x: number;
  y: number;
}

const CHOIX: ReadonlyArray<{ value: ChoixAmbiance; label: string }> = (
  ['auto', 'jour', 'soir', 'nuit'] as const
).map((value) => ({ value, label: LIBELLE_AMBIANCE[value] }));

const ZOOMS = [
  { label: 'Rapprocher', sign: '+', factor: 1.35 },
  { label: 'Éloigner', sign: '−', factor: 1 / 1.35 },
] as const;

/** Les fonds de scène, un par ambiance : le ciel derrière la ville. */
const STAGE: Record<'jour' | 'soir' | 'nuit', string> = {
  jour: 'linear-gradient(180deg, #5f91c6 0%, #2f659f 50%, #1c4573 100%)',
  soir: 'linear-gradient(180deg, #2a1d4f 0%, #5b3263 55%, #8e4f5d 100%)',
  nuit: 'linear-gradient(180deg, #05060f 0%, #0d1233 60%, #182457 100%)',
};

/**
 * La ville 3D : chargée à part (three.js ne pèse que sur cette page), elle
 * rejoue chaque évènement reçu. Sans WebGL, un message le dit ; le reste de
 * la page — chiffres et fil des requêtes — ne dépend pas d'elle.
 */
export function FluxScene({
  ref,
  data,
  selected,
  onSelect,
  onHover,
  children,
}: {
  ref: Ref<FluxSceneHandle>;
  data: CityData;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onHover: (hover: Hover | null) => void;
  /** Ce qui se pose sur la scène : infobulle, fiche de la sélection. */
  children?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const city = useRef<City | null>(null);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);
  const [choice, setChoice] = useState<ChoixAmbiance>('auto');
  const [ambiance, setAmbiance] = useState(() => autoAmbiance());
  const hovered = useEffectEvent((hit: Hover | null) => onHover(hit));
  const picked = useEffectEvent((id: string | null) => onSelect(id));
  // La ville naît après le chargement de three.js : elle prend alors la
  // lumière et la sélection DU MOMENT, pas celles de l'ouverture de la page.
  const current = useEffectEvent(() => ({ ambiance, selected }));

  useImperativeHandle(
    ref,
    () => ({ play: (event, delayMs) => city.current?.play(event, delayMs) }),
    [],
  );

  useEffect(() => {
    let disposed = false;
    const element = host.current;
    const surface = canvas.current;
    if (element === null || surface === null) return;
    import('./city/city')
      .then(({ createCity }) => {
        if (disposed) return;
        city.current = createCity({
          canvas: surface,
          host: element,
          data,
          ambiance: current().ambiance,
          reducedMotion: reducedMotion(),
          fontFamily: getComputedStyle(element).fontFamily,
          textureUrl: (name) => `/flux/${name}.jpg`,
          onProgress: setProgress,
          onHover: (hit) => hovered(hit),
          onSelect: (id) => picked(id),
        });
        city.current.select(current().selected);
      })
      .catch((error: unknown) => {
        console.warn('Flux en direct : la ville 3D ne peut pas s’afficher', error);
        setFailed(true);
      });
    const motion =
      typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    const onMotion = (event: MediaQueryListEvent) => city.current?.setReducedMotion(event.matches);
    motion?.addEventListener('change', onMotion);
    return () => {
      disposed = true;
      motion?.removeEventListener('change', onMotion);
      city.current?.dispose();
      city.current = null;
    };
  }, [data]);

  // En « Auto », la lumière suit l'heure : relue chaque minute.
  useEffect(() => {
    if (choice !== 'auto') return;
    const timer = setInterval(() => setAmbiance(autoAmbiance()), 60_000);
    return () => clearInterval(timer);
  }, [choice]);
  useEffect(() => city.current?.setAmbiance(ambiance), [ambiance]);
  useEffect(() => city.current?.select(selected), [selected]);

  return (
    <div
      ref={host}
      className="relative h-[min(68vh,720px)] min-h-90 overflow-hidden rounded-2xl border border-border"
      style={{ background: STAGE[ambiance] }}
    >
      <canvas
        ref={canvas}
        role="img"
        aria-label="La ville Carlys : chaque île est une partie de l’application, chaque pont un chemin de requête, chaque lumière une vraie requête."
        className="block h-full w-full"
      />
      {failed ? (
        <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white/85">
          Ce navigateur n’affiche pas la ville en 3D (WebGL indisponible). Les chiffres et le fil
          des requêtes, eux, restent en direct.
        </p>
      ) : (
        progress < 100 && (
          <div
            aria-live="polite"
            className="absolute inset-x-0 bottom-4 mx-auto w-48 text-center text-xs text-white/80"
          >
            <span>La ville se construit… {progress} %</span>
            <span className="mt-2 block h-1 overflow-hidden rounded-full bg-white/20">
              <span
                className="block h-full bg-white/80 transition-[width]"
                style={{ width: `${progress}%` }}
              />
            </span>
          </div>
        )
      )}
      <div className="absolute top-3 left-3 w-60 rounded-xl bg-surface/90 p-1 shadow-sm backdrop-blur">
        <Segmented
          legend="Lumière de la ville"
          name="ambiance"
          options={CHOIX}
          value={choice}
          onChange={(value) => {
            setChoice(value);
            setAmbiance(value === 'auto' ? autoAmbiance() : value);
          }}
        />
      </div>
      <div className="absolute right-3 bottom-3 flex flex-col overflow-hidden rounded-xl bg-surface/90 shadow-sm backdrop-blur">
        {ZOOMS.map(({ label, sign, factor }) => (
          <button
            key={label}
            type="button"
            aria-label={label}
            onClick={() => city.current?.zoom(factor)}
            className="h-9 w-9 text-lg font-medium text-foreground hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-primary"
          >
            {sign}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}
