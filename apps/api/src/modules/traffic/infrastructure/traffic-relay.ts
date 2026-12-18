import { type TrafficBatch, trafficBatchSchema, trafficEventSchema } from '@carlys/api-contracts';
import {
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { type Redis } from 'ioredis';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import { AppConfigService } from '../../../config/app-config.service';
import { RedisService } from '../../../infrastructure/cache/redis.service';
import {
  TRAFFIC_MAX_MESSAGE_BYTES,
  TRAFFIC_MAX_STREAMS,
  TRAFFIC_REDIS_CHANNEL,
} from '../traffic.constants';

export type TrafficListener = (batch: TrafficBatch) => void;

/** Un flux ouvert : où envoyer les lots, et comment le fermer. */
interface Stream {
  send: TrafficListener;
  end: () => void;
}

/**
 * L'enveloppe d'un lot, ses évènements lus un par un : un évènement illisible
 * ne doit pas emporter les comptes du lot avec lui.
 */
const envelopeSchema = trafficBatchSchema.extend({ events: z.array(z.unknown()) });

/**
 * Relaie aux consoles ouvertes sur CET exemplaire les lots de TOUS les
 * exemplaires (Redis pub/sub). L'abonnement n'existe que tant qu'une console
 * regarde : la connexion d'écoute s'ouvre au premier flux, se ferme au dernier.
 *
 * Cet abonnement est AUSSI le signal « quelqu'un regarde » de tous les
 * collecteurs (`PUBSUB NUMSUB`) : s'abonner au canal des lots hors d'un flux
 * ouvert allumerait la mesure sur tous les exemplaires.
 */
@Injectable()
export class TrafficRelay implements OnModuleDestroy {
  private readonly streams = new Set<Stream>();
  private subscriber?: Redis;
  private closing = false;

  constructor(
    private readonly config: AppConfigService,
    private readonly redis: RedisService,
    @InjectPinoLogger(TrafficRelay.name)
    private readonly logger: PinoLogger,
  ) {}

  /**
   * Inscrit un flux et rend de quoi le désinscrire. Refuse AVANT tout octet
   * envoyé, donc avec un vrai statut : 404 si le flux est coupé sur cet
   * environnement, 503 pendant l'arrêt de l'exemplaire (la console se
   * reconnecte ailleurs), 429 au-delà de `TRAFFIC_MAX_STREAMS`.
   */
  open(send: TrafficListener, end: () => void): () => void {
    if (!this.config.liveTrafficEnabled) {
      throw new NotFoundException('Le flux en direct est coupé sur cet environnement.');
    }
    if (this.closing) {
      throw new ServiceUnavailableException('Cet exemplaire de l’API s’arrête.');
    }
    if (this.streams.size >= TRAFFIC_MAX_STREAMS) {
      throw new HttpException('Trop de flux en direct ouverts.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const stream: Stream = { send, end };
    this.streams.add(stream);
    this.subscriber ??= this.listen();
    return () => {
      this.streams.delete(stream);
      if (this.streams.size === 0) {
        this.stopListening();
      }
    };
  }

  /**
   * L'arrêt de l'exemplaire ferme les flux ouverts : sans cela, le serveur
   * HTTP attendrait qu'un administrateur quitte la page pour s'arrêter, et le
   * déploiement finirait par tuer l'exemplaire avant ses derniers drainages.
   */
  onModuleDestroy(): void {
    this.closing = true;
    this.endAll();
  }

  private listen(): Redis {
    const subscriber = this.redis.getClient().duplicate();
    subscriber.on('error', (error) => {
      this.logger.warn({ err: error }, "Flux en direct : connexion d'écoute Redis en erreur");
    });
    subscriber.on('message', (_channel: string, message: string) => this.dispatch(message));
    subscriber.subscribe(TRAFFIC_REDIS_CHANNEL).catch((error: unknown) => {
      // Fermée entre-temps (le dernier flux est parti) : rien d'anormal.
      if (this.subscriber !== subscriber) return;
      // Abonné à rien, la page dirait « En direct » sans jamais rien recevoir :
      // on ferme les flux, la console se reconnecte et réessaie.
      this.logger.warn({ err: error }, 'Flux en direct : abonnement Redis impossible');
      this.endAll();
    });
    return subscriber;
  }

  private dispatch(message: string): void {
    const batch = message.length > TRAFFIC_MAX_MESSAGE_BYTES ? undefined : readBatch(message);
    if (batch === undefined) {
      this.logger.warn('Flux en direct : lot illisible ignoré');
      return;
    }
    for (const stream of this.streams) {
      stream.send(batch);
    }
  }

  private endAll(): void {
    const streams = [...this.streams];
    this.streams.clear();
    this.stopListening();
    for (const stream of streams) {
      stream.end();
    }
  }

  private stopListening(): void {
    const subscriber = this.subscriber;
    this.subscriber = undefined;
    subscriber?.disconnect();
  }
}

/** Un lot valide, ses évènements illisibles écartés (et comptés dans `dropped`). */
function readBatch(message: string): TrafficBatch | undefined {
  let json: unknown;
  try {
    json = JSON.parse(message);
  } catch {
    return undefined;
  }
  const envelope = envelopeSchema.safeParse(json);
  if (!envelope.success) {
    return undefined;
  }
  const events = envelope.data.events.flatMap((raw) => {
    const event = trafficEventSchema.safeParse(raw);
    return event.success ? [event.data] : [];
  });
  return {
    ...envelope.data,
    events,
    dropped: envelope.data.dropped + envelope.data.events.length - events.length,
  };
}
