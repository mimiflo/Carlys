import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import pino from 'pino';
import { type Options } from 'pino-http';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { ResponseEnvelopeInterceptor } from '../common/interceptors/response-envelope.interceptor';
import { generateRequestId } from '../common/utilities/request-id';
import { AppConfigModule } from '../config/app-config.module';
import { AppConfigService } from '../config/app-config.service';
import { PrismaModule } from '../database/prisma/prisma.module';
import { RedisModule } from '../infrastructure/cache/redis.module';
import { PresenceModule } from '../infrastructure/presence/presence.module';
import { ThrottlingModule } from '../infrastructure/throttling/throttling.module';
import { AdminModule } from '../modules/admin/admin.module';
import { MediaModule } from '../modules/media/media.module';
import { AuditModule } from '../modules/audit/audit.module';
import { AuthModule } from '../modules/auth/auth.module';
import { CoachModule } from '../modules/coach/coach.module';
import { CommunityModule } from '../modules/community/community.module';
import { ExercisesModule } from '../modules/exercises/exercises.module';
import { HealthModule } from '../modules/health/health.module';
import { MetricsModule } from '../modules/metrics/metrics.module';
import { NotificationsModule } from '../modules/notifications/notifications.module';
import { NutritionModule } from '../modules/nutrition/nutrition.module';
import { ProgressModule } from '../modules/progress/progress.module';
import { SubscriptionsModule } from '../modules/subscriptions/subscriptions.module';
import { UsersModule } from '../modules/users/users.module';
import { WebhooksModule } from '../modules/webhooks/webhooks.module';
import { WorkoutsModule } from '../modules/workout_sessions/workouts.module';
import { ProgramsModule } from '../modules/programs/programs.module';
import { WorkoutTemplatesModule } from '../modules/workout_templates/workout-templates.module';

@Module({
  imports: [
    AppConfigModule,
    LoggerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const options: Options = {
          level: config.logLevel,
          genReqId: generateRequestId,
          autoLogging: {
            ignore: (request) =>
              request.url?.startsWith('/health') === true ||
              request.url?.startsWith('/metrics') === true,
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
        // Écriture ASYNCHRONE, par paquets de 4 Kio : la destination par
        // défaut écrit CHAQUE ligne par un appel système bloquant, sur le fil
        // qui sert les requêtes — 4,3 % du processeur d'un exemplaire au banc
        // de charge (docs/deployment/capacite.md), et davantage quand le tube
        // de Docker vers son journal ralentit. pino vide le tampon à la
        // sortie du processus (arrêt normal comme `process.exit`).
        return { pinoHttp: [options, pino.destination({ sync: false, minLength: 4096 })] };
      },
    }),
    // La limitation de débit est décrite dans son propre module : le compteur
    // vit dans Redis, donc le même pour tous les réplicas de l'API.
    ThrottlingModule,
    PrismaModule,
    RedisModule,
    PresenceModule,
    AuditModule,
    HealthModule,
    MetricsModule,
    UsersModule,
    AuthModule,
    ExercisesModule,
    ProgramsModule,
    WorkoutTemplatesModule,
    WorkoutsModule,
    ProgressModule,
    NutritionModule,
    NotificationsModule,
    SubscriptionsModule,
    CoachModule,
    CommunityModule,
    WebhooksModule,
    AdminModule,
    MediaModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
  ],
})
export class AppModule {}
