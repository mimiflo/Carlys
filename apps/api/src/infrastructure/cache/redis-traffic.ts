import { type Redis } from 'ioredis';
import { publishTraffic, trafficWatched } from '../../common/traffic/traffic-channel';

/**
 * Chronomètre chaque commande du client Redis PARTAGÉ pour le flux en direct
 * de la console (ADR 0018) : une durée et une issue, ni la commande ni sa
 * clé. Un seul point pour la trentaine d'appelants (cache, quotas, sessions,
 * présence, file du coach) : tous passent par `sendCommand`.
 *
 * Les connexions du flux lui-même sont des copies (`duplicate()`), qui
 * n'héritent pas de ce chronomètre posé sur l'INSTANCE.
 */
export function instrumentRedisTraffic(client: Redis): void {
  const send = client.sendCommand.bind(client);
  client.sendCommand = (command, stream) => {
    if (trafficWatched()) {
      // On enveloppe `resolve` et `reject` plutôt que d'écouter la promesse :
      // un `.then(…, …)` marquerait le rejet comme traité, et un appel « tiré
      // sans attendre » qui ferait tomber la production passerait inaperçu
      // sur la recette.
      const startedAt = performance.now();
      const done = (ok: boolean): void => {
        publishTraffic({ kind: 'cache', ms: performance.now() - startedAt, ok });
      };
      const { resolve, reject } = command;
      command.resolve = (result: unknown) => {
        done(true);
        resolve(result);
      };
      command.reject = (error: Error) => {
        done(false);
        reject(error);
      };
    }
    return send(command, stream);
  };
}
