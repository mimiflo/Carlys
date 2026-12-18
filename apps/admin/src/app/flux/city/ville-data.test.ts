import { describe, expect, it } from 'vitest';
import { type CityData } from './city-data';
import plan from './ville.json';

const data = plan as CityData;

/**
 * Le plan de la ville est un fichier ÉCRIT par `scripts/ville_du_code.py` et
 * versionné : ces gardes disent quand il a dérivé du code.
 */
describe('ville.json', () => {
  it('a des tours dans les quatre quartiers, et les liens relient des tours existantes', () => {
    const ids = new Set(data.modules.map((m) => m.id));
    for (const appli of ['api', 'mobile', 'admin', 'paquets']) {
      expect(data.modules.some((m) => m.appli === appli)).toBe(true);
    }
    for (const lien of data.liens) {
      expect(ids.has(lien.de) && ids.has(lien.vers)).toBe(true);
    }
  });

  it('chaque préfixe de route mène à une tour de la Cité API', () => {
    const ids = new Set(data.modules.map((m) => m.id));
    for (const tower of Object.values(data.routes)) expect(ids.has(tower)).toBe(true);
    expect(data.routes['admin/traffic']).toBe('api:traffic');
  });
});
