// Les faux services du banc : ils ne tombent pas sur un corps illisible, et
// l'aiguillage refuse le vrai Open Food Facts comme un `fetch` refuse.
//
//   node --test apps/api/tools/banc-charge/tests/faux.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ici = join(dirname(fileURLToPath(import.meta.url)), '..');
const OFF = 39301;
const COACH = 39434;

test('le faux worker du coach répond 400 à un corps illisible, et continue', async (t) => {
  const serveurs = spawn(process.execPath, [join(ici, 'faux/serveurs.mjs')], {
    env: { ...process.env, FAUX_OFF_PORT: String(OFF), FAUX_COACH_PORT: String(COACH) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => serveurs.kill());
  await new Promise((pret) => serveurs.stdout.once('data', pret));

  const url = `http://127.0.0.1:${COACH}/v1/chat/completions`;
  const illisible = await fetch(url, { method: 'POST', body: '{pas du json' });
  assert.equal(illisible.status, 400);
  const modeles = await fetch(`http://127.0.0.1:${COACH}/v1/models`);
  assert.equal(modeles.status, 200);
});

test('l’aiguillage refuse le vrai Open Food Facts par une promesse rejetée', async () => {
  const fetchAvant = globalThis.fetch;
  try {
    createRequire(import.meta.url)(join(ici, 'faux/aiguillage.cjs'));
    let resultat;
    assert.doesNotThrow(() => {
      resultat = fetch('https://fr.openfoodfacts.org/api/v2/product/123');
    });
    await assert.rejects(resultat, /Open Food Facts réel refusé/);
  } finally {
    globalThis.fetch = fetchAvant;
  }
});
