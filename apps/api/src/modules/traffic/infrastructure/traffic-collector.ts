import { type TrafficEvent } from '@carlys/api-contracts';
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { type Redis } from 'ioredis';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { TRAFFIC_CHANNEL_NAME } from '../../../common/traffic/traffic-channel';
import { AppConfigService } from '../../../config/app-config.service';
import { RedisService } from '../../../infrastructure/cache/redis.service';
import { TrafficWindow } from '../domain/traffic-window';
import { TRAFFIC_BATCH_MS, TRAFFIC_REDIS_CHANNEL } from '../traffic.constants';

/**
 * Le collecteur d'UN exemplaire : il écoute le canal interne, regroupe par
 * quart de seconde et publie chaque lot non vide dans Redis, où l'exemplaire
 * qui sert la console le relaie (`TrafficRelay`).
 *
 * Désactivé (`LIVE_TRAFFIC_ENABLED=false`), il ne s'abonne à rien : aucun
 * point de mesure ne construit alors le moindre évènement.
 *
 * Sa connexion Redis est une COPIE du client partagé : le chronomètre posé
 * sur celui-ci (`instrumentRedisTraffic`) ne la suit pas, sans quoi chaque lot
 * publié serait une commande à compter dans le lot suivant.
 */
@Injectable()
export class TrafficCollector implements OnModuleInit, OnModuleDestroy {
  private readonly window = new TrafficWindow(Date.now());
  private publisher?: Redis;
  private timer?: NodeJS.Timeout;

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
    this.publisher = this.redis.getClient().duplicate();
    this.publisher.on('error', (error) => {
      this.logger.warn({ err: error }, 'Flux en direct : connexion de publication Redis en erreur');
    });
    subscribe(TRAFFIC_CHANNEL_NAME, this.collect);
    this.timer = setInterval(() => this.flush(), TRAFFIC_BATCH_MS);
    this.timer.unref();
  }

  /** Publie la fenêtre écoulée ; ne fait rien si elle est vide. */
  flush(now: number = Date.now()): void {
    const batch = this.window.drain(now);
    if (batch === undefined || this.publisher === undefined) {
      return;
    }
    this.publisher.publish(TRAFFIC_REDIS_CHANNEL, JSON.stringify(batch)).catch((error: unknown) => {
      this.logger.warn({ err: error }, 'Flux en direct : lot non publié');
    });
  }

  onModuleDestroy(): void {
    unsubscribe(TRAFFIC_CHANNEL_NAME, this.collect);
    clearInterval(this.timer);
    this.publisher?.disconnect();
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
