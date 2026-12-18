import * as THREE from 'three';

/**
 * La géométrie d'une tour, construite à la main : quatre faces par étage,
 * une couronne (attribut `crown`) et un toit pris dans l'atlas. Deux groupes
 * de matériaux : façades (0), toit et accessoires (1).
 */

/** Tampon d'une géométrie construite à la main : positions, normales, UV, couronne, indices. */
export interface GeoBuffer {
  p: number[];
  n: number[];
  u: number[];
  c: number[];
  ix: number[];
}
type V3 = [number, number, number];
export type UvFn = (face: number, span: number, y0: number, y1: number) => number[];

export const BAY = 24; // une tuile de façade = 4 travées × 4 étages
const RQ = {
  gravier: [0, 0, 440, 512],
  solaire: [512, 0, 1024, 512],
  vert: [0, 512, 512, 1024],
  helipad: [512, 512, 1024, 1024],
} as const;
export type RoofKind = keyof typeof RQ;

export const gb = (): GeoBuffer => ({ p: [], n: [], u: [], c: [], ix: [] });

export function quad(G: GeoBuffer, cs: V3[], n: V3, uv: number[], cr: number): void {
  const k = G.p.length / 3;
  for (const v of cs) G.p.push(...v);
  for (let j = 0; j < 4; j++) {
    G.n.push(...n);
    G.c.push(cr);
  }
  G.u.push(...uv);
  G.ix.push(k, k + 1, k + 2, k, k + 2, k + 3);
}

export function sides(
  G: GeoBuffer,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  uvf: UvFn,
  cr: number,
): void {
  const faces: [V3, V3[], number][] = [
    [
      [0, 0, 1],
      [
        [x0, y0, z1],
        [x1, y0, z1],
        [x1, y1, z1],
        [x0, y1, z1],
      ],
      x1 - x0,
    ],
    [
      [1, 0, 0],
      [
        [x1, y0, z1],
        [x1, y0, z0],
        [x1, y1, z0],
        [x1, y1, z1],
      ],
      z1 - z0,
    ],
    [
      [0, 0, -1],
      [
        [x1, y0, z0],
        [x0, y0, z0],
        [x0, y1, z0],
        [x1, y1, z0],
      ],
      x1 - x0,
    ],
    [
      [-1, 0, 0],
      [
        [x0, y0, z0],
        [x0, y0, z1],
        [x0, y1, z1],
        [x0, y1, z0],
      ],
      z1 - z0,
    ],
  ];
  faces.forEach(([n, cs, span], f) => quad(G, cs, n, uvf(f, span, y0, y1), cr));
}

export function topQ(
  G: GeoBuffer,
  x0: number,
  x1: number,
  y: number,
  z0: number,
  z1: number,
  uv: number[],
): void {
  quad(
    G,
    [
      [x0, y, z1],
      [x1, y, z1],
      [x1, y, z0],
      [x0, y, z0],
    ],
    [0, 1, 0],
    uv,
    0,
  );
}

export function roofUv(kind: RoofKind): number[] {
  const [a, b, c, d] = RQ[kind];
  const i = 10;
  const u0 = (a + i) / 1024;
  const u1 = (c - i) / 1024;
  const v0 = 1 - (d - i) / 1024;
  const v1 = 1 - (b + i) / 1024;
  return [u0, v0, u1, v0, u1, v1, u0, v1];
}

export const flat = (u: number, v: number) => [u, v, u, v, u, v, u, v];

export function box(
  G: GeoBuffer,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  uvf: UvFn,
): void {
  sides(G, x0, x1, y0, y1, z0, z1, uvf, 0);
  topQ(G, x0, x1, y1, z0, z1, uvf(4, 0, 0, 0));
}

export function toGeo(GF: GeoBuffer, GR: GeoBuffer): THREE.BufferGeometry {
  const n = GF.p.length / 3;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(GF.p.concat(GR.p), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(GF.n.concat(GR.n), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(GF.u.concat(GR.u), 2));
  g.setAttribute('crown', new THREE.Float32BufferAttribute(GF.c.concat(GR.c), 1));
  g.setIndex(GF.ix.concat(GR.ix.map((i) => i + n)));
  g.addGroup(0, GF.ix.length, 0);
  g.addGroup(GF.ix.length, GR.ix.length, 1);
  return g;
}
