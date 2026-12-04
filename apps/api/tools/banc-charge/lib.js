// Banc de charge — l'outillage commun des parcours : adresse, session du
// VU, requêtes nommées, pauses. Un module par VU dans k6 : l'état ci-dessous
// est donc celui d'UNE personne.
import exec from 'k6/execution';
import http from 'k6/http';
import { check, sleep } from 'k6';
import crypto from 'k6/crypto';
import { Counter } from 'k6/metrics';

export const URL = (__ENV.URL || 'http://127.0.0.1:8080').replace(/\/+$/, '') + '/api/v1';
const PAUSE = Number(__ENV.PAUSE || 1);
// Le mot de passe des comptes du banc et le préfixe de leurs jetons de
// rafraîchissement : tirés pour CHAQUE campagne (semer.sql, banc.sh), jamais
// écrits dans le dépôt.
const PASSWORD = __ENV.MOT_DE_PASSE;
const JETON_RT = __ENV.JETON_RT;
if (!PASSWORD || !JETON_RT) {
  throw new Error('MOT_DE_PASSE et JETON_RT manquants : lancer le scénario par banc.sh');
}
// RAFALE_LOGIN=1 : chaque VU arrive par une connexion Argon2 (nouvel
// appareil, déconnexion de masse) au lieu de rafraîchir sa session.
const LOGIN_FORCE = __ENV.RAFALE_LOGIN === '1';

export const VUS = Number(__ENV.VUS || 50);
export const RAFALE = __ENV.MODE === 'rafale';
// Une connexion toutes les 1/LOGINS_PAR_S secondes pendant la montée.
export const RAMP_S = RAFALE
  ? Number(__ENV.RAFALE_S || 10)
  : Math.max(30, Math.ceil(VUS / Number(__ENV.LOGINS_PAR_S || 15)));
// Assez long pour que les séances (6 à 12 séries) s'y CLÔTURENT.
export const HOLD_S = Number(__ENV.TENUE_S || 300);
// RAFALE_CONNEXIONS=N : N connexions Argon2 en 10 s, au MILIEU de la tenue,
// par d'autres comptes que ceux des VU (scénario `connexions`). Les requêtes
// envoyées pendant la fenêtre (la rafale et les 20 s qui suivent) portent
// `rafale:oui` : la latence de l'accueil s'y lit à part.
export const RAFALE_CONNEXIONS = Number(__ENV.RAFALE_CONNEXIONS || 0);
export const RAFALE_DEBUT_S = RAMP_S + Math.floor(HOLD_S / 2);
function pendantLaRafale() {
  const t = exec.instance.currentTestRunDuration / 1000 - RAFALE_DEBUT_S;
  return RAFALE_CONNEXIONS > 0 && t >= 0 && t < 30;
}

/** `montee` puis `palier` : seule la tenue est comptée par banc.sh. */
export function marquerPhase() {
  exec.vu.metrics.tags.phase =
    exec.instance.currentTestRunDuration < RAMP_S * 1000 ? 'montee' : 'palier';
  exec.vu.metrics.tags.flux = 'non';
}

const erreurs = new Counter('carlys_erreurs');

export const rand = (min, max) => min + Math.random() * (max - min);
export const chance = (p) => Math.random() < p;
export const pick = (list) => list[Math.floor(Math.random() * list.length)];
export const think = (min, max) => sleep(rand(min, max) * PAUSE);
export const vu = () => exec.vu.idInTest;
/** Un compte sur quatre a les droits premium (`semer.sql`). */
export const premium = () => vu() % 4 === 0;

/**
 * L'identifiant du compte n, comme `semer.sql` le dérive : md5 de
 * `banc-user-<n>`, aux chiffres de version (4) et de variante (8) d'un UUID v4.
 */
export function compte(n) {
  const h = crypto.md5(`banc-user-${n}`, 'hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`;
}

export function uuid() {
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 36; i += 1) {
    if (i === 8 || i === 13 || i === 18 || i === 23) out += '-';
    else if (i === 14) out += '4';
    else if (i === 19) out += hex[8 + Math.floor(Math.random() * 4)];
    else out += hex[Math.floor(Math.random() * 16)];
  }
  return out;
}

/** La session de la personne : `null` tant qu'elle n'a pas ouvert l'appli. */
export const etat = { session: null, refresh: null, debut: true, deconnecte: false };

function ip() {
  const n = vu();
  return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
}

export function params(name, extra = {}) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip(), ...extra.headers };
  if (etat.session && extra.auth !== false) headers.authorization = `Bearer ${etat.session.access}`;
  const tags = pendantLaRafale() ? { name, rafale: 'oui' } : { name };
  return { headers, tags, timeout: extra.timeout || '60s' };
}

export function ok(res, name, expected = [200]) {
  const attendus = Array.isArray(expected) ? expected : [expected];
  const passed = check(res, {
    [`${name} ${attendus.join('|')}`]: (r) => attendus.includes(r.status),
  });
  if (!passed) erreurs.add(1, { name, status: String(res.status) });
  return passed;
}

export function data(res) {
  try {
    return res.json('data');
  } catch {
    return null;
  }
}

export const get = (path, name, expected = 200) => {
  const res = http.get(`${URL}${path}`, params(name));
  ok(res, name, expected);
  return res;
};
export const send = (method, path, body, name, expected = [200, 201]) => {
  const res = http.request(
    method,
    `${URL}${path}`,
    body === null ? null : JSON.stringify(body),
    params(name),
  );
  ok(res, name, expected);
  return res;
};

function garder(tokens) {
  etat.session = { access: tokens.accessToken, at: Date.now() };
  etat.refresh = tokens.refreshToken;
}

export function login() {
  const email = `banc-${vu()}@carlys-bench.invalid`;
  const res = http.post(
    `${URL}/auth/login`,
    JSON.stringify({ email, password: PASSWORD, deviceName: 'banc k6', devicePlatform: 'android' }),
    params('login', { auth: false }),
  );
  if (ok(res, 'login')) garder(data(res).tokens);
}

/** Le jeton du semis (`<JETON_RT>-<n>`) au premier passage, le dernier reçu ensuite. */
export function refresh() {
  const refreshToken = etat.refresh || `${JETON_RT}-${vu()}`;
  const res = http.post(
    `${URL}/auth/refresh`,
    JSON.stringify({ refreshToken }),
    params('refresh', { auth: false }),
  );
  if (ok(res, 'refresh')) {
    garder(data(res));
    return;
  }
  // Comme l'appli : seul un REFUS du jeton (401) mène à l'écran de connexion.
  // Un serveur saturé (503, 429, coupure) garde la session, et l'appli
  // réessaiera à l'ouverture suivante — se reconnecter sur un 503 ajouterait
  // une rafale d'Argon2 à la saturation.
  etat.session = null;
  if (res.status === 401) {
    etat.refresh = null;
    etat.deconnecte = true;
  }
}

/** Ouvrir l'application : rafraîchir passé deux minutes, se connecter s'il le faut. */
export function ouvrir() {
  if ((etat.debut && LOGIN_FORCE) || etat.deconnecte) {
    // Sur l'écran de connexion : on y reste tant qu'elle n'aboutit pas.
    login();
    etat.deconnecte = etat.session === null;
  } else if (!etat.session || Date.now() - etat.session.at > 120_000) {
    refresh();
    if (etat.deconnecte) login();
  }
  etat.debut = false;
  if (etat.session) etat.deconnecte = false;
  return etat.session !== null;
}

export function deconnecter() {
  send('POST', '/auth/logout', null, 'logout', 204);
  etat.session = null;
  etat.refresh = null;
  etat.deconnecte = true;
}
