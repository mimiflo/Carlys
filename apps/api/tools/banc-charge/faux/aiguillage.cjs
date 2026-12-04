// Banc de charge — aiguillage chargé DANS l'API du banc (`node --require`),
// pour qu'elle parle aux services imités sans qu'une ligne de l'application
// change :
//   • les noms du réseau compose de la production (`minio`, `ollama`) se
//     résolvent en 127.0.0.1 : S3_ENDPOINT et COACH_API_BASE_URL gardent
//     leurs valeurs de production ;
//   • https://world.openfoodfacts.org (une constante de l'application) part
//     vers le faux Open Food Facts de `serveurs.mjs`. Le vrai n'est JAMAIS
//     sollicité : une autre adresse d'Open Food Facts lève, au lieu de sortir.
'use strict';
const dns = require('node:dns');

const LOCAUX = new Set(['minio', 'ollama']);
const lookup = dns.lookup;
dns.lookup = function (hostname, options, callback) {
  if (!LOCAUX.has(hostname)) return lookup.call(this, hostname, options, callback);
  const done = typeof options === 'function' ? options : callback;
  const all = typeof options === 'object' && options !== null && options.all;
  process.nextTick(() =>
    all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4),
  );
};

const OFF = 'https://world.openfoodfacts.org/';
const FAUX_OFF = `http://127.0.0.1:${process.env.FAUX_OFF_PORT ?? 9301}/`;
const fetchReel = globalThis.fetch;
globalThis.fetch = function (input, init) {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('openfoodfacts.org')) {
    // Une promesse REJETÉE, comme un vrai `fetch` en échec : une exception
    // synchrone échapperait aux `.catch()` de l'appelant.
    if (!url.startsWith(OFF)) {
      return Promise.reject(new Error(`banc : Open Food Facts réel refusé (${url})`));
    }
    return fetchReel.call(this, FAUX_OFF + url.slice(OFF.length), init);
  }
  return fetchReel.call(this, input, init);
};
