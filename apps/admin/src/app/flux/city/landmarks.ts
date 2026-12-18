import * as THREE from 'three';
import { type Ctx } from './base';
import { buildDock } from './landmarks-dock';
import { buildIslets } from './landmarks-islets';
import { type Materials } from './materials';
import { COL, type ServiceKey, Y } from './places';
import { mergeGroup } from './shapes';
import { type Beacon } from './towers';

/** Ce que les monuments laissent à la boucle et à l'ambiance. */
export interface Landmarks {
  services: Partial<Record<ServiceKey, THREE.Object3D>>;
  /** Projecteurs des monuments (ordinateur seulement), et leur intensité de référence. */
  lights: { l: THREE.PointLight; i: number }[];
  beamMats: THREE.MeshBasicMaterial[];
  postWall: THREE.MeshStandardMaterial;
}

export interface LandmarkKit {
  ctx: Ctx;
  mats: Materials;
  pickables: THREE.Object3D[];
  beacons: Beacon[];
  out: Landmarks;
  /** Pose un monument sur son îlot et le rend cliquable. */
  at(key: ServiceKey, obj: THREE.Object3D, dy?: number): THREE.Object3D;
  spot(hex: string, x: number, y: number, z: number, dist: number, i: number): void;
  tole(hex: number, rx?: number, ry?: number): THREE.MeshStandardMaterial;
  blinker(color: string, k: number, size: number): THREE.Sprite;
}

/** Les monuments des services : chacun dit ce qu'il est sans légende. */
export function buildLandmarks(
  ctx: Ctx,
  mats: Materials,
  pickables: THREE.Object3D[],
  beacons: Beacon[],
): Landmarks {
  const { PL, texOf, std, glowMat, scene } = ctx;
  const out: Landmarks = {
    services: {},
    lights: [],
    beamMats: [],
    postWall: new THREE.MeshStandardMaterial(),
  };
  const kit: LandmarkKit = {
    ctx,
    mats,
    pickables,
    beacons,
    out,
    at(key, obj, dy = 0) {
      const P = PL[key];
      obj.position.set(P.x, dy + Y.grass, P.z);
      ctx.add(obj);
      obj.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.userData.svc = key;
          pickables.push(o);
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      out.services[key] = obj;
      return obj;
    },
    spot(hex, x, y, z, dist, i) {
      if (ctx.small) return;
      const l = new THREE.PointLight(hex, 0, dist, 2);
      l.position.set(x, y, z);
      scene.add(l);
      out.lights.push({ l, i });
    },
    tole: (hex, rx = 1, ry = 1) =>
      std(
        `tole${hex}${rx}${ry}`,
        () =>
          new THREE.MeshStandardMaterial({
            map: texOf('tole', { rx, ry }),
            normalMap: texOf('tole_normal', { srgb: false, rx, ry }),
            color: hex,
            roughness: 0.48,
            metalness: 0.55,
          }),
      ),
    blinker(color, k, size) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: ctx.glowTex,
          color: new THREE.Color(color).multiplyScalar(k),
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
          fog: false,
        }),
      );
      sp.scale.setScalar(size);
      return sp;
    },
  };
  const stone = new THREE.MeshStandardMaterial({
    map: texOf('roche', { rx: 1 / 40, ry: 1 / 40 }),
    normalMap: texOf('roche_normal', { srgb: false, rx: 1 / 40, ry: 1 / 40 }),
    roughness: 0.85,
    color: 0xe8e2f4,
  });

  // Porte Nginx : deux tours crénelées et une herse lumineuse.
  {
    const g = new THREE.Group();
    for (const dz of [-24, 24]) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(10, 11.5, 50, 20), stone);
      t.position.set(0, 25, dz);
      g.add(t);
      for (let k = 0; k < 8; k++) {
        const cr = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), stone);
        const a = (k / 8) * Math.PI * 2;
        cr.position.set(Math.cos(a) * 9.5, 52, dz + Math.sin(a) * 9.5);
        g.add(cr);
      }
      const fl = new THREE.Mesh(new THREE.ConeGeometry(4, 7, 4), glowMat(COL.nginx, 1.4));
      fl.position.set(0, 57, dz);
      g.add(fl);
    }
    const arch = new THREE.Mesh(new THREE.BoxGeometry(14, 10, 36), stone);
    arch.position.set(0, 41, 0);
    g.add(arch);
    const gate = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 30),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(COL.nginx).multiplyScalar(1.6),
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    gate.rotation.y = Math.PI / 2;
    gate.position.set(0, 19, 0);
    g.add(gate);
    if (ctx.portrait) g.rotation.y = Math.PI / 2;
    kit.at('nginx', mergeGroup(g), 1.2);
    kit.spot('#7FD8FF', PL.nginx.x + 20, Y.grass + 34, PL.nginx.z + 26, 150, 2.4);
  }

  buildDock(kit);
  buildLighthouse(kit);
  buildIslets(kit);
  return out;
}

/** IA du coach : le phare et son faisceau tournant. */
function buildLighthouse(kit: LandmarkKit): void {
  const { ctx, mats } = kit;
  const { PL, glowMat, std } = ctx;
  const g = new THREE.Group();
  const stripes = ctx.canvasTex(64, 256, (x, w, h) => {
    for (let i = 0; i < 8; i++) {
      x.fillStyle = i % 2 ? '#ece6f6' : '#7a45d1';
      x.fillRect(0, (i * h) / 8, w, h / 8);
    }
  });
  const parts: [THREE.BufferGeometry, THREE.Material, [number, number, number]][] = [
    [
      new THREE.CylinderGeometry(6.5, 10, 58, 24),
      new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.55 }),
      [0, 29, 0],
    ],
    [new THREE.CylinderGeometry(10, 10, 2, 24), mats.M.metalDark, [0, 59, 0]],
    [new THREE.CylinderGeometry(5.5, 5.5, 8, 16), glowMat('#E3C8FF', 2.6), [0, 64, 0]],
    [new THREE.ConeGeometry(7.5, 8, 16), mats.M.metalDark, [0, 72, 0]],
    [
      new THREE.BoxGeometry(18, 10, 14),
      std('keeper', () => new THREE.MeshStandardMaterial({ color: 0xe9e2f2, roughness: 0.8 })),
      [16, 5, 6],
    ],
  ];
  for (const [geo, mat, [x, y, z]] of parts) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    g.add(m);
  }
  kit.at('llm', mergeGroup(g), 1.2);
  kit.spot('#C58BFF', PL.llm.x, Y.grass + 66, PL.llm.z, 220, 3.2);
  const beamG = new THREE.Group();
  beamG.position.set(PL.llm.x, Y.grass + 65, PL.llm.z);
  for (const s of [1, -1]) {
    const bm = new THREE.MeshBasicMaterial({
      map: ctx.beamTex,
      color: new THREE.Color('#C58BFF').multiplyScalar(1.4),
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(18, 150, 24, 1, true), bm);
    kit.out.beamMats.push(bm);
    cone.rotation.z = (s * Math.PI) / 2;
    cone.position.x = -s * 75;
    beamG.add(cone);
  }
  ctx.add(beamG);
  kit.beacons.push({ kind: 'beam', grp: beamG });
}
