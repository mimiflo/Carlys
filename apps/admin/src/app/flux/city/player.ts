import { type TrafficEvent } from '@carlys/api-contracts';
import { type Packets } from './packets';
import { type Building } from './towers';
import { type Leg, tripOf } from './traffic-routes';

/** Vitesse d'un paquet, en unités de la ville par seconde (un pont en une seconde environ). */
const PACKET_SPEED = 200;
/** Durée de l'embrasement d'une couronne. */
const PULSE_MS = 900;
/** Un onglet resté caché accumulerait des minutes de trafic : on n'en garde que la fin. */
const MAX_QUEUE = 400;

/**
 * Rejoue les évènements réels : chacun à son instant dans la fenêtre de son
 * lot (pas en rafale), pont après pont, et la tour du module qui a servi la
 * requête s'embrase à l'arrivée. Animations réduites : seules les tours
 * s'allument.
 */
export function createPlayer(
  packets: Packets,
  waves: { emit: () => void; update: (dt: number) => void },
  buildings: Map<string, Building>,
  moduleOf: (route: string) => string | undefined,
) {
  const queue: { at: number; event: TrafficEvent }[] = [];
  const pulses = new Set<string>();

  const runLegs = (legs: Leg[], i: number, done?: () => void) => {
    const leg = legs[i];
    if (leg === undefined) {
      done?.();
      return;
    }
    const speed = PACKET_SPEED * (0.85 + Math.random() * 0.3);
    packets.spawn(leg.road, leg.dir, leg.color, speed, false, () => runLegs(legs, i + 1, done));
  };
  const pulse = (id: string | undefined) => {
    if (id === undefined) return;
    const b = buildings.get(id);
    if (b === undefined) return;
    b.hitAt = performance.now();
    pulses.add(id);
  };
  const start = (event: TrafficEvent, reduce: boolean) => {
    const trip = tripOf(event, moduleOf);
    if (reduce) {
      pulse(trip.module);
      return;
    }
    runLegs(trip.out, 0, () => {
      pulse(trip.module);
      if (trip.wave) waves.emit();
      runLegs(trip.back, 0);
    });
  };

  return {
    play(event: TrafficEvent, delayMs: number) {
      if (queue.length >= MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE + 1);
      queue.push({ at: performance.now() + delayMs, event });
    },
    /** Un pas de la boucle : départs dus, paquets, ondes, couronnes. */
    update(now: number, dt: number, reduce: boolean, selected: string | null) {
      queue.sort((a, b) => a.at - b.at);
      while (queue.length > 0 && (queue[0]?.at ?? Infinity) <= now) {
        const next = queue.shift();
        if (next !== undefined) start(next.event, reduce);
      }
      if (!reduce) {
        packets.update(dt);
        waves.update(dt);
      }
      for (const id of pulses) {
        const b = buildings.get(id);
        if (b === undefined) continue;
        const age = now - b.hitAt;
        const on = selected === null || b.mat.emissiveIntensity > b.emi * 0.5;
        const k = age >= PULSE_MS ? 0 : 1 - age / PULSE_MS;
        b.own.uCrown.value.copy(b.crown).multiplyScalar((on ? 1 : 0.25) * (1 + 2.2 * k));
        if (age >= PULSE_MS) pulses.delete(id);
      }
    },
    clear() {
      queue.length = 0;
      packets.clear();
    },
  };
}
