import { type Appli, type Place } from './places';

/** Un module du dépôt, tel que `scripts/ville_du_code.py` l'écrit. */
export interface CodeModule {
  id: string;
  appli: Appli;
  nom: string;
  lignes: number;
  fichiers: number;
}

export interface Cell {
  r: number;
  q: number;
  dd: number;
}

/** Une tour : son module, sa case, sa position (locale au quartier et absolue), sa taille. */
export interface TowerSpot {
  m: CodeModule;
  /** Rang dans le quartier : 0 = la plus haute, au centre. */
  i: number;
  c: Cell;
  lx: number;
  lz: number;
  x: number;
  z: number;
  h: number;
  fw: number;
  fd: number;
}

export interface DistrictLayout {
  P: Place & { w: number; d: number };
  cols: number;
  rows: number;
  /** Pas de la grille. */
  sx: number;
  sz: number;
  items: TowerSpot[];
  /** Cases sans tour : elles deviennent des parcs. */
  empty: Cell[];
  /** Largeur des rues. */
  sw: number;
}

const MARGIN = 17;

/**
 * Range les tours d'un quartier : une grille aux proportions du quartier, les
 * plus hautes au centre. La hauteur suit la racine des lignes de code.
 */
export function layoutDistrict(
  P: Place & { w: number; d: number },
  modules: readonly CodeModule[],
  maxLines: number,
  rnd: () => number,
): DistrictLayout {
  const ms = [...modules].sort((a, b) => b.lignes - a.lignes);
  const n = ms.length;
  const cols = Math.max(1, Math.round(Math.sqrt((n * P.w) / P.d)));
  const rows = Math.max(1, Math.ceil(n / cols));
  const sx = (P.w - 2 * MARGIN) / cols;
  const sz = (P.d - 2 * MARGIN) / rows;
  const mn = Math.min(sx, sz);
  const cells: Cell[] = [];
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      cells.push({ r, q, dd: Math.hypot(q - (cols - 1) / 2, (r - (rows - 1) / 2) * 1.1) });
    }
  }
  cells.sort((a, b) => a.dd - b.dd);
  const items = ms.flatMap((m, i): TowerSpot[] => {
    const c = cells[i];
    if (c === undefined) return [];
    const lx = -P.w / 2 + MARGIN + sx * (c.q + 0.5);
    const lz = -P.d / 2 + MARGIN + sz * (c.r + 0.5);
    const h = 16 + Math.sqrt(m.lignes / Math.max(1, maxLines)) * 168;
    const fw = mn * (0.56 + rnd() * 0.1);
    const fd = mn * (0.56 + rnd() * 0.1);
    return [{ m, i, c, lx, lz, x: P.x + lx, z: P.z + lz, h, fw, fd }];
  });
  return {
    P,
    cols,
    rows,
    sx,
    sz,
    items,
    empty: cells.slice(n),
    sw: Math.min(10, Math.max(6, mn * 0.2)),
  };
}

/** Les quartiers pavés ont une largeur et une profondeur ; les îlots, un rayon. */
export function isDistrict(P: Place): P is Place & { w: number; d: number } {
  return P.w !== undefined && P.d !== undefined;
}
