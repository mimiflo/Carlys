import { type Params } from 'nestjs-pino';
import pino from 'pino';
import { type Options } from 'pino-http';
import { generateRequestId } from '../common/utilities/request-id';

/** Ce que le journal lit de la configuration. */
export interface ReglagesDuJournal {
  logLevel: string;
  nodeEnv: string;
}

/** Les options de nestjs-pino : niveau, identifiant de requête, masquage, destination. */
export function journalPino(config: ReglagesDuJournal): Params {
  const options: Options = {
    level: config.logLevel,
    genReqId: generateRequestId,
    autoLogging: {
      ignore: (request) =>
        request.url?.startsWith('/health') === true || request.url?.startsWith('/metrics') === true,
    },
    // Secrets de requête, puis, par précaution, toute adresse e-mail
    // qui atteindrait le journal sous un nom attendu : les appelants
    // journalisent une EMPREINTE (common/utilities/log-privacy.ts),
    // cette liste rattrape un oubli.
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'to',
        'email',
        '*.email',
        'identifier',
      ],
      remove: true,
    },
  };
  if (config.nodeEnv === 'development') {
    return {
      pinoHttp: {
        ...options,
        transport: {
          target: 'pino-pretty',
          options: { singleLine: true, translateTime: 'SYS:HH:MM:ss' },
        },
      },
    };
  }
  // Écriture ASYNCHRONE, par paquets de 4 Kio : la destination par défaut
  // écrit CHAQUE ligne par un appel système bloquant, sur le fil qui sert les
  // requêtes — 4,3 % du processeur d'un exemplaire au banc de charge
  // (docs/deployment/capacite.md), et davantage quand le tube de Docker vers
  // son journal ralentit.
  //
  // Ce qui attend dans le tampon en sort de trois façons :
  //   • dès 4 Kio accumulés (la charge) ;
  //   • au plus tard après une seconde (`periodicFlush`) — sans lui, un
  //     exemplaire au calme garderait ses dernières lignes indéfiniment ;
  //   • à la sortie du processus (évènement `exit`). C'est pourquoi l'arrêt
  //     sort par `process.exit` (`activerArretPropre`, configure-app.ts) : un
  //     processus tué par le signal ne déclenche pas `exit`, et perdrait les
  //     lignes qui expliquent l'arrêt. Seul un SIGKILL (dépassement de
  //     mémoire, délai de grâce épuisé) perd encore au plus une seconde.
  return {
    pinoHttp: [options, pino.destination({ sync: false, minLength: 4096, periodicFlush: 1000 })],
  };
}
