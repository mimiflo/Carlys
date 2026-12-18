import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { ResponseEnvelopeInterceptor } from '../common/interceptors/response-envelope.interceptor';
import { AppConfigModule } from '../config/app-config.module';
import { AppConfigService } from '../config/app-config.service';
import { journalPino } from './journal';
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
import { TrafficModule } from '../modules/traffic/traffic.module';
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
      useFactory: (config: AppConfigService) => journalPino(config),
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
    TrafficModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
  ],
})
export class AppModule {}
