// Banc de charge de l'API — scénario k6 (https://k6.io), un utilisateur
// virtuel (VU) = une personne qui a l'application ouverte.
//
//   k6 run -e URL=http://127.0.0.1:8080 -e VUS=200 scenario.js
//
// Ne se lance pas seul : `banc.sh` monte les paliers, échantillonne la
// machine et la base, et range les résultats. Comptes : `semer.sql`
// (banc-<n>@carlys-bench.invalid, le VU n prend le compte n).
//
// Ce qu'un VU fait, routes et corps lus dans les contrôleurs et les e2e :
//   • au démarrage, UNE connexion (Argon2) ; puis un rafraîchissement du jeton
//     à chaque ouverture de l'application passé deux minutes ;
//   • à chaque ouverture, les lectures de l'accueil, en parallèle comme le
//     téléphone (homeWarmup + synchronisation) ;
//   • puis, au hasard : une séance (catalogue, création, séries, clôture qui
//     recalcule les records — 40 %), un repas (recherche CIQUAL puis ajout —
//     40 %), ou une visite du catalogue (20 %).
// Pauses : celles d'une vraie personne, raccourcies (une série toutes les
// 15-30 s au lieu de 1-3 min de repos) ; `PAUSE` les multiplie.
// Ni coach (il a son banc : coach-bench), ni Open Food Facts (service tiers).
//
// Chaque VU a SA propre adresse (X-Forwarded-For, 10.x.y.z) : sans elle,
// toutes les requêtes partiraient d'une seule IP, et la limite par adresse
// (10 connexions par minute, 600 requêtes par minute) mesurerait le
// limiteur, pas l'API. L'API doit donc faire confiance à un saut de plus
// que le banc n'en a : TRUST_PROXY_HOPS=1 en direct, 2 derrière Nginx — le
// banc joue le rôle du proxy de bord.
//
// La mesure ne compte que le PALIER : les requêtes de la montée en charge
// (connexions en rafale comprises) portent `phase:montee` et sont résumées
// à part.
import exec from 'k6/execution';
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const URL = (__ENV.URL || 'http://127.0.0.1:8080').replace(/\/+$/, '') + '/api/v1';
const VUS = Number(__ENV.VUS || 50);
// Une connexion Argon2 toutes les 1/LOGINS_PAR_S secondes pendant la montée.
const RAMP_S = Math.max(30, Math.ceil(VUS / Number(__ENV.LOGINS_PAR_S || 10)));
// Assez long pour que les séances (6 à 12 séries) s'y CLÔTURENT.
const HOLD_S = Number(__ENV.TENUE_S || 300);
const PAUSE = Number(__ENV.PAUSE || 1);
const PASSWORD = __ENV.MOT_DE_PASSE || 'banc-charge-mot-de-passe';

const ROUTES = [
  'login',
  'refresh',
  'accueil',
  'exercices',
  'exercice',
  'seance_creer',
  'serie',
  'seance_cloturer',
  'aliments',
  'repas_ajouter',
  'repas_jour',
];

export const options = {
  scenarios: {
    palier: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: `${RAMP_S}s`, target: VUS },
        { duration: `${HOLD_S}s`, target: VUS },
      ],
      gracefulRampDown: '5s',
      gracefulStop: '30s',
    },
  },
  // Les seuils ne jugent rien (banc.sh juge) : ils font seulement apparaître
  // chaque sous-mesure dans le résumé JSON.
  thresholds: Object.fromEntries([
    ['http_req_duration{phase:palier}', ['p(95)<1e9']],
    ['http_req_failed{phase:palier}', ['rate<=1']],
    ['http_reqs{phase:palier}', ['count>=0']],
    ['http_req_duration{name:login}', ['p(95)<1e9']],
    // La montée, c'est la rafale de connexions : Argon2 contre tout le reste.
    ['http_req_duration{phase:montee,name:login}', ['p(95)<1e9']],
    ['http_req_duration{phase:montee,name:accueil}', ['p(95)<1e9']],
    ...ROUTES.map((name) => [`http_req_duration{phase:palier,name:${name}}`, ['p(95)<1e9']]),
  ]),
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
  // Trois connexions par appareil au plus, comme un client HTTP/1.1 : au-delà,
  // un VU en ouvrait six, et k6 butait sur la limite de descripteurs du
  // système (ulimit -n) bien avant l'API.
  batchPerHost: 3,
  discardResponseBodies: false,
};

const erreurs = new Counter('carlys_erreurs');

const FOODS = [
  ['po', 'poulet cuit'],
  ['ri', 'riz cuit'],
  ['po', 'pomme'],
  ['ya', 'yaourt nature'],
  ['pa', 'pates cuit'],
  ['oe', 'oeuf'],
  ['ba', 'banane'],
  ['sa', 'saumon fume'],
  ['pa', 'pain'],
  ['fr', 'fromage blanc'],
  ['le', 'lentilles'],
  ['th', 'thon'],
];

// État du VU (un module par VU dans k6).
let session = null; // { access, refresh, at }
let exercises = null;

const rand = (min, max) => min + Math.random() * (max - min);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const think = (min, max) => sleep(rand(min, max) * PAUSE);

function uuid() {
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

function clientIp() {
  const n = exec.vu.idInTest;
  return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
}

function params(name, auth = true) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': clientIp() };
  if (auth && session) headers.authorization = `Bearer ${session.access}`;
  return { headers, tags: { name } };
}

function ok(res, name, expected = 200) {
  const passed = check(res, { [`${name} ${expected}`]: (r) => r.status === expected });
  if (!passed) erreurs.add(1, { name, status: String(res.status) });
  return passed;
}

function body(res) {
  try {
    return res.json('data');
  } catch {
    return null;
  }
}

function login() {
  const email = `banc-${exec.vu.idInTest}@carlys-bench.invalid`;
  const res = http.post(
    `${URL}/auth/login`,
    JSON.stringify({ email, password: PASSWORD, deviceName: 'banc k6', devicePlatform: 'android' }),
    params('login', false),
  );
  if (!ok(res, 'login')) return false;
  const tokens = body(res).tokens;
  session = { access: tokens.accessToken, refresh: tokens.refreshToken, at: Date.now() };
  return true;
}

function refresh() {
  const res = http.post(
    `${URL}/auth/refresh`,
    JSON.stringify({ refreshToken: session.refresh }),
    params('refresh', false),
  );
  if (!ok(res, 'refresh')) {
    session = null; // reconnexion à l'ouverture suivante, comme l'appli
    return;
  }
  const tokens = body(res);
  session = { access: tokens.accessToken, refresh: tokens.refreshToken, at: Date.now() };
}

function todayBounds() {
  const from = new Date();
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + 86_400_000);
  return `from=${from.toISOString()}&to=${to.toISOString()}`;
}

function home() {
  const p = params('accueil');
  const responses = http.batch([
    ['GET', `${URL}/users/me`, null, p],
    ['GET', `${URL}/entitlements`, null, p],
    ['GET', `${URL}/progress/overview?period=week`, null, p],
    ['GET', `${URL}/progress/records`, null, p],
    ['GET', `${URL}/nutrition/metabolism`, null, p],
    ['GET', `${URL}/nutrition/meals?${todayBounds()}`, null, p],
    ['GET', `${URL}/community/feed`, null, p],
    ['GET', `${URL}/workout-sessions?limit=20`, null, p],
    ['GET', `${URL}/programs`, null, p],
  ]);
  responses.forEach((res) => ok(res, 'accueil'));
}

function catalogue() {
  const res = http.get(`${URL}/exercises?limit=50`, params('exercices'));
  // Les exercices premium renvoient au paywall (403) un compte gratuit :
  // le banc ne visite que ceux qu'il peut ouvrir.
  if (ok(res, 'exercices')) exercises = (body(res) || []).filter((e) => !e.isPremium);
  return exercises;
}

function workout() {
  const list = exercises || catalogue();
  if (!list || list.length === 0) return;
  const id = uuid();
  const started = new Date();
  const created = http.post(
    `${URL}/workout-sessions`,
    JSON.stringify({ id, name: 'Séance du banc', startedAt: started.toISOString() }),
    params('seance_creer'),
  );
  if (!ok(created, 'seance_creer', 201)) return;
  const chosen = [pick(list), pick(list), pick(list)];
  const sets = Math.floor(rand(6, 13));
  for (let position = 0; position < sets; position += 1) {
    think(15, 30);
    const exercise = chosen[Math.floor(position / 4) % chosen.length];
    const res = http.post(
      `${URL}/workout-sessions/${id}/sets`,
      JSON.stringify({
        id: uuid(),
        exerciseId: exercise.id,
        exerciseName: exercise.name,
        position,
        reps: Math.floor(rand(5, 13)),
        weightKg: Math.round(rand(20, 120)),
        completedAt: new Date().toISOString(),
      }),
      params('serie'),
    );
    ok(res, 'serie', 201);
  }
  think(5, 15);
  const closed = http.post(
    `${URL}/workout-sessions/${id}/complete`,
    JSON.stringify({ endedAt: new Date().toISOString() }),
    params('seance_cloturer'),
  );
  ok(closed, 'seance_cloturer');
}

function meal() {
  const [prefix, query] = pick(FOODS);
  // L'appli cherche pendant la frappe : un préfixe, puis le mot entier.
  ok(http.get(`${URL}/nutrition/foods?q=${prefix}`, params('aliments')), 'aliments');
  think(1, 3);
  const found = http.get(
    `${URL}/nutrition/foods?q=${encodeURIComponent(query)}`,
    params('aliments'),
  );
  if (!ok(found, 'aliments')) return;
  const foods = body(found) || [];
  if (foods.length === 0) return;
  think(3, 8);
  const res = http.post(
    `${URL}/nutrition/meals`,
    JSON.stringify({
      id: uuid(),
      name: pick(foods).name,
      moment: 'LUNCH',
      eatenAt: new Date().toISOString(),
      components: [
        { id: uuid(), foodCode: pick(foods).code, quantityG: Math.round(rand(50, 300)) },
      ],
    }),
    params('repas_ajouter'),
  );
  ok(res, 'repas_ajouter', 201);
  ok(http.get(`${URL}/nutrition/meals?${todayBounds()}`, params('repas_jour')), 'repas_jour');
}

function browse() {
  const list = catalogue();
  for (let i = 0; i < 3 && list && list.length > 0; i += 1) {
    think(4, 10);
    ok(http.get(`${URL}/exercises/${pick(list).slug}`, params('exercice')), 'exercice');
  }
}

export default function () {
  exec.vu.metrics.tags.phase =
    exec.instance.currentTestRunDuration < RAMP_S * 1000 ? 'montee' : 'palier';
  if (!session && !login()) {
    think(5, 10);
    return;
  }
  if (Date.now() - session.at > 120_000) refresh();
  if (!session) return;
  home();
  think(3, 8);
  const roll = Math.random();
  if (roll < 0.4) workout();
  else if (roll < 0.8) meal();
  else browse();
  // L'appli reste ouverte ou se referme ; elle sera rouverte plus tard.
  think(10, 30);
}
