// La communauté (fil, amis, ligue, encouragements, défis, quiz de l'académie)
// et le compte (sessions, notifications, jeton de l'appareil).
import { chance, compte, deconnecter, get, pick, send, think, vu } from '../lib.js';

let ligue = false;

export function communaute() {
  get('/community/feed', 'communaute');
  think(3, 8);
  get('/community/friends', 'communaute');
  get('/community/requests', 'communaute');
  if (vu() % 2 === 0) {
    if (!ligue) {
      send('POST', '/community/league/join', null, 'ligue_rejoindre', [200, 201]);
      ligue = true;
    }
    get('/community/league', 'ligue');
  }
  if (chance(0.3)) {
    think(2, 6);
    // Un des cinq amis du semis (n+1 … n+5).
    send(
      'POST',
      '/community/encouragements',
      {
        recipientUserId: compte(vu() + 1 + Math.floor(Math.random() * 5)),
        message: 'Bravo pour ta séance !',
      },
      'encourager',
      [200, 201, 429],
    );
  }
  if (chance(0.2)) {
    get('/community/challenges', 'defis');
    get('/community/friend-challenges', 'defis');
  }
  if (chance(0.2)) {
    const answeredOn = new Date().toISOString().slice(0, 10);
    send(
      'POST',
      '/community/quiz-answers',
      {
        lessonId: pick(['anatomie-pectoraux', 'anatomie-dos', 'anatomie-epaules']),
        answeredOn,
        correct: chance(0.7),
      },
      'quiz',
      [200, 201, 204],
    );
  }
}

export function compteEtNotifications() {
  get('/auth/sessions', 'compte');
  get('/notifications/preferences', 'compte');
  if (chance(0.3)) {
    send(
      'PATCH',
      '/notifications/preferences',
      { category: pick(['ENCOURAGEMENTS', 'FRIEND_REQUESTS']), enabled: chance(0.5) },
      'notifications_regler',
      [200, 204],
    );
  }
  send(
    'POST',
    '/notifications/device-tokens',
    { token: `banc-fcm-${vu()}-${'x'.repeat(100)}`, platform: 'ANDROID' },
    'jeton_appareil',
    [200, 201, 204],
  );
  // Une sur vingt se déconnecte : elle se reconnectera (Argon2) à la prochaine ouverture.
  if (chance(0.05)) deconnecter();
}
