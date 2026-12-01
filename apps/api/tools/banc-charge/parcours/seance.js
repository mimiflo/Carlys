// Une séance, comme l'envoie la FILE DE SYNCHRONISATION du téléphone
// (offline-first) : identifiants nés sur l'appareil, et une part d'envois
// REJOUÉS — réseau coupé après l'écriture, l'appli renvoie la même requête
// et l'API doit répondre comme la première fois (idempotence).
import { chance, data, pick, rand, send, think, uuid } from '../lib.js';
import { exercices } from './accueil.js';

/** Envoi par la file : 10 % partent deux fois. */
function file(method, path, body, name, expected) {
  const res = send(method, path, body, name, expected);
  if (chance(0.1)) send(method, path, body, `${name}_rejeu`, expected);
  return res;
}

export function seance() {
  const list = exercices();
  if (list.length === 0) return;
  const id = uuid();
  const created = file(
    'POST',
    '/workout-sessions',
    { id, name: 'Séance du banc', startedAt: new Date().toISOString() },
    'seance_creer',
    201,
  );
  if (created.status !== 201) return;
  const chosen = [pick(list), pick(list), pick(list)];
  const series = [];
  const count = Math.floor(rand(6, 13));
  for (let position = 0; position < count; position += 1) {
    think(15, 30);
    const exercise = chosen[Math.floor(position / 4) % chosen.length];
    const set = {
      id: uuid(),
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      position,
      reps: Math.floor(rand(5, 13)),
      weightKg: Math.round(rand(20, 120)),
      completedAt: new Date().toISOString(),
    };
    file('POST', `/workout-sessions/${id}/sets`, set, 'serie', 201);
    series.push(set.id);
    // Une charge mal saisie, corrigée dans la foulée.
    if (chance(0.08))
      send('PATCH', `/workout-sets/${pick(series)}`, { reps: set.reps + 1 }, 'serie_corriger', 200);
  }
  think(5, 15);
  const closed = file(
    'POST',
    `/workout-sessions/${id}/complete`,
    { endedAt: new Date().toISOString() },
    'seance_cloturer',
    200,
  );
  if (closed.status === 200 && chance(0.6)) {
    // L'effort perçu, demandé à la clôture.
    think(2, 6);
    send(
      'PATCH',
      `/workout-sessions/${id}`,
      { perceivedEffort: Math.floor(rand(4, 10)) },
      'seance_effort',
      200,
    );
  }
  return data(closed);
}

/** Les modèles et le programme : lire, parfois enregistrer un modèle. */
export function modeles() {
  send('GET', '/workout-templates', null, 'modeles', 200);
  send('GET', '/programs', null, 'programmes', 200);
  if (!chance(0.25)) return;
  const list = exercices();
  if (list.length === 0) return;
  think(10, 30);
  const body = {
    name: 'Modèle du banc',
    exercises: [pick(list), pick(list)].map((exercise) => ({
      id: uuid(),
      exerciseId: exercise.id,
      sets: [1, 2, 3].map(() => ({ id: uuid(), targetReps: 10, targetWeightKg: 40 })),
    })),
  };
  send('PUT', `/workout-templates/${uuid()}`, body, 'modele_enregistrer', [200, 201]);
}
