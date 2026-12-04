// Banc de charge — les services TIERS, imités en local. Jamais le vrai :
// le banc ne doit ni solliciter Open Food Facts (service public, bénévole)
// ni dépendre d'un modèle de langage.
//
//   node faux/serveurs.mjs          (ports : FAUX_OFF_PORT 9301, FAUX_COACH_PORT 11434)
//
// • Open Food Facts (`GET /api/v2/product/<code>`) : 80 % des codes ont une
//   fiche, les autres sont inconnus (404, `status: 0`), comme la vraie base
//   pour des produits de rayon. Latence d'un service distant : 80 à 250 ms.
// • Un worker du coach compatible OpenAI (`/v1/models`,
//   `/v1/chat/completions`) qui imite un modèle servi par carte graphique :
//   premier jeton après COACH_TTFT_MS (1 500), puis COACH_TOKENS_S jetons par
//   seconde (30), réponses de 120 à 220 jetons. Le flux est un vrai SSE :
//   l'API garde la connexion du téléphone ouverte tout du long, c'est ce que
//   le banc mesure. La vision (scan d'assiette) répond un JSON d'aliments
//   après COACH_VISION_MS (4 000).
import { createServer } from 'node:http';

const OFF_PORT = Number(process.env.FAUX_OFF_PORT ?? 9301);
const COACH_PORT = Number(process.env.FAUX_COACH_PORT ?? 11434);
const TTFT_MS = Number(process.env.COACH_TTFT_MS ?? 1500);
const TOKENS_S = Number(process.env.COACH_TOKENS_S ?? 30);
const VISION_MS = Number(process.env.COACH_VISION_MS ?? 4000);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const between = (min, max) => min + Math.random() * (max - min);
const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const readBody = async (req) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body;
};

// L'AVANT-dernier chiffre décide (le dernier est la clé de contrôle EAN,
// calculée sur les autres : il ne se répartit pas au hasard), stable d'un
// appel à l'autre — le cache de l'API voit les mêmes réponses pour les mêmes
// codes.
const known = (code) => Number(code.at(-2)) % 5 !== 0;

createServer(async (req, res) => {
  const code = /^\/api\/v2\/product\/(\d{8,14})/.exec(req.url ?? '')?.[1];
  await wait(between(80, 250));
  if (code === undefined) return json(res, 400, { status: 0 });
  if (!known(code)) return json(res, 404, { status: 0, status_verbose: 'product not found' });
  json(res, 200, {
    status: 1,
    product: {
      product_name_fr: `Produit du banc ${code.slice(-4)}`,
      brands: 'Banc',
      serving_quantity: 30,
      product_quantity_unit: 'g',
      nutriments: {
        'energy-kcal_100g': 100 + (Number(code.slice(-3)) % 400),
        proteins_100g: 5,
        carbohydrates_100g: 40,
        fat_100g: 10,
      },
    },
  });
}).listen(OFF_PORT, '127.0.0.1');

const PHRASE =
  'Bonne séance ! Pense à bien t’hydrater, à dormir sept à huit heures et à ' +
  'manger assez de protéines pour récupérer. Demain, une marche légère aidera ' +
  'tes jambes à se détendre. ';

async function stream(res, tokens) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const send = (body) => res.write(`data: ${JSON.stringify(body)}\n\n`);
  await wait(TTFT_MS);
  const words = PHRASE.repeat(4).split(' ');
  for (let i = 0; i < tokens && !res.destroyed; i += 1) {
    send({ choices: [{ index: 0, delta: { content: `${words[i % words.length]} ` } }] });
    await wait(1000 / TOKENS_S);
  }
  send({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
  send({
    choices: [],
    usage: { prompt_tokens: 1800, completion_tokens: tokens, total_tokens: 1800 + tokens },
  });
  res.end('data: [DONE]\n\n');
}

createServer(async (req, res) => {
  if (req.method === 'GET' && req.url?.endsWith('/models')) {
    return json(res, 200, { object: 'list', data: [{ id: 'banc', object: 'model' }] });
  }
  if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) return json(res, 404, {});
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    // Un corps illisible ne fait pas tomber le faux worker (et le banc avec).
    return json(res, 400, { error: { message: 'corps JSON illisible' } });
  }
  const tokens = Math.round(between(120, 220));
  if (body.response_format?.type === 'json_schema') {
    await wait(VISION_MS);
    const aliments = [
      { nom: 'Riz blanc, cuit', grammes: 150 },
      { nom: 'Poulet, filet, cuit', grammes: 120 },
    ];
    return json(res, 200, {
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: JSON.stringify({ aliments }) },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 },
    });
  }
  if (body.stream) return stream(res, tokens);
  await wait(TTFT_MS + (tokens * 1000) / TOKENS_S);
  json(res, 200, {
    choices: [{ index: 0, message: { role: 'assistant', content: PHRASE }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1800, completion_tokens: tokens, total_tokens: 1800 + tokens },
  });
}).listen(COACH_PORT, '127.0.0.1');

console.log(`faux Open Food Facts :${OFF_PORT}, faux worker du coach :${COACH_PORT}`);
