import { type Ctx } from './base';
import { newCanvas } from './canvas';
import { type Plan, planTools, type Spots } from './plans';
import { type Place, Y } from './places';

type Rect = [number, number, number, number];

/** Le quai du port des données : dalles de béton, voie de service, lignes jaunes, projecteurs. */
export function portPlan(ctx: Ctx, P: Place & { w: number; d: number }, spots: Spots): Plan {
  const t = planTools(ctx, P, ctx.small ? 768 : 1024, 512);
  const { x, R, pool, shade, spill, asphalt } = t;
  const rnd = ctx.rnd;
  const lamp = (lx: number, lz: number) => spots.lamps.push([P.x + lx, Y.plaza, P.z + lz, 13, 1.3]);
  for (let a = -P.w / 2; a < P.w / 2; a += 12) {
    for (let b = -P.d / 2; b < P.d / 2; b += 12) {
      const v = 128 + Math.floor(rnd() * 34);
      x.fillStyle = `rgba(${v},${v - 2},${v - 6},0.82)`;
      R(a + 0.2, b + 0.2, a + 11.8, b + 11.8);
    }
  }
  const ins = 11;
  const lw = 8;
  const ax = P.w / 2 - ins;
  const az = P.d / 2 - ins;
  const lanes: Rect[] = [
    [-ax, -az, -ax + lw, az],
    [ax - lw, -az, ax, az],
    [-ax, -az, ax, -az + lw],
    [-ax, az - lw, ax, az],
  ];
  asphalt(lanes);
  x.fillStyle = 'rgba(236,231,220,0.75)';
  for (let z = -az + lw; z < az - lw; z += 6.4) {
    R(-ax + lw / 2 - 0.17, z, -ax + lw / 2 + 0.17, z + 3.2);
    R(ax - lw / 2 - 0.17, z, ax - lw / 2 + 0.17, z + 3.2);
  }
  for (let xx = -ax + lw; xx < ax - lw; xx += 6.4) {
    R(xx, -az + lw / 2 - 0.17, xx + 3.2, -az + lw / 2 + 0.17);
    R(xx, az - lw / 2 - 0.17, xx + 3.2, az - lw / 2 + 0.17);
  }
  x.fillStyle = '#e5b437';
  const y0 = ax - lw - 2.2;
  const y1 = az - lw - 2.2;
  R(-y0, -y1, -y0 + 0.6, y1);
  R(y0 - 0.6, -y1, y0, y1);
  R(-y0, -y1, y0, -y1 + 0.6);
  R(-y0, y1 - 0.6, y0, y1);
  for (const key of ['postgres', 'redis', 's3'] as const) {
    const S2 = ctx.PL[key];
    const lx = S2.x - P.x;
    const lz = S2.z - P.z;
    const hw = key === 'postgres' ? 26 : key === 'redis' ? 28 : 34;
    const hd = key === 'postgres' ? 26 : key === 'redis' ? 18 : 21;
    const ex = ctx.portrait ? hd : hw;
    const ez = ctx.portrait ? hw : hd;
    shade(lx - ex, lz - ez, lx + ex, lz + ez, 6, 0.5);
    spill(lx - ex * 0.6, lz - ez * 0.6, lx + ex * 0.6, lz + ez * 0.6, 8, 0.25);
  }
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    lamp(sx * (ax + 1.5), sz * (az + 1.5));
    pool(sx * (ax - 4), sz * (az - 4), 20, '255,224,190', 0.85);
  }
  const longZ = P.d > P.w;
  for (const f of [-0.25, 0, 0.25]) {
    const lx = longZ ? ax + 1.5 : f * (P.w - 40);
    const lz = longZ ? f * (P.d - 40) : az + 1.5;
    lamp(lx, lz);
    lamp(-lx, -lz);
    pool(lx * 0.92, lz * 0.92, 16, '255,224,190', 0.7);
    pool(-lx * 0.92, -lz * 0.92, 16, '255,224,190', 0.7);
  }
  return t.done();
}

/** La place ronde des îlots : pierre claire au bord, éclairage tout autour. */
export function padPlan(ctx: Ctx): Plan {
  const S = 512;
  const [cv, x] = newCanvas(S, S);
  const [lv, l] = newCanvas(256, 256);
  const c = S / 2;
  x.strokeStyle = 'rgba(226,220,210,0.9)';
  x.lineWidth = S * 0.07;
  x.beginPath();
  x.arc(c, c, S * 0.455, 0, 7);
  x.stroke();
  x.strokeStyle = 'rgba(40,36,46,0.55)';
  x.lineWidth = 3;
  x.beginPath();
  x.arc(c, c, S * 0.418, 0, 7);
  x.stroke();
  x.strokeStyle = 'rgba(40,36,46,0.22)';
  x.lineWidth = 2;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    x.beginPath();
    x.moveTo(c + Math.cos(a) * S * 0.12, c + Math.sin(a) * S * 0.12);
    x.lineTo(c + Math.cos(a) * S * 0.41, c + Math.sin(a) * S * 0.41);
    x.stroke();
  }
  l.fillStyle = '#000';
  l.fillRect(0, 0, 256, 256);
  l.globalCompositeOperation = 'lighter';
  const pool = (px: number, py: number, r: number, a: number) => {
    const g = l.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, `rgba(255,206,150,${a})`);
    g.addColorStop(0.4, `rgba(255,196,140,${a * 0.4})`);
    g.addColorStop(1, 'rgba(255,196,140,0)');
    l.fillStyle = g;
    l.fillRect(px - r, py - r, r * 2, r * 2);
  };
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.5;
    pool(128 + Math.cos(a) * 98, 128 + Math.sin(a) * 98, 40, 0.75);
  }
  pool(128, 128, 90, 0.3);
  return { plan: ctx.planTex(cv), lum: ctx.planTex(lv) };
}
