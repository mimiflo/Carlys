import * as THREE from 'three';
import { type Ctx } from './base';
import { type Road } from './bridges';
import { type Spots, type TreeSpot } from './plans';
import { ILOTS, ISL, QUARTIERS, Y } from './places';
import { rounded } from './shapes';

/**
 * Les arbres (instanciés) : ceux des rues et des parcs, une haie autour de
 * chaque quartier et quelques-uns sur les îlots — jamais au pied d'un pont.
 */
export function buildTrees(ctx: Ctx, roads: readonly Road[], spots: Spots): void {
  const { PL, rnd } = ctx;
  const all: TreeSpot[] = [...spots.trees];
  const nearRoad = (x: number, z: number) =>
    roads.some((r) => {
      for (let i = 0; i <= 10; i++) {
        const p = r.curve.getPoint(i / 10);
        if (Math.hypot(p.x - x, p.z - z) < 20) return true;
      }
      return false;
    });
  for (const key of QUARTIERS) {
    const P = PL[key];
    const w = P.w ?? 0;
    const d = P.d ?? 0;
    const ring = rounded(w + ISL, d + ISL, 34).getSpacedPoints(Math.round((w + d) / 9));
    for (const p of ring) {
      const x = P.x + p.x + (rnd() - 0.5) * 6;
      const z = P.z + p.y + (rnd() - 0.5) * 6;
      if (!nearRoad(x, z)) all.push([x, z, 0.8 + rnd() * 0.6, Y.grass]);
    }
  }
  for (const key of ILOTS) {
    const P = PL[key];
    const k = 7;
    for (let i = 0; i < k; i++) {
      const a = (i / k) * Math.PI * 2 + rnd();
      const r = (P.r ?? 44) * (0.72 + rnd() * 0.16);
      const x = P.x + Math.cos(a) * r;
      const z = P.z + Math.sin(a) * r;
      if (!nearRoad(x, z)) all.push([x, z, 0.6 + rnd() * 0.5, Y.grass]);
    }
  }
  const canopy = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true }),
    all.length * 2,
  );
  const trunk = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.18, 0.26, 1, 6),
    new THREE.MeshStandardMaterial({ color: 0x4a3628, roughness: 0.9 }),
    all.length,
  );
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const ps = new THREE.Vector3();
  const col = new THREE.Color();
  const eu = new THREE.Euler();
  all.forEach(([x, z, s, y0], i) => {
    const hgt = 7 * s;
    m4.compose(ps.set(x, y0 + hgt / 2, z), q.identity(), sc.set(s * 1.4, hgt, s * 1.4));
    trunk.setMatrixAt(i, m4);
    q.setFromEuler(eu.set(rnd(), rnd() * 6, rnd()));
    m4.compose(ps.set(x, y0 + hgt + 3.2 * s, z), q, sc.set(5.2 * s, 6.2 * s, 5.2 * s));
    canopy.setMatrixAt(i * 2, m4);
    m4.compose(
      ps.set(x + 1.2 * s, y0 + hgt + 7.4 * s, z - 0.8 * s),
      q,
      sc.set(3.4 * s, 4 * s, 3.4 * s),
    );
    canopy.setMatrixAt(i * 2 + 1, m4);
    const autumn = rnd() < 0.1;
    col.setHSL(
      autumn ? 0.08 + rnd() * 0.04 : 0.26 + rnd() * 0.08,
      autumn ? 0.55 : 0.42 + rnd() * 0.2,
      autumn ? 0.42 : 0.24 + rnd() * 0.12,
    );
    canopy.setColorAt(i * 2, col);
    canopy.setColorAt(i * 2 + 1, col.offsetHSL(0, 0, 0.05));
  });
  canopy.castShadow = trunk.castShadow = true;
  canopy.receiveShadow = true;
  ctx.add(canopy);
  ctx.add(trunk);
}
