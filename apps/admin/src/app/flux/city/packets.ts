import * as THREE from 'three';
import { type Ctx } from './base';
import { type Road } from './bridges';
import { type RoadKey, Y } from './places';

/** Points de la traînée d'un paquet. */
const TRAIL = 14;
/** Au-delà, un nouveau paquet (et la suite de son trajet) est abandonné : la ville reste lisible et fluide sous la charge. */
export const MAX_PACKETS = 160;

interface Packet {
  road: Road;
  dir: 1 | -1;
  t: number;
  speed: number;
  mesh: THREE.Mesh;
  halo: THREE.Sprite;
  trail: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  onArrive?: () => void;
}

/**
 * Les paquets lumineux : une sphère, son halo et une traînée qui suivent un
 * pont d'un bout à l'autre, puis disparaissent. Les matériaux sont partagés
 * par couleur : le trafic réel en fait naître des dizaines par seconde.
 */
export function createPackets(ctx: Ctx, roads: Record<RoadKey, Road>) {
  const { world } = ctx;
  const packets: Packet[] = [];
  const geo = new THREE.SphereGeometry(2.4, 14, 10);
  const trailMat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const cores = new Map<string, THREE.MeshBasicMaterial>();
  const halos = new Map<string, THREE.SpriteMaterial>();
  const core = (color: string, big: boolean) => {
    const key = `${color}|${big}`;
    let m = cores.get(key);
    if (m === undefined) {
      m = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(big ? 5 : 3.5),
        toneMapped: false,
        fog: false,
      });
      cores.set(key, m);
    }
    return m;
  };
  const halo = (color: string) => {
    let m = halos.get(color);
    if (m === undefined) {
      m = new THREE.SpriteMaterial({
        map: ctx.glowTex,
        color: new THREE.Color(color).multiplyScalar(1.6),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      });
      halos.set(color, m);
    }
    return m;
  };

  const spawn = (
    key: RoadKey,
    dir: 1 | -1,
    color: string,
    speed: number,
    big: boolean,
    onArrive?: () => void,
  ) => {
    const road = roads[key];
    if (packets.length >= MAX_PACKETS) return false;
    const mesh = new THREE.Mesh(geo, core(color, big));
    mesh.scale.setScalar(big ? 1.7 : 1);
    const sprite = new THREE.Sprite(halo(color));
    sprite.scale.setScalar(big ? 34 : 18);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(TRAIL * 3), 3));
    const col = new THREE.Color(color);
    const tc = new Float32Array(TRAIL * 3);
    for (let i = 0; i < TRAIL; i++) {
      const f = Math.pow(1 - i / TRAIL, 1.6) * (big ? 3 : 2);
      tc[i * 3] = col.r * f;
      tc[i * 3 + 1] = col.g * f;
      tc[i * 3 + 2] = col.b * f;
    }
    tg.setAttribute('color', new THREE.Float32BufferAttribute(tc, 3));
    const trail = new THREE.Line(tg, trailMat);
    world.add(mesh, sprite, trail);
    packets.push({ road, dir, t: 0, speed: speed / road.len, mesh, halo: sprite, trail, onArrive });
    return true;
  };

  const kill = (p: Packet) => {
    world.remove(p.mesh, p.halo, p.trail);
    p.trail.geometry.dispose();
  };

  /** Avance chaque paquet de [dt] secondes ; un paquet arrivé prévient puis disparaît. */
  const update = (dt: number) => {
    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i];
      if (p === undefined) continue;
      p.t += p.speed * dt;
      if (p.t >= 1) {
        p.onArrive?.();
        kill(p);
        packets.splice(i, 1);
        continue;
      }
      const u = p.dir > 0 ? p.t : 1 - p.t;
      const pos = p.road.curve.getPointAt(Math.min(1, Math.max(0, u)));
      p.mesh.position.set(pos.x, pos.y + 5, pos.z);
      p.halo.position.copy(p.mesh.position);
      const arr = p.trail.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let j = 0; j < TRAIL; j++) {
        const uj = Math.min(1, Math.max(0, u - p.dir * j * (10 / p.road.len)));
        const q = p.road.curve.getPointAt(uj);
        arr.setXYZ(j, q.x, q.y + 5, q.z);
      }
      arr.needsUpdate = true;
    }
  };

  const clear = () => {
    for (const p of packets) kill(p);
    packets.length = 0;
  };

  const dispose = () => {
    clear();
    geo.dispose();
    trailMat.dispose();
    for (const m of cores.values()) m.dispose();
    for (const m of halos.values()) m.dispose();
  };

  return { spawn, update, clear, dispose, count: () => packets.length };
}

export type Packets = ReturnType<typeof createPackets>;

/** Les ondes de l'antenne FCM, à chaque notification livrée. */
export function createWaves(ctx: Ctx) {
  const waves: { mesh: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>; t: number }[] = [];
  const geo = new THREE.TorusGeometry(1, 0.03, 6, 48);
  const emit = () => {
    if (waves.length > 6) return;
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#FF6FAE').multiplyScalar(2),
        transparent: true,
        toneMapped: false,
        depthWrite: false,
        fog: false,
      }),
    );
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(ctx.PL.fcm.x, Y.grass + 60, ctx.PL.fcm.z);
    ctx.world.add(mesh);
    waves.push({ mesh, t: 0 });
  };
  const update = (dt: number) => {
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i];
      if (w === undefined) continue;
      w.t += dt / 1.6;
      const s = 6 + w.t * 70;
      w.mesh.scale.set(s, s, s);
      w.mesh.material.opacity = Math.max(0, 0.8 * (1 - w.t));
      if (w.t >= 1) {
        ctx.world.remove(w.mesh);
        w.mesh.material.dispose();
        waves.splice(i, 1);
      }
    }
  };
  return { emit, update };
}
