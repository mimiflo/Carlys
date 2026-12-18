'use client';

import { type TrafficBatch } from '@carlys/api-contracts';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { adminToken } from '@/lib/admin-api';
import { openTrafficStream, type TrafficStreamStatus } from '@/lib/traffic-stream';
import { TrafficStats, type TrafficSnapshot } from './traffic-stats';

/** Sans requête depuis ce délai, le fil le dit. */
const QUIET_MS = 30_000;
/**
 * Onglet caché depuis ce délai : le flux se ferme, et le serveur cesse de
 * mesurer dix secondes après (personne ne regarde). Il se rouvre au retour.
 * Un onglet oublié ne fait donc pas tourner la mesure sans fin.
 */
export const HIDDEN_MS = 30_000;

/**
 * Le flux en direct côté page : état de la connexion, chiffres de la minute
 * (rafraîchis chaque seconde) et chaque lot reçu transmis à [onBatch] —
 * la ville le rejoue.
 */
export function useTraffic(onBatch: (batch: TrafficBatch) => void) {
  const [status, setStatus] = useState<TrafficStreamStatus>('connecting');
  const stats = useRef(new TrafficStats());
  const [snapshot, setSnapshot] = useState<TrafficSnapshot>(() => new TrafficStats().snapshot(0));
  const [now, setNow] = useState(() => Date.now());
  // Depuis quand la page écoute : sans aucune requête, le silence se compte de là.
  const [since] = useState(() => Date.now());
  const received = useEffectEvent((batch: TrafficBatch) => {
    stats.current.add(batch, Date.now());
    onBatch(batch);
  });

  useEffect(() => {
    let close: (() => void) | undefined;
    let hiding: ReturnType<typeof setTimeout> | undefined;
    const open = () => {
      close ??= openTrafficStream({
        token: adminToken.get,
        onExpired: adminToken.expire,
        onStatus: setStatus,
        onBatch: (batch) => received(batch),
      });
    };
    const pause = () => {
      close?.();
      close = undefined;
    };
    const visibility = () => {
      clearTimeout(hiding);
      if (document.hidden) hiding = setTimeout(pause, HIDDEN_MS);
      else open();
    };
    open();
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      clearTimeout(hiding);
      pause();
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      const at = Date.now();
      setNow(at);
      setSnapshot(stats.current.snapshot(at));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const quiet = status === 'live' && now - (snapshot.lastHttpAt ?? since) > QUIET_MS;
  return { status, snapshot, quiet };
}
