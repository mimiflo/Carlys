import * as THREE from 'three';
import { type Ctx } from './base';
import { type Materials } from './materials';
import { type Spots } from './plans';
import { type PlaceKey, type RoadKey, ROADS, Y } from './places';

export interface Road {
  curve: THREE.CatmullRomCurve3;
  len: number;
  /** Passerelle d'imports (pas de trafic réseau). */
  code: boolean;
  deckMat: THREE.MeshStandardMaterial;
}

/** Où un pont touche une île : au bord du quai pour un service du port, sinon au bord de la dalle. */
function anchorOf(ctx: Ctx, key: PlaceKey, toward: [number, number]): THREE.Vector3 {
  const P = ctx.PL[key];
  if (P.dock) {
    const D = ctx.PL.data;
    const dx = toward[0] - P.x;
    const dz = toward[1] - P.z;
    return Math.abs(dx) > Math.abs(dz)
      ? new THREE.Vector3(D.x + Math.sign(dx) * ((D.w ?? 0) / 2) * 0.99, Y.plaza + 0.05, P.z)
      : new THREE.Vector3(P.x, Y.plaza + 0.05, D.z + Math.sign(dz) * ((D.d ?? 0) / 2) * 0.99);
  }
  const dx = toward[0] - P.x;
  const dz = toward[1] - P.z;
  const n = Math.hypot(dx, dz) || 1;
  if (P.w !== undefined && P.d !== undefined) {
    const hx = P.w / 2;
    const hz = P.d / 2;
    const t =
      Math.min(
        Math.abs(dx) > 0.01 ? hx / Math.abs(dx) : 1e9,
        Math.abs(dz) > 0.01 ? hz / Math.abs(dz) : 1e9,
      ) * 0.99;
    return new THREE.Vector3(P.x + dx * t, Y.plaza + 0.05, P.z + dz * t);
  }
  const t = ((P.r ?? 44) * 0.56) / n;
  return new THREE.Vector3(P.x + dx * t, Y.grass + 2.45, P.z + dz * t);
}

/**
 * Les ponts : un tablier courbe légèrement bombé, ses bordures, des piles
 * jusque sous l'eau et des lampadaires dont la lumière tombe sur la chaussée.
 */
export function buildBridges(ctx: Ctx, mats: Materials, spots: Spots): Record<RoadKey, Road> {
  const roads = {} as Record<RoadKey, Road>;
  const piles: [number, number, number][] = [];
  const sideMat = {
    code: new THREE.MeshStandardMaterial({
      color: 0x9c97ad,
      roughness: 0.8,
      side: THREE.DoubleSide,
    }),
    road: new THREE.MeshStandardMaterial({
      color: 0x5d5966,
      roughness: 0.8,
      side: THREE.DoubleSide,
    }),
  };
  for (const [key, [a, b, mid, code]] of Object.entries(ROADS) as [
    RoadKey,
    (typeof ROADS)[RoadKey],
  ][]) {
    let via: [number, number] = [mid[0], mid[1]];
    if (ctx.portrait) {
      const pa = ctx.PL[a];
      const pb = ctx.PL[b];
      const dx = pb.x - pa.x;
      const dz = pb.z - pa.z;
      via = [(pa.x + pb.x) / 2 - dz * 0.12, (pa.z + pb.z) / 2 + dx * 0.12];
    }
    const A = anchorOf(ctx, a, via);
    const B = anchorOf(ctx, b, via);
    const flatC = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(A.x, 0, A.z),
        new THREE.Vector3(via[0], 0, via[1]),
        new THREE.Vector3(B.x, 0, B.z),
      ],
      false,
      'centripetal',
    );
    const len = flatC.getLength();
    const arch = Math.min(12, len * 0.055);
    const N = Math.max(24, Math.round(len / 5));
    const pts = flatC
      .getSpacedPoints(N)
      .map(
        (p, i) =>
          new THREE.Vector3(
            p.x,
            A.y + (B.y - A.y) * (i / N) + Math.sin((Math.PI * i) / N) * arch,
            p.z,
          ),
      );
    const at = (i: number) => pts[Math.min(N, Math.max(0, i))] ?? A;
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const hw = code ? 3.2 : 7.5;
    const accs = [0];
    for (let i = 1; i <= N; i++) accs.push((accs[i - 1] ?? 0) + at(i).distanceTo(at(i - 1)));
    const lamps: { i: number; s: number; acc: number }[] = [];
    if (!code)
      for (let i = 3; i < N - 1; i += 7)
        lamps.push({ i, s: i % 14 === 3 ? 1 : -1, acc: accs[i] ?? 0 });
    const top: number[] = [];
    const sd: number[] = [];
    const uvT: number[] = [];
    const uvS: number[] = [];
    const iT: number[] = [];
    const iS: number[] = [];
    const lampA: number[] = [];
    for (let i = 0; i <= N; i++) {
      const p = at(i);
      const q = at(i + 1);
      const o = at(i - 1);
      let tx = q.x - o.x;
      let tz = q.z - o.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const nx = -tz;
      const nz = tx;
      const acc = accs[i] ?? 0;
      const L = [p.x + nx * hw, p.y, p.z + nz * hw] as const;
      const Rr = [p.x - nx * hw, p.y, p.z - nz * hw] as const;
      top.push(...L, ...Rr);
      uvT.push(0, acc / (hw * 4), 1, acc / (hw * 4));
      let la = 0;
      let lb = 0;
      for (const lp of lamps) {
        const f = Math.exp(-Math.pow((acc - lp.acc) / 6.5, 2));
        la += f * (lp.s > 0 ? 1 : 0.35);
        lb += f * (lp.s > 0 ? 0.35 : 1);
      }
      lampA.push(Math.min(1.2, la), Math.min(1.2, lb));
      sd.push(L[0], L[1], L[2], L[0], L[1] - 3, L[2], Rr[0], Rr[1], Rr[2], Rr[0], Rr[1] - 3, Rr[2]);
      sd.push(L[0], L[1] + 1.6, L[2], Rr[0], Rr[1] + 1.6, Rr[2]);
      uvS.push(acc / 30, 1, acc / 30, 0, acc / 30, 1, acc / 30, 0, acc / 30, 1, acc / 30, 1);
      if (i < N) {
        const k = i * 2;
        iT.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
        const s = i * 6;
        const s2 = s + 6;
        iS.push(s, s + 1, s2, s + 1, s2 + 1, s2, s + 2, s2 + 2, s + 3, s + 3, s2 + 2, s2 + 3);
        iS.push(s, s2, s + 4, s + 4, s2, s2 + 4, s + 2, s + 5, s2 + 2, s + 5, s2 + 5, s2 + 2);
      }
      if (!code && i % 8 === 4 && i > 2 && i < N - 2) piles.push([p.x, p.z, p.y - 1.5]);
      const lp = lamps.find((e) => e.i === i);
      if (lp)
        spots.lamps.push([
          p.x + nx * (hw + 0.8) * lp.s,
          p.y,
          p.z + nz * (hw + 0.8) * lp.s,
          12,
          1.25,
        ]);
    }
    const gT = new THREE.BufferGeometry();
    gT.setAttribute('position', new THREE.Float32BufferAttribute(top, 3));
    gT.setAttribute('uv', new THREE.Float32BufferAttribute(uvT, 2));
    gT.setAttribute('lamp', new THREE.Float32BufferAttribute(lampA, 1));
    gT.setIndex(iT);
    gT.computeVertexNormals();
    const deckMat = code
      ? mats.deckMat({
          map: ctx.texOf('paves'),
          roughness: 0.85,
          color: 0xb9b6c8,
          emissive: 0x000000,
        })
      : mats.deckMat({
          map: ctx.texOf('route'),
          normalMap: ctx.texOf('route_normal', { srgb: false }),
          roughness: 0.62,
          metalness: 0.05,
          emissive: 0x000000,
        });
    const deck = new THREE.Mesh(gT, deckMat);
    deck.receiveShadow = true;
    ctx.add(deck);
    const gS = new THREE.BufferGeometry();
    gS.setAttribute('position', new THREE.Float32BufferAttribute(sd, 3));
    gS.setAttribute('uv', new THREE.Float32BufferAttribute(uvS, 2));
    gS.setIndex(iS);
    gS.computeVertexNormals();
    const rails = new THREE.Mesh(gS, code ? sideMat.code : sideMat.road);
    rails.castShadow = true;
    ctx.add(rails);
    roads[key] = { curve, len: curve.getLength(), code, deckMat };
  }
  // Piles instanciées, jusque sous la surface de l'eau.
  const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(5, 1, 5), mats.M.concrete, piles.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const ps = new THREE.Vector3();
  piles.forEach(([x, z, yt], i) => {
    const yb = Y.water - 1;
    const h = yt - yb;
    m4.compose(ps.set(x, yb + h / 2, z), q, sc.set(1, h, 1));
    pm.setMatrixAt(i, m4);
  });
  pm.castShadow = true;
  ctx.add(pm);
  return roads;
}

/** Les lampadaires (instanciés) : mât, globe, et un halo par lampe. */
export function buildLamps(ctx: Ctx, mats: Materials, spots: Spots) {
  const bulbBase = new THREE.Color('#FFC58A').multiplyScalar(3);
  const bulbMat = new THREE.MeshBasicMaterial({
    color: bulbBase.clone(),
    toneMapped: false,
    fog: false,
  });
  const n = spots.lamps.length;
  const post = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.3, 0.45, 1, 6),
    mats.M.metalDark,
    n,
  );
  const bulb = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), bulbMat, n);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const ps = new THREE.Vector3();
  const gp = new Float32Array(n * 3);
  spots.lamps.forEach(([x, y, z, h, s], i) => {
    m4.compose(ps.set(x, y + h / 2, z), q, sc.set(s * 1.1, h, s * 1.1));
    post.setMatrixAt(i, m4);
    m4.compose(ps.set(x, y + h + 0.5 * s, z), q, sc.set(s * 1.15, s * 1.15, s * 1.15));
    bulb.setMatrixAt(i, m4);
    gp[i * 3] = x;
    gp[i * 3 + 1] = y + h + 0.5 * s;
    gp[i * 3 + 2] = z;
  });
  post.castShadow = true;
  ctx.add(post);
  ctx.add(bulb);
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
  const glowPts = new THREE.Points(
    gg,
    new THREE.PointsMaterial({
      map: ctx.glowTex,
      color: new THREE.Color('#ffc98e').multiplyScalar(1.6),
      size: 14,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: false,
    }),
  );
  ctx.add(glowPts);
  return { bulbMat, bulbBase, glowPts };
}
