import * as THREE from 'three';
import { type Ctx } from './base';
import { type CodeModule, type DistrictLayout } from './districts';
import { type FacadeUniforms, type Materials } from './materials';
import { APPLIS, type Appli, Y } from './places';
import {
  BAY,
  box,
  flat,
  gb,
  type RoofKind,
  roofUv,
  sides,
  toGeo,
  topQ,
  type UvFn,
} from './tower-geometry';

export interface Building {
  m: CodeModule;
  grp: THREE.Group;
  mat: THREE.MeshStandardMaterial;
  own: FacadeUniforms;
  rmat: THREE.MeshStandardMaterial;
  h: number;
  tint: THREE.Color;
  emi: number;
  crown: THREE.Color;
  top: THREE.Vector3;
  foot: THREE.Vector3;
  fw: number;
  fd: number;
  color: string;
  /** Les tours poussent à l'arrivée, l'une après l'autre. */
  delay: number;
  lab?: THREE.Sprite;
  /** Instant de la dernière requête servie : la couronne s'embrase puis retombe. */
  hitAt: number;
}

const HUE: Record<string, number> = { verre: 0.68, brique: 0.05, beton: 0.95, pierre: 0.6 };

export type Beacon =
  { kind: 'blink'; sp: THREE.Sprite; ph: number } | { kind: 'beam'; grp: THREE.Group };

function roofKind(app: Appli, i: number, rnd: () => number): RoofKind {
  if (app === 'api') return i === 0 ? 'helipad' : rnd() < 0.62 ? 'solaire' : 'gravier';
  if (app === 'mobile') return rnd() < 0.5 ? 'vert' : 'gravier';
  if (app === 'admin') return rnd() < 0.4 ? 'solaire' : 'gravier';
  return 'gravier';
}

/**
 * Les tours des modules, une géométrie chacune : façades par étages, couronne
 * lumineuse sous l'acrotère, toit (gravier, panneaux, végétal, héliport) et
 * équipements. La plus haute de chaque quartier porte une antenne qui clignote.
 */
export function buildTowers(
  ctx: Ctx,
  mats: Materials,
  layouts: Partial<Record<Appli, DistrictLayout>>,
  pickables: THREE.Object3D[],
  beacons: Beacon[],
): Map<string, Building> {
  const { rnd } = ctx;
  const buildings = new Map<string, Building>();
  for (const app of APPLIS) {
    const L = layouts[app];
    if (L === undefined) continue;
    const P = L.P;
    const style = P.style ?? 'beton';
    for (const it of L.items) {
      const { m, i, h, fw, fd, x, z } = it;
      const tint = new THREE.Color().setHSL(
        (HUE[style] ?? 0.6) + (rnd() - 0.5) * 0.08,
        0.16,
        0.84 + rnd() * 0.14,
      );
      const { mat, own } = mats.facadeMat(style, rnd() * 97, P.color);
      mat.color.copy(tint);
      const rmat = mats.roofMat();
      const U0 = Math.floor(rnd() * 4) / 4;
      const V0 = Math.floor(rnd() * 4) / 4;
      const facUv: UvFn = (f, span, ya, yb) => {
        const u = U0 + f;
        return [
          u,
          V0 + ya / BAY,
          u + span / BAY,
          V0 + ya / BAY,
          u + span / BAY,
          V0 + yb / BAY,
          u,
          V0 + yb / BAY,
        ];
      };
      const tiers: [number, number][] =
        h > 100
          ? [
              [1, 0.58],
              [0.8, 0.28],
              [0.6, 0.14],
            ]
          : h > 55
            ? [
                [1, 0.8],
                [0.76, 0.2],
              ]
            : [[1, 1]];
      const GF = gb();
      const GR = gb();
      let y = 0;
      tiers.forEach(([s, frac], ti) => {
        const th = h * frac;
        const hx = (fw * s) / 2;
        const hz = (fd * s) / 2;
        sides(GF, -hx, hx, y, y + th, -hz, hz, facUv, 0);
        if (ti < tiers.length - 1) topQ(GR, -hx, hx, y + th, -hz, hz, roofUv('gravier'));
        y += th;
      });
      const topS = tiers[tiers.length - 1]?.[0] ?? 1;
      const rx = (fw * topS) / 2;
      const rz = (fd * topS) / 2;
      // Couronne lumineuse sous l'acrotère.
      sides(GF, -rx - 0.3, rx + 0.3, h - 3, h - 1.4, -rz - 0.3, rz + 0.3, () => flat(0, 0), 1);
      const kind = roofKind(app, i, rnd);
      topQ(GR, -rx, rx, h, -rz, rz, roofUv(kind));
      // Acrotère : quatre murets.
      const pv = 1 - (40 + rnd() * 430) / 1024;
      const pu: UvFn = () => flat(0.469, pv);
      const t = 1.0;
      const hp = 1.8;
      box(GR, -rx, rx, h, h + hp, rz - t, rz, pu);
      box(GR, -rx, rx, h, h + hp, -rz, -rz + t, pu);
      box(GR, -rx, -rx + t, h, h + hp, -rz + t, rz - t, pu);
      box(GR, rx - t, rx, h, h + hp, -rz + t, rz - t, pu);
      if (kind !== 'helipad') {
        // Climatisation, et château d'eau sur les immeubles de brique.
        const nb = h > 40 ? 1 + Math.floor(rnd() * 3) : rnd() < 0.5 ? 1 : 0;
        for (let k = 0; k < nb; k++) {
          const bw = 2.5 + rnd() * 4;
          const bd = 2.5 + rnd() * 4;
          const bh = 1.6 + rnd() * 2.4;
          const cx = (rnd() - 0.5) * Math.max(0, rx * 2 - bw - 4);
          const cz = (rnd() - 0.5) * Math.max(0, rz * 2 - bd - 4);
          const v = 1 - (40 + rnd() * 430) / 1024;
          box(GR, cx - bw / 2, cx + bw / 2, h, h + bh, cz - bd / 2, cz + bd / 2, () =>
            flat(0.469, v),
          );
        }
        if (style === 'brique' && h > 35 && rnd() < 0.55) {
          const cx = (rnd() - 0.5) * (rx - 4);
          const cz = (rnd() - 0.5) * (rz - 4);
          const r = 2.6;
          const yb = h + 3;
          const tank: UvFn = () => flat(0.375, 0.174);
          for (const [dx, dz] of [
            [-1, -1],
            [1, -1],
            [-1, 1],
            [1, 1],
          ] as const) {
            box(
              GR,
              cx + dx * 1.8 - 0.3,
              cx + dx * 1.8 + 0.3,
              h,
              yb,
              cz + dz * 1.8 - 0.3,
              cz + dz * 1.8 + 0.3,
              pu,
            );
          }
          box(GR, cx - r, cx + r, yb, yb + 5.5, cz - r, cz + r, tank);
          box(GR, cx - r * 0.7, cx + r * 0.7, yb + 5.5, yb + 7, cz - r * 0.7, cz + r * 0.7, tank);
        }
      }
      const mesh = new THREE.Mesh(toGeo(GF, GR), [mat, rmat]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.id = m.id;
      pickables.push(mesh);
      const grp = new THREE.Group();
      grp.position.set(x, Y.plaza, z);
      grp.add(mesh);
      if (i === 0 && h > 100) {
        const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.9, 26, 8), mats.M.metalDark);
        ant.position.y = h + 15;
        grp.add(ant);
        const blink = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: ctx.glowTex,
            color: new THREE.Color('#ff4d5e').multiplyScalar(2),
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
            fog: false,
          }),
        );
        blink.scale.setScalar(9);
        blink.position.y = h + 29;
        grp.add(blink);
        beacons.push({ kind: 'blink', sp: blink, ph: rnd() * 6 });
      }
      ctx.add(grp);
      buildings.set(m.id, {
        m,
        grp,
        mat,
        own,
        rmat,
        h,
        tint,
        emi: mat.emissiveIntensity,
        crown: new THREE.Color(P.color),
        top: new THREE.Vector3(x, Y.plaza + h + 3, z),
        foot: new THREE.Vector3(x, Y.plaza, z),
        fw,
        fd,
        color: P.color,
        delay: 160 + i * 38 + (app === 'api' ? 180 : app === 'mobile' ? 60 : 300),
        hitAt: -Infinity,
      });
    }
  }
  return buildings;
}
