import { tracked, trafficWatched } from '../../common/traffic/traffic-channel';
import { type PrismaService } from './prisma.service';

/**
 * Flux en direct (ADR 0018) : chaque opération Prisma (une lecture, une
 * écriture, une requête brute), chronométrée et publiée sous `db` — mais
 * seulement pendant qu'une console regarde. Le reste du temps, l'extension
 * rend la requête telle quelle : son coût ne se distingue pas du bruit de
 * mesure, quand les évènements `query` de Prisma, eux, ne s'éteignent
 * jamais (+6 à 15 % de calcul par requête selon sa forme, mesurés le 18 décembre 2026).
 *
 * Une opération qui échoue part en rouge (`ok: false`) et son erreur repart
 * telle quelle. `$extends` rend un client dont le prototype EST [client] :
 * connexion, déconnexion et cycle de vie Nest restent les siens. Une seule
 * chose lui manque, et le transtypage le cache : `$on`, que Prisma y met à
 * `undefined`. Flux allumé, un `prisma.$on(…)` planterait : ne jamais en
 * écrire sur le client partagé.
 */
export function withTrafficTiming(client: PrismaService): PrismaService {
  return client.$extends({
    query: {
      $allOperations({ args, query }) {
        return trafficWatched() ? tracked('db', () => query(args)) : query(args);
      },
    },
  }) as unknown as PrismaService;
}
