import { spawn } from 'node:child_process';
import { join } from 'node:path';

/**
 * Le journal s'écrit par paquets de 4 Kio (journal.ts) : une ligne peut donc
 * attendre en mémoire. Au déploiement, le conteneur reçoit SIGTERM ; si le
 * processus meurt par le signal, l'évènement `exit` ne se déclenche pas et
 * pino ne vide pas son tampon — les dernières lignes, souvent celles qui
 * expliquent l'arrêt, disparaissent. Ce test lance une vraie application
 * Nest dans un processus enfant, lui envoie SIGTERM, et lit sa sortie.
 */
describe('journal à l’arrêt', () => {
  it('une ligne encore en tampon est écrite au SIGTERM', async () => {
    const enfant = spawn(
      process.execPath,
      [
        '-r',
        'ts-node/register/transpile-only',
        join(__dirname, '../../test/fixtures/arret/journal-a-l-arret.ts'),
      ],
      { cwd: join(__dirname, '../..'), env: { ...process.env, NODE_ENV: 'production' } },
    );
    let sortie = '';
    enfant.stdout.on('data', (morceau: Buffer) => (sortie += morceau.toString()));
    await new Promise<void>((pret, echec) => {
      enfant.stderr.on('data', (morceau: Buffer) => {
        if (morceau.toString().includes('pret')) pret();
      });
      enfant.on('exit', () => echec(new Error(`l’enfant est sorti avant d’être prêt : ${sortie}`)));
    });
    // Le signal part aussitôt : la ligne est encore dans le tampon (le
    // vidage périodique ne passe qu'une fois par seconde).
    const fin = new Promise<number | null>((resolu) => enfant.on('exit', (code) => resolu(code)));
    enfant.kill('SIGTERM');
    await fin;

    expect(sortie).toContain('ligne-en-tampon');
  }, 30_000);
});
