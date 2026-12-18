import type * as THREE from 'three';
import { type Ctx } from './base';
import { newCanvas } from './canvas';
import { type DistrictLayout } from './districts';
import { type Place, Y } from './places';

/** Un lampadaire : x, y, z, hauteur du mât, taille du globe. */
export type LampSpot = [number, number, number, number, number];
/** Un arbre : x, z, échelle, altitude du sol. */
export type TreeSpot = [number, number, number, number];

export interface Spots {
  lamps: LampSpot[];
  trees: TreeSpot[];
}

export interface Plan {
  plan: THREE.CanvasTexture;
  lum: THREE.CanvasTexture;
}

type Rect = [number, number, number, number];

/** Les outils de dessin d'un plan de quartier, en coordonnées locales du quartier. */
export function planTools(ctx: Ctx, P: Place & { w: number; d: number }, S: number, SL: number) {
  const [cv, x] = newCanvas(S, S);
  const [lv, l] = newCanvas(SL, SL);
  l.fillStyle = '#000';
  l.fillRect(0, 0, SL, SL);
  l.globalCompositeOperation = 'lighter';
  const kx = S / P.w;
  const kz = S / P.d;
  const qx = SL / P.w;
  const qz = SL / P.d;
  const R = (x0: number, z0: number, x1: number, z1: number) => {
    const a = (Math.min(x0, x1) + P.w / 2) * kx;
    const b = (Math.max(x0, x1) + P.w / 2) * kx;
    const c = (P.d / 2 - Math.max(z0, z1)) * kz;
    const d = (P.d / 2 - Math.min(z0, z1)) * kz;
    x.fillRect(a, c, b - a, d - c);
  };
  const pool = (lx: number, lz: number, r: number, col: string, a: number) => {
    const px = (lx + P.w / 2) * qx;
    const pz = (P.d / 2 - lz) * qz;
    const rr = (r * (qx + qz)) / 2;
    const gr = l.createRadialGradient(px, pz, 0, px, pz, rr);
    gr.addColorStop(0, `rgba(${col},${a})`);
    gr.addColorStop(0.35, `rgba(${col},${a * 0.42})`);
    gr.addColorStop(1, `rgba(${col},0)`);
    l.fillStyle = gr;
    l.fillRect(px - rr, pz - rr, rr * 2, rr * 2);
  };
  // Ombre (sur le plan) et lumière répandue (sur la carte des lumières), décalées hors champ
  // pour ne garder que le flou de `shadowBlur`.
  const shade = (x0: number, z0: number, x1: number, z1: number, blur: number, a: number) => {
    x.save();
    x.shadowColor = `rgba(10,8,16,${a})`;
    x.shadowBlur = blur * kx;
    x.shadowOffsetX = 3 * S;
    x.fillStyle = '#000';
    x.fillRect((x0 + P.w / 2) * kx - 3 * S, (P.d / 2 - z1) * kz, (x1 - x0) * kx, (z1 - z0) * kz);
    x.restore();
  };
  const spill = (x0: number, z0: number, x1: number, z1: number, blur: number, a: number) => {
    l.save();
    l.shadowColor = `rgba(255,196,132,${a})`;
    l.shadowBlur = blur * qx;
    l.shadowOffsetX = 3 * SL;
    l.fillStyle = '#fff';
    l.fillRect((x0 + P.w / 2) * qx - 3 * SL, (P.d / 2 - z1) * qz, (x1 - x0) * qx, (z1 - z0) * qz);
    l.restore();
  };
  const asphalt = (rects: Rect[]) => {
    x.fillStyle = '#c9c2b8';
    for (const [a, b, c, d] of rects) R(a - 0.55, b - 0.55, c + 0.55, d + 0.55);
    x.fillStyle = '#2b2c33';
    for (const r of rects) R(...r);
    const grain = x.createPattern(ctx.noise, 'repeat');
    if (grain !== null) {
      x.globalAlpha = 0.1;
      x.fillStyle = grain;
      for (const r of rects) R(...r);
      x.globalAlpha = 1;
    }
  };
  const pit = (lx: number, lz: number) => {
    x.fillStyle = 'rgba(60,48,40,0.9)';
    x.beginPath();
    x.ellipse((lx + P.w / 2) * kx, (P.d / 2 - lz) * kz, 1.15 * kx, 1.15 * kz, 0, 0, 7);
    x.fill();
  };
  const done = (): Plan => ({ plan: ctx.planTex(cv), lum: ctx.planTex(lv) });
  return { x, kx, kz, R, pool, shade, spill, asphalt, pit, done };
}

/**
 * Le plan d'un quartier bâti : rues et tirets, passages piétons, parcs dans
 * les cases vides, ombre au pied des tours, lampadaires et arbres d'alignement.
 */
export function districtPlan(ctx: Ctx, L: DistrictLayout, spots: Spots, small: boolean): Plan {
  const { P } = L;
  const S = P.w < 150 ? 512 : small ? 768 : 1024;
  const t = planTools(ctx, P, S, P.w < 150 ? 256 : 512);
  const { x, kx, kz, R, pool, shade, spill, asphalt, pit } = t;
  const rnd = ctx.rnd;
  const lamp = (lx: number, lz: number) =>
    spots.lamps.push([P.x + lx, Y.plaza, P.z + lz, 6.5, 0.75]);
  const sw = L.sw;
  const xs = Array.from({ length: L.cols + 1 }, (_, q) => -P.w / 2 + 17 + L.sx * q);
  const zs = Array.from({ length: L.rows + 1 }, (_, r) => -P.d / 2 + 17 + L.sz * r);
  const X0 = (xs[0] ?? 0) - sw / 2;
  const X1 = (xs[L.cols] ?? 0) + sw / 2;
  const Z0 = (zs[0] ?? 0) - sw / 2;
  const Z1 = (zs[L.rows] ?? 0) + sw / 2;
  const near = (v: number, arr: number[], m: number) =>
    arr.some((a) => Math.abs(v - a) < sw / 2 + m);
  asphalt([
    ...xs.map((xq): Rect => [xq - sw / 2, Z0, xq + sw / 2, Z1]),
    ...zs.map((zr): Rect => [X0, zr - sw / 2, X1, zr + sw / 2]),
  ]);
  // Tirets au milieu des rues.
  x.fillStyle = 'rgba(236,231,220,0.8)';
  for (const xq of xs)
    for (let z = Z0; z < Z1; z += 6.4)
      if (!near(z + 1.6, zs, 3.8)) R(xq - 0.17, z, xq + 0.17, z + 3.2);
  for (const zr of zs)
    for (let xx = X0; xx < X1; xx += 6.4)
      if (!near(xx + 1.6, xs, 3.8)) R(xx, zr - 0.17, xx + 3.2, zr + 0.17);
  // Passages piétons autour de chaque carrefour.
  x.fillStyle = 'rgba(240,236,228,0.9)';
  xs.forEach((xq, q) => {
    zs.forEach((zr, r) => {
      for (const s of [-1, 1]) {
        if (s < 0 ? r > 0 : r < L.rows) {
          for (let k = -sw / 2 + 0.5; k < sw / 2 - 0.4; k += 1.4)
            R(xq + k, zr + s * (sw / 2 + 0.7), xq + k + 0.7, zr + s * (sw / 2 + 3.3));
        }
        if (s < 0 ? q > 0 : q < L.cols) {
          for (let k = -sw / 2 + 0.5; k < sw / 2 - 0.4; k += 1.4)
            R(xq + s * (sw / 2 + 0.7), zr + k, xq + s * (sw / 2 + 3.3), zr + k + 0.7);
        }
      }
      pool(xq, zr, sw * 0.9, '255,214,170', 0.35);
    });
  });
  // Parcs dans les cases sans tour.
  for (const c of L.empty) {
    const cx = -P.w / 2 + 17 + L.sx * (c.q + 0.5);
    const cz = -P.d / 2 + 17 + L.sz * (c.r + 0.5);
    const hx = L.sx / 2 - sw / 2 - 2.4;
    const hz = L.sz / 2 - sw / 2 - 2.4;
    x.fillStyle = '#4a7436';
    R(cx - hx, cz - hz, cx + hx, cz + hz);
    const grain = x.createPattern(ctx.noise, 'repeat');
    if (grain !== null) {
      x.globalAlpha = 0.16;
      x.fillStyle = grain;
      R(cx - hx, cz - hz, cx + hx, cz + hz);
      x.globalAlpha = 1;
    }
    x.strokeStyle = '#cdbf9f';
    x.lineWidth = 1.5 * kx;
    x.beginPath();
    x.moveTo((cx - hx + P.w / 2) * kx, (P.d / 2 - (cz - hz)) * kz);
    x.quadraticCurveTo(
      (cx + P.w / 2) * kx,
      (P.d / 2 - cz - hz * 0.5) * kz,
      (cx + hx + P.w / 2) * kx,
      (P.d / 2 - (cz + hz)) * kz,
    );
    x.stroke();
    for (let i = 0; i < 5; i++) {
      spots.trees.push([
        P.x + cx + (rnd() - 0.5) * hx * 1.6,
        P.z + cz + (rnd() - 0.5) * hz * 1.6,
        0.5 + rnd() * 0.35,
        Y.plaza,
      ]);
    }
    pool(cx, cz, Math.min(hx, hz) * 0.9, '185,205,255', 0.3);
  }
  // Ombre au pied des tours et lumière des halls.
  for (const it of L.items) {
    const [ax, az, bx, bz] = [
      it.lx - it.fw / 2,
      it.lz - it.fd / 2,
      it.lx + it.fw / 2,
      it.lz + it.fd / 2,
    ];
    shade(ax - 0.5, az - 0.5, bx + 0.5, bz + 0.5, 3.2, 0.62);
    shade(ax - 1.5, az - 1.5, bx + 1.5, bz + 1.5, 9, 0.25);
    spill(ax, az, bx, bz, 4, 0.55);
  }
  // Lampadaires en quinconce et arbres d'alignement.
  let alt = 0;
  const free = (lx: number, lz: number, m: number) =>
    L.items.every(
      (it) => Math.abs(lx - it.lx) > it.fw / 2 + m || Math.abs(lz - it.lz) > it.fd / 2 + m,
    );
  for (const xq of xs) {
    for (let z = Z0 + 7; z < Z1 - 5; z += 27) {
      if (near(z, zs, 3)) continue;
      const s = alt++ % 2 ? 1 : -1;
      lamp(xq + s * (sw / 2 + 1.0), z);
      pool(xq + s * (sw / 2 - 1.5), z, 9, '255,204,148', 0.8);
    }
  }
  for (const zr of zs) {
    for (let xx = X0 + 7; xx < X1 - 5; xx += 27) {
      if (near(xx, xs, 3)) continue;
      const s = alt++ % 2 ? 1 : -1;
      lamp(xx, zr + s * (sw / 2 + 1.0));
      pool(xx, zr + s * (sw / 2 - 1.5), 9, '255,204,148', 0.8);
    }
  }
  for (const xq of xs) {
    for (const s of [-1, 1]) {
      for (let z = Z0 + 10; z < Z1 - 6; z += 13) {
        const lx = xq + s * (sw / 2 + 2.4);
        if (near(z, zs, 5) || Math.abs(lx) > P.w / 2 - 3 || !free(lx, z, 2.3)) continue;
        spots.trees.push([P.x + lx, P.z + z, 0.4 + rnd() * 0.14, Y.plaza]);
        pit(lx, z);
      }
    }
  }
  for (const zr of zs) {
    for (const s of [-1, 1]) {
      for (let xx = X0 + 10; xx < X1 - 6; xx += 13) {
        const lz = zr + s * (sw / 2 + 2.4);
        if (near(xx, xs, 5) || Math.abs(lz) > P.d / 2 - 3 || !free(xx, lz, 2.3)) continue;
        spots.trees.push([P.x + xx, P.z + lz, 0.4 + rnd() * 0.14, Y.plaza]);
        pit(xx, lz);
      }
    }
  }
  return t.done();
}
