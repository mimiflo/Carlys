/**
 * Processus ENFANT de `src/app/journal.spec.ts` : une application Nest avec
 * le journal de production et l'arrêt de production, qui écrit UNE ligne
 * (bien sous les 4 Kio du tampon), annonce « prêt » sur stderr et attend son
 * SIGTERM. Le test vérifie que la ligne atteint stdout quand même.
 */
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Logger, LoggerModule } from 'nestjs-pino';
import { activerArretPropre } from '../../../src/app/configure-app';
import { journalPino } from '../../../src/app/journal';

@Module({
  imports: [LoggerModule.forRoot(journalPino({ logLevel: 'info', nodeEnv: 'production' }))],
})
class ModuleDuJournal {}

async function main(): Promise<void> {
  const app = await NestFactory.create(ModuleDuJournal, { bufferLogs: true });
  const logger = app.get(Logger);
  app.useLogger(logger);
  activerArretPropre(app);
  await app.init();
  logger.log('ligne-en-tampon');
  process.stderr.write('pret\n');
  // Rien d'autre ne tient la boucle : sans ce minuteur, le processus
  // finirait seul avant le signal.
  setInterval(() => undefined, 60_000);
}

void main();
