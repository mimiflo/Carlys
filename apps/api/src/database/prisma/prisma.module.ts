import { Global, Module } from '@nestjs/common';
import { getLoggerToken, type PinoLogger } from 'nestjs-pino';
import { AppConfigService } from '../../config/app-config.service';
import { withTrafficTiming } from './prisma-traffic';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [
    {
      provide: PrismaService,
      inject: [AppConfigService, getLoggerToken(PrismaService.name)],
      // Flux en direct allumé : le client chronométré (`prisma-traffic.ts`),
      // sous le même jeton. Éteint : le client tel quel, sans extension.
      useFactory: (config: AppConfigService, logger: PinoLogger): PrismaService => {
        const client = new PrismaService(config, logger);
        return config.liveTrafficEnabled ? withTrafficTiming(client) : client;
      },
    },
  ],
  exports: [PrismaService],
})
export class PrismaModule {}
