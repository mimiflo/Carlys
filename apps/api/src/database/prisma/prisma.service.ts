import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { type Prisma, PrismaClient } from '@prisma/client';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { publishTraffic } from '../../common/traffic/traffic-channel';
import { AppConfigService } from '../../config/app-config.service';

/**
 * `$on('query')` n'est typé que pour un client construit avec `log` dans son
 * PARAMÈTRE DE TYPE ; la classe garde le type ordinaire que tout le code
 * partage, et ce seul appel passe par cette vue.
 */
interface QueryEvents {
  $on(event: 'query', callback: (event: Prisma.QueryEvent) => void): void;
}

/**
 * Unique point d'accès Prisma. Les contrôleurs ne l'utilisent jamais
 * directement : seuls les repositories/services de domaine y accèdent.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(
    config: AppConfigService,
    @InjectPinoLogger(PrismaService.name)
    private readonly logger: PinoLogger,
  ) {
    super({
      datasourceUrl: config.databaseUrl,
      // Flux en direct (ADR 0018) : la durée de chaque requête SQL, jamais son
      // texte. Prisma n'émet ces évènements que si on les lui demande ici.
      ...(config.liveTrafficEnabled ? { log: [{ emit: 'event', level: 'query' }] } : {}),
    });
    if (config.liveTrafficEnabled) {
      (this as unknown as QueryEvents).$on('query', (event) => {
        publishTraffic({ kind: 'db', ms: event.duration, ok: true });
      });
    }
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.$connect();
      this.logger.info('Connexion PostgreSQL établie');
    } catch (error) {
      // L'application démarre quand même : /health/ready signalera la panne
      // et Prisma retentera la connexion à la prochaine requête.
      this.logger.error(
        { err: error },
        'Connexion PostgreSQL impossible au démarrage — readiness dégradée',
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
