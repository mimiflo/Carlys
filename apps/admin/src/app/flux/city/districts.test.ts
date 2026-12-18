import { describe, expect, it } from 'vitest';
import { type CodeModule, layoutDistrict } from './districts';
import { PLACES } from './places';
import { seeded } from './seeded';

const modules = (n: number): CodeModule[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `api:m${i}`,
    appli: 'api',
    nom: `m${i}`,
    lignes: (i + 1) * 100,
    fichiers: i + 1,
  }));

describe('layoutDistrict', () => {
  const P = { ...PLACES.api, w: PLACES.api.w, d: PLACES.api.d };

  it('donne une case à chaque module, sans chevauchement, à l’intérieur du quartier', () => {
    const L = layoutDistrict(P, modules(25), 2500, seeded());
    expect(L.items).toHaveLength(25);
    const cells = new Set(L.items.map((it) => `${it.c.r}:${it.c.q}`));
    expect(cells.size).toBe(25);
    for (const it of L.items) {
      expect(Math.abs(it.lx) + it.fw / 2).toBeLessThan(P.w / 2);
      expect(Math.abs(it.lz) + it.fd / 2).toBeLessThan(P.d / 2);
    }
    expect(L.empty).toHaveLength(L.cols * L.rows - 25);
  });

  it('met la plus haute tour (le plus de lignes) au centre', () => {
    const L = layoutDistrict(P, modules(9), 900, seeded());
    const [first] = L.items;
    expect(first?.m.id).toBe('api:m8');
    expect(Math.hypot(first?.lx ?? 99, first?.lz ?? 99)).toBeLessThan(L.sx);
    expect(first?.h).toBeCloseTo(16 + 168);
  });

  it('reste la même d’une visite à l’autre (graine fixe)', () => {
    const a = layoutDistrict(P, modules(12), 1200, seeded());
    const b = layoutDistrict(P, modules(12), 1200, seeded());
    expect(a.items.map((it) => [it.x, it.z, it.fw])).toEqual(
      b.items.map((it) => [it.x, it.z, it.fw]),
    );
  });
});
