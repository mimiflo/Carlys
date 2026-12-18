import { Controller, Get, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { type Response } from 'express';
import { Public } from '../../../../common/decorators/public.decorator';
import { sseEmitter, sseKeepAlive } from '../../../../common/http/sse';
import { AdminAuthGuard } from '../../../admin/presentation/guards/admin-auth.guard';
import {
  AdminPermissionsGuard,
  RequirePermissions,
} from '../../../admin/presentation/guards/admin-permissions.guard';
import { TrafficRelay } from '../../infrastructure/traffic-relay';
import { TRAFFIC_KEEPALIVE_MS, TRAFFIC_STREAM_LIFETIME_MS } from '../../traffic.constants';

/**
 * Flux en direct (ADR 0018) : la page « Flux en direct » de la console y lit,
 * en Server-Sent Events, la forme du trafic de tous les exemplaires de l'API.
 * Même RBAC que le reste du back-office, permission dédiée `traffic:read`.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Public()
@UseGuards(AdminAuthGuard, AdminPermissionsGuard)
@Controller('admin/traffic')
export class AdminTrafficController {
  constructor(private readonly relay: TrafficRelay) {}

  @Get('stream')
  @RequirePermissions('traffic:read')
  @ApiProduces('text/event-stream')
  @ApiOperation({
    summary: 'Flux en direct du trafic (SSE)',
    description:
      'Évènements `ready` (vide) puis `batch` (TrafficBatch) ; un commentaire `: ping` toutes les 15 s. ' +
      'Le flux se ferme après deux minutes : le client se reconnecte. 404 si le flux est coupé ' +
      'sur cet environnement, 503 pendant l’arrêt de l’exemplaire, 429 au-delà des flux simultanés permis.',
  })
  stream(@Res() response: Response): void {
    // La console a pu partir pendant les gardes (jeton, base) : sa socket est
    // déjà fermée, et un `close` attaché maintenant ne viendrait jamais.
    if (response.destroyed) return;
    const emit = sseEmitter(response);
    const close = this.relay.open(
      // Un lecteur trop lent ne fait pas grossir la mémoire : les lots se
      // perdent tant que son tampon déborde (les suivants les remplacent).
      (batch) => {
        if (!response.writableNeedDrain) emit('batch', batch);
      },
      () => response.end(),
    );
    // `ready` ne porte rien : il dit seulement que le flux est ouvert.
    emit('ready', {});
    const stopKeepAlive = sseKeepAlive(response, TRAFFIC_KEEPALIVE_MS);
    const lifetime = setTimeout(() => response.end(), TRAFFIC_STREAM_LIFETIME_MS);
    lifetime.unref();
    response.on('close', () => {
      clearTimeout(lifetime);
      stopKeepAlive();
      close();
    });
  }
}
