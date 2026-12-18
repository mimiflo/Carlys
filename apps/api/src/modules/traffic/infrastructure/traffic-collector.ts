import { type TrafficEvent } from '@carlys/api-contracts';
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { type Redis } from 'ioredis';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { TRAFFIC_CHANNEL_NAME } from '../../../common/traffic/traffic-channel';
import { AppConfigService } from '../../../config/app-config.service';
import { RedisService } from '../../../infrastructure/cache/redis.service';
import { TrafficWindow } from '../domain/traffic-window';
import {
  TRAFFIC_BATCH_MS,
  TRAFFIC_REDIS_CHANNEL,
  TRAFFIC_WATCH_GRACE_MS,
  TRAFFIC_WATCH_POLL_MS,
} from '../traffic.constants';

/**
 * Le collecteur d'UN exemplaire. Il ne mesure QUE pendant qu'une console
 * regarde, sur n'importe quel exemplaire : le relais n'est abonné au canal
 * des lots que dans ce cas, et `PUBSUB NUMSUB` le dit à tous. Personne ne
 * regarde : le collecteur n'écoute pas le canal interne, et chaque point de
 * mesure s'arrête à son test de `hasSubscribers` ; il ne reste que la
 * question posée à Redis toutes les deux secondes.
 *
 * Une console regarde : il écoute le canal interne, regroupe par quart de
 * seconde et publie chaque lot non vide dans Redis, où le relais le reprend.
 *
 * Sa connexion Redis est une COPIE du client partagé : le chronomètre posé
 * sur celui-ci (`instrumentRedisTraffic`) ne la suit pas, sans quoi chaque lot
 * publié, et chaque question, seraient des commandes à compter.
 */
@Injectable()
export class TrafficCollector implements OnModuleInit, OnModuleDestroy {
  private window = new TrafficWindow(Date.now());
  private publisher?: Redis;
  private poller?: NodeJS.Timeout;
  private flusher?: NodeJS.Timeout;
  private polling = false;
  private failing = false;
  private closed = false;
  private seenAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly config: AppConfigService,
    private readonly redis: RedisService,
    @InjectPinoLogger(TrafficCollector.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    if (!this.config.liveTrafficEnabled) {
      return;
    }
    // Une question à Redis échoue vite pendant une panne, quel que soit le
    // réglage du client partagé : sans quoi la mesure ne s'arrêterait plus.
    this.publisher = this.redis.getClient().duplicate({ maxRetriesPerRequest: 1 });
    this.publisher.on('error', (error) => {
      this.logger.warn({ err: error }, 'Flux en direct : connexion de publication Redis en erreur');
    });
    this.poller = setInterval(() => void this.poll(), TRAFFIC_WATCH_POLL_MS);
    this.poller.unref();
    void this.poll();
  }

  /** Une console regarde-t-elle ? Démarre ou arrête la mesure en conséquence. */
  private async poll(): Promise<void> {
    if (this.publisher === undefined || this.polling) {
      return;
    }
    this.polling = true;
    let watchers = 0;
    try {
      const [, count] = await this.publisher.pubsub('NUMSUB', TRAFFIC_REDIS_CHANNEL);
      watchers = Number(count);
      this.failing = false;
    } catch (error) {
      // Personne ne peut rien recevoir : la mesure s'arrêtera au bout du délai
      // de grâce. Signalé au premier échec d'une série (une commande refusée
      // n'est pas une panne de connexion, que rien d'autre ne dirait), puis
      // tu jusqu'au retour.
      if (this.failing) {
        this.logger.debug({ err: error }, 'Flux en direct : spectateurs toujours inconnus');
      } else {
        this.logger.warn(
          { err: error },
          'Flux en direct : impossible de savoir si une console regarde',
        );
      }
      this.failing = true;
    } finally {
      this.polling = false;
    }
    if (this.closed) {
      return; // arrêté pendant la question : ne rien rallumer
    }
    const now = Date.now();
    if (watchers > 0) {
      this.seenAt = now;
      this.start(now);
    } else if (now - this.seenAt >= TRAFFIC_WATCH_GRACE_MS) {
      this.stop();
    }
  }

  /** Publie la fenêtre écoulée ; ne fait rien si elle est vide. */
  private flush(now: number = Date.now()): void {
    const batch = this.window.drain(now);
    if (batch === undefined || this.publisher === undefined) {
      return;
    }
    this.publisher.publish(TRAFFIC_REDIS_CHANNEL, JSON.stringify(batch)).catch((error: unknown) => {
      this.logger.warn({ err: error }, 'Flux en direct : lot non publié');
    });
  }

  onModuleDestroy(): void {
    this.closed = true;
    clearInterval(this.poller);
    this.stop();
    this.publisher?.disconnect();
  }

  private start(now: number): void {
    if (this.flusher !== undefined) {
      return;
    }
    this.window = new TrafficWindow(now);
    subscribe(TRAFFIC_CHANNEL_NAME, this.collect);
    this.flusher = setInterval(() => this.flush(), TRAFFIC_BATCH_MS);
    this.flusher.unref();
    this.logger.info('Flux en direct : une console regarde, la mesure démarre');
  }

  private stop(): void {
    if (this.flusher === undefined) {
      return;
    }
    unsubscribe(TRAFFIC_CHANNEL_NAME, this.collect);
    clearInterval(this.flusher);
    this.flusher = undefined;
    this.logger.info('Flux en direct : plus personne ne regarde, la mesure s’arrête');
  }

  /**
   * Seul `publishTraffic`, typé, publie sur ce canal : le message EST un
   * `TrafficEvent`. Le valider ici coûterait un schéma par requête SQL ; la
   * fenêtre, elle, n'en recopie que les champs du contrat.
   */
  private readonly collect = (message: unknown): void => {
    this.window.add(message as TrafficEvent);
  };
}
