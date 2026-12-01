// La progression : statistiques par période et par exercice, frise, mesures
// corporelles (pesée, mensurations) et l'import des pesées de Health Connect.
import { chance, get, pick, rand, send, think, uuid, vu } from '../lib.js';
import { exercices } from './accueil.js';

export function progression() {
  get(`/progress/overview?period=${pick(['month', 'year'])}`, 'stats_periode');
  get('/progress/lifetime', 'stats_vie');
  think(3, 8);
  get('/progress/timeline', 'frise');
  const list = exercices();
  if (list.length > 0) {
    think(3, 8);
    get(`/progress/exercises/${pick(list).id}`, 'stats_exercice');
  }
  think(3, 8);
  get('/body-metrics?metricType=WEIGHT_KG', 'mesures');
  if (chance(0.3)) {
    send(
      'POST',
      '/body-metrics',
      {
        id: uuid(),
        metricType: 'WEIGHT_KG',
        value: Math.round(rand(55, 95) * 10) / 10,
        measuredAt: new Date().toISOString(),
      },
      'mesure_ajouter',
      201,
    );
  }
  if (chance(0.1)) {
    get('/body-metrics?metricType=WAIST_CM', 'mesures');
    send(
      'POST',
      '/body-metrics',
      {
        id: uuid(),
        metricType: 'WAIST_CM',
        value: Math.round(rand(65, 100)),
        measuredAt: new Date().toISOString(),
      },
      'mesure_ajouter',
      201,
    );
  }
}

/**
 * Health Connect : à la première connexion, les 30 derniers jours de pesées,
 * une requête par pesée (`import_health_weighings.dart`) ; ensuite, toutes
 * les 15 minutes au plus, les 7 derniers jours RENVOYÉS — mêmes identifiants
 * (dérivés de la pesée), donc des écritures idempotentes.
 */
export function santeConnectee(premiere) {
  const jours = premiere ? 30 : 7;
  for (let j = 0; j < jours; j += 1) {
    // La veille à 23 h UTC, moins j jours : jamais dans le futur, et la même
    // date à chaque renvoi de la même pesée.
    const measuredAt = new Date();
    measuredAt.setUTCHours(0, 0, 0, 0);
    measuredAt.setTime(measuredAt.getTime() - j * 86_400_000 - 3_600_000);
    const id = `00000000-0000-4000-8000-${String(vu()).padStart(6, '0')}${String(j).padStart(6, '0')}`;
    send(
      'POST',
      '/body-metrics',
      {
        id,
        metricType: 'WEIGHT_KG',
        value: 70 + (j % 5) / 10,
        measuredAt: measuredAt.toISOString(),
      },
      'sante_import',
      [200, 201],
    );
  }
}
