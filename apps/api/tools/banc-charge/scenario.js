// Banc de charge de l'API — scénario k6 (https://k6.io). Un utilisateur
// virtuel (VU) = une personne qui a l'application ouverte.
//
//   k6 run -e URL=http://127.0.0.1:8080 -e VUS=200 scenario.js
//
// Ne se lance pas seul : `banc.sh` monte les paliers, échantillonne la
// machine et la base, et range les résultats ; `local.sh` monte la pile.
// Comptes : `semer.sql` (banc-<n>@carlys-bench.invalid, le VU n prend le
// compte n), sessions remises à neuf avant chaque palier (`sessions.sql`).
//
// TOUTES les routes de l'application, dosées comme un usage réel — routes
// et corps lus dans les contrôleurs et les e2e, un fichier par domaine dans
// parcours/. À chaque ouverture de l'application :
//   • rafraîchir le jeton (une personne ne se reconnecte pas ; 1 sur 20 se
//     déconnecte et repasse par Argon2 à l'ouverture suivante) ;
//   • les lectures de l'accueil, en parallèle ;
//   • puis UNE activité, au hasard : séance 30 % (file de synchronisation,
//     envois rejoués compris), nutrition 25 % (recherche, code-barres, photo,
//     scan d'assiette), progression 15 % (stats, mesures, mensurations),
//     communauté 12 %, modèles et catalogue 8 %, coach en flux 5 % (premium),
//     compte et notifications 5 % ;
//   • Health Connect : 10 % importent leurs 30 jours de pesées à la première
//     ouverture, puis renvoient les 7 derniers jours de temps en temps.
// À côté : trois administrateurs sur les pages lourdes du back-office, et des
// webhooks d'abonnement signés (scénarios `admin` et `webhooks`).
//
// MODE=rafale : tout le monde ouvre l'application dans la même fenêtre de
// RAFALE_S secondes (une notification, le pic du matin) ; RAFALE_LOGIN=1 :
// et chacun se CONNECTE (Argon2) au lieu de rafraîchir.
// RAFALE_CONNEXIONS=N : pendant la tenue, N connexions Argon2 en 10 s par
// d'autres comptes ; ce qui part pendant ce temps porte `rafale:oui`.
//
// Chaque VU a SA propre adresse (X-Forwarded-For, 10.x.y.z) : la limite par
// adresse mesurerait sinon le limiteur, pas l'API. L'API doit donc faire
// confiance à un saut de plus que le banc n'en a (2 derrière Nginx).
//
// La mesure ne compte que la TENUE : la montée porte `phase:montee`. Le flux
// du coach (`flux:oui`) est résumé à part : une réponse de 5 à 10 s, voulue,
// noierait la latence de tout le reste — la mise à l'échelle l'écarte aussi.
import {
  chance,
  get,
  HOLD_S,
  marquerPhase,
  ouvrir,
  login,
  pick,
  premium,
  RAFALE_CONNEXIONS,
  RAFALE_DEBUT_S,
  RAMP_S,
  think,
  VUS,
} from './lib.js';
import { accueil, exercices } from './parcours/accueil.js';
import { coach } from './parcours/coach.js';
import { communaute, compteEtNotifications } from './parcours/communaute.js';
import { admin, webhooks } from './parcours/fond.js';
import { nutrition, scan } from './parcours/nutrition.js';
import { progression, santeConnectee } from './parcours/progression.js';
import { modeles, seance } from './parcours/seance.js';

export { admin, webhooks };

/** Une connexion de la rafale (RAFALE_CONNEXIONS) : un compte que nul VU n'ouvre. */
export function connexion() {
  marquerPhase();
  login();
}

const ROUTES = [
  'login',
  'refresh',
  'logout',
  'accueil',
  'exercices',
  'exercice',
  'seance_creer',
  'serie',
  'serie_corriger',
  'seance_cloturer',
  'seance_effort',
  'seance_creer_rejeu',
  'serie_rejeu',
  'seance_cloturer_rejeu',
  'modeles',
  'programmes',
  'modele_enregistrer',
  'aliments',
  'code_barres',
  'repas_ajouter',
  'repas_photo',
  'repas_jour',
  'scan_envoyer',
  'scan_suivre',
  'stats_periode',
  'stats_vie',
  'frise',
  'stats_exercice',
  'mesures',
  'mesure_ajouter',
  'sante_import',
  'communaute',
  'ligue',
  'ligue_rejoindre',
  'encourager',
  'defis',
  'quiz',
  'compte',
  'notifications_regler',
  'jeton_appareil',
  'coach_lire',
  'coach_conversation',
  'coach_flux',
  'admin',
  'webhook',
];

export const options = {
  scenarios: {
    appli: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: `${RAMP_S}s`, target: VUS },
        { duration: `${HOLD_S}s`, target: VUS },
      ],
      gracefulRampDown: '5s',
      gracefulStop: '30s',
    },
    admin: {
      executor: 'constant-vus',
      exec: 'admin',
      vus: Number(__ENV.ADMINS || 3),
      duration: `${RAMP_S + HOLD_S}s`,
    },
    webhooks: {
      executor: 'constant-arrival-rate',
      exec: 'webhooks',
      rate: 1,
      timeUnit: '2s',
      duration: `${RAMP_S + HOLD_S}s`,
      preAllocatedVUs: 2,
    },
    ...(RAFALE_CONNEXIONS > 0 && {
      connexions: {
        executor: 'constant-arrival-rate',
        exec: 'connexion',
        rate: RAFALE_CONNEXIONS,
        timeUnit: '10s',
        duration: '10s',
        startTime: `${RAFALE_DEBUT_S}s`,
        preAllocatedVUs: RAFALE_CONNEXIONS,
      },
    }),
  },
  // Les seuils ne jugent rien (banc.sh juge) : ils font seulement apparaître
  // chaque sous-mesure dans le résumé JSON.
  thresholds: Object.fromEntries([
    ['http_req_duration{phase:palier,flux:non}', ['p(95)<1e9']],
    ['http_req_failed{phase:palier}', ['rate<=1']],
    ['http_reqs{phase:palier}', ['count>=0']],
    // Ce qui échoue, par statut : 503 = délestage (refus propre), 502/504 =
    // Nginx n'a pas eu de réponse (effondrement), 0 = pas de réponse du tout.
    ...['palier', 'montee'].flatMap((phase) =>
      ['0', '429', '502', '503', '504'].map((status) => [
        `http_reqs{phase:${phase},status:${status}}`,
        ['count>=0'],
      ]),
    ),
    ['http_req_duration{name:login}', ['p(95)<1e9']],
    // La montée, c'est la rafale : Argon2 et l'accueil contre tout le reste.
    ['http_req_duration{phase:montee,name:login}', ['p(95)<1e9']],
    ['http_req_duration{phase:montee,name:refresh}', ['p(95)<1e9']],
    ['http_req_duration{phase:montee,name:accueil}', ['p(95)<1e9']],
    ['http_req_duration{phase:montee,flux:non}', ['p(95)<1e9']],
    ['http_req_failed{phase:montee}', ['rate<=1']],
    ...ROUTES.map((name) => [`http_req_duration{phase:palier,name:${name}}`, ['p(95)<1e9']]),
    // Pendant une rafale de connexions (RAFALE_CONNEXIONS) : l'accueil et
    // tout le reste, à côté des connexions elles-mêmes.
    ['http_req_duration{rafale:oui,name:accueil}', ['p(95)<1e9']],
    ['http_req_duration{rafale:oui,name:login}', ['p(95)<1e9']],
    ['http_req_duration{rafale:oui,flux:non}', ['p(95)<1e9']],
    ['http_req_failed{rafale:oui}', ['rate<=1']],
    ...['200', '503'].flatMap((status) => [
      [`http_reqs{rafale:oui,name:login,status:${status}}`, ['count>=0']],
      [`http_reqs{rafale:oui,name:accueil,status:${status}}`, ['count>=0']],
    ]),
  ]),
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
  // Trois connexions par appareil au plus, comme un client HTTP/1.1 : au-delà,
  // un VU en ouvrait six, et k6 butait sur la limite de descripteurs du
  // système (ulimit -n) bien avant l'API.
  batchPerHost: 3,
};

let santeImportee = false;

function catalogue() {
  const list = exercices();
  for (let i = 0; i < 3 && list.length > 0; i += 1) {
    think(4, 10);
    get(`/exercises/${pick(list).slug}`, 'exercice');
  }
}

function activite() {
  const roll = Math.random();
  if (roll < 0.3) return seance();
  if (roll < 0.55) {
    nutrition();
    if (premium() && chance(0.1)) scan();
    return;
  }
  if (roll < 0.7) return progression();
  if (roll < 0.82) return communaute();
  if (roll < 0.9) return chance(0.5) ? modeles() : catalogue();
  if (roll < 0.95) return premium() ? coach() : communaute();
  return compteEtNotifications();
}

export default function () {
  marquerPhase();
  if (!ouvrir()) return think(5, 10);
  accueil();
  if (!santeImportee && chance(0.1)) {
    santeConnectee(true);
    santeImportee = true;
  } else if (santeImportee && chance(0.05)) {
    santeConnectee(false);
  }
  think(3, 8);
  activite();
  // L'application reste ouverte ou se referme ; elle sera rouverte plus tard.
  think(10, 30);
}
