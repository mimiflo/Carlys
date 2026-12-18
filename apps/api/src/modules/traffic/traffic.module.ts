import { Module } from '@nestjs/common';
import { AdminAccessModule } from '../admin/admin-access.module';
import { TrafficCollector } from './infrastructure/traffic-collector';
import { TrafficRelay } from './infrastructure/traffic-relay';
import { AdminTrafficController } from './presentation/http/admin-traffic.controller';

/**
 * Flux en direct (ADR 0018) : le collecteur de chaque exemplaire publie la
 * forme de son trafic dans Redis, le relais la sert à la console. Rien n'est
 * stocké, et désactivé (`LIVE_TRAFFIC_ENABLED=false`) rien n'écoute.
 * Importe `AdminAccessModule` pour les gardes du back-office.
 */
@Module({
  imports: [AdminAccessModule],
  controllers: [AdminTrafficController],
  providers: [TrafficCollector, TrafficRelay],
})
export class TrafficModule {}
