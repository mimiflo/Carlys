// L'ouverture de l'application : les lectures de l'accueil, en parallèle
// comme le téléphone (homeWarmup + synchronisation), puis le catalogue
// d'exercices si la personne ne l'a pas encore.
import http from 'k6/http';
import { data, ok, params, URL } from '../lib.js';

let catalogue = null;

export function jourUtc() {
  const from = new Date();
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + 86_400_000);
  return `from=${from.toISOString()}&to=${to.toISOString()}`;
}

export function accueil() {
  const p = params('accueil');
  const lectures = [
    '/users/me',
    '/entitlements',
    '/progress/overview?period=week',
    '/progress/records',
    '/nutrition/metabolism',
    `/nutrition/meals?${jourUtc()}`,
    '/community/feed',
    '/workout-sessions?limit=20',
    '/programs',
  ];
  http
    .batch(lectures.map((path) => ['GET', `${URL}${path}`, null, p]))
    .forEach((res) => ok(res, 'accueil'));
}

/** Les exercices ouvrables par un compte gratuit (les premium mènent au paywall). */
export function exercices() {
  if (catalogue === null) {
    const res = http.get(`${URL}/exercises?limit=50`, params('exercices'));
    if (ok(res, 'exercices')) catalogue = (data(res) || []).filter((e) => !e.isPremium);
  }
  return catalogue || [];
}
