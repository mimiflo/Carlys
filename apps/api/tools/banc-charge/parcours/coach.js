// Le coach, EN FLUX (SSE) : la réponse arrive jeton par jeton depuis le faux
// worker (faux/serveurs.mjs), et l'API garde la connexion du téléphone
// ouverte tout du long — c'est cette connexion longue que le banc mesure.
// Comptes premium seulement. 503 « très sollicité » (file pleine) et 429
// (quota par personne) sont des refus PRÉVUS, pas des pannes.
import exec from 'k6/execution';
import { get, premium, send, think, uuid } from '../lib.js';

let conversation = null;

export function coach() {
  if (!premium()) return;
  get('/coach/conversations', 'coach_lire');
  if (conversation === null) {
    const id = uuid();
    if (send('POST', '/coach/conversations', { id }, 'coach_conversation', [200, 201]).status < 300)
      conversation = id;
    if (conversation === null) return;
  }
  think(5, 15);
  exec.vu.metrics.tags.flux = 'oui';
  send(
    'POST',
    `/coach/conversations/${conversation}/messages/stream`,
    { id: uuid(), content: 'Que manger après une séance de jambes pour bien récupérer ?' },
    'coach_flux',
    [200, 201, 429, 503],
  );
  exec.vu.metrics.tags.flux = 'non';
}
