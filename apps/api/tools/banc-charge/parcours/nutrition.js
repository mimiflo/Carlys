// La nutrition : recherche CIQUAL pendant la frappe, code-barres (Open Food
// Facts, IMITÉ par faux/serveurs.mjs, servi surtout par le cache de l'API),
// ajout d'un repas, photo jointe, scan d'assiette (premium, modèle de vision
// imité), relecture du jour.
import http from 'k6/http';
import {
  chance,
  data,
  get,
  ok,
  params,
  pick,
  premium,
  rand,
  send,
  think,
  URL,
  uuid,
} from '../lib.js';
import { jourUtc } from './accueil.js';

const JPEG = open('../../../test/fixtures/jpeg/repas-exif-gps.jpg', 'b');

const RECHERCHES = [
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

// 400 produits de rayon : la plupart reviennent d'une personne à l'autre
// (cache chaud), un sur cinq est inconnu d'Open Food Facts.
function codeBarres() {
  const corps = `30176${String(Math.floor(rand(0, 400))).padStart(7, '0')}`;
  // La clé EAN-13 : l'API refuse un code dont la clé est fausse.
  const somme = [...corps].reduce(
    (total, chiffre, i) => total + Number(chiffre) * (i % 2 ? 3 : 1),
    0,
  );
  return corps + ((10 - (somme % 10)) % 10);
}

/** Un envoi de fichier : multipart, sans l'en-tête JSON des autres requêtes. */
function fichier(method, path, fields, name, expected) {
  const p = params(name, { timeout: '120s' });
  delete p.headers['content-type'];
  const res = http.request(
    method,
    `${URL}${path}`,
    { ...fields, file: http.file(JPEG, 'repas.jpg', 'image/jpeg') },
    p,
  );
  ok(res, name, expected);
  return res;
}

function repas(components, name) {
  const id = uuid();
  const res = send(
    'POST',
    '/nutrition/meals',
    { id, name, moment: 'LUNCH', eatenAt: new Date().toISOString(), components },
    'repas_ajouter',
    201,
  );
  return res.status === 201 ? id : null;
}

export function nutrition() {
  let mealId = null;
  if (chance(0.3)) {
    // Le code-barres : une fiche, et la saisie à la main si elle est inconnue.
    const res = get(`/nutrition/products/${codeBarres()}`, 'code_barres', [200, 404]);
    think(3, 8);
    const produit = res.status === 200 ? data(res) : null;
    const id = uuid();
    const body = {
      id,
      name: produit?.name || 'Produit saisi',
      moment: 'SNACK',
      eatenAt: new Date().toISOString(),
      kcal: 250,
    };
    mealId =
      send('POST', '/nutrition/meals', body, 'repas_ajouter', 201).status === 201 ? id : null;
  } else {
    const [prefix, query] = pick(RECHERCHES);
    get(`/nutrition/foods?q=${prefix}`, 'aliments');
    think(1, 3);
    const foods = data(get(`/nutrition/foods?q=${encodeURIComponent(query)}`, 'aliments')) || [];
    if (foods.length === 0) return;
    think(3, 8);
    mealId = repas(
      [{ id: uuid(), foodCode: pick(foods).code, quantityG: Math.round(rand(50, 300)) }],
      pick(foods).name,
    );
  }
  if (mealId !== null && chance(0.1)) {
    fichier('PUT', `/nutrition/meals/${mealId}/photo`, {}, 'repas_photo', [200, 201]);
  }
  get(`/nutrition/meals?${jourUtc()}`, 'repas_jour');
}

/** Le scan d'assiette : la photo part, l'appli interroge jusqu'au résultat. */
export function scan() {
  if (!premium()) return;
  const id = uuid();
  const res = fichier('POST', '/nutrition/meal-scans', { id }, 'scan_envoyer', [202, 429]);
  if (res.status !== 202) return;
  for (let i = 0; i < 10; i += 1) {
    think(1.5, 2.5);
    const etat = data(get(`/nutrition/meal-scans/${id}`, 'scan_suivre'));
    if (etat && etat.status !== 'PENDING') return;
  }
}
