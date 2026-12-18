process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.DATABASE_URL ??= 'postgresql://carlys:carlys@localhost:5432/carlys_test';
process.env.REDIS_URL ??= 'redis://localhost:6379';
process.env.JWT_ACCESS_SECRET ??= 'secret-e2e-uniquement-32-caracteres-minimum';
// Le flux en direct n'existe que là où il est allumé (la recette) : cette
// suite l'allume, comme `staging.conf`, et rend à `afterAll` la valeur d'avant
// — les suites suivantes partagent ce processus, donc son environnement.
const liveTrafficBefore = process.env.LIVE_TRAFFIC_ENABLED;
process.env.LIVE_TRAFFIC_ENABLED = 'true';

import { type TrafficBatch, trafficBatchSchema } from '@carlys/api-contracts';
import { type INestApplication } from '@nestjs/common';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { type App } from 'supertest/types';
import { AppModule } from '../src/app/app.module';
import { configureApp } from '../src/app/configure-app';
import { trafficWatched } from '../src/common/traffic/traffic-channel';
import { createAdminAccount } from './support/admin-fixture';
import { adminSession } from './support/admin-session';

const ADMIN_PASSWORD = 'MotDePasseAdmin42!';
const STREAM = '/api/v1/admin/traffic/stream';
/** Le MOTIF de la route, seul à sortir : jamais l'identifiant demandé. */
const ROUTE = '/api/v1/exercises/:idOrSlug';

interface SseEvent {
  event: string;
  data: unknown;
}

/**
 * Lit le flux comme la console : `fetch` avec le jeton, le corps lu au fil
 * de l'eau, découpé en évènements SSE. [until] rend le premier évènement qui
 * satisfait le prédicat ; [close] coupe la connexion.
 */
async function openStream(url: string, token: string) {
  const aborter = new AbortController();
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: aborter.signal,
  });
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const pending: SseEvent[] = [];

  const next = async (): Promise<SseEvent> => {
    while (pending.length === 0) {
      const chunk = await reader?.read();
      if (chunk === undefined || chunk.done) throw new Error('flux terminé');
      buffer += decoder.decode(chunk.value, { stream: true });
      let cut = buffer.indexOf('\n\n');
      while (cut >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (event !== undefined && data !== undefined) {
          pending.push({ event, data: JSON.parse(data) as unknown });
        }
        cut = buffer.indexOf('\n\n');
      }
    }
    return pending.shift() as SseEvent;
  };

  return {
    response,
    /** Le premier évènement qui satisfait [predicate] ; coupe le flux et échoue après [ms]. */
    async until(predicate: (event: SseEvent) => boolean, ms = 10_000): Promise<SseEvent> {
      const deadline = setTimeout(() => aborter.abort(), ms);
      try {
        for (;;) {
          const event = await next();
          if (predicate(event)) return event;
        }
      } finally {
        clearTimeout(deadline);
      }
    },
    close: () => aborter.abort(),
  };
}

/**
 * Le flux en direct (ADR 0018) de bout en bout : gardes du back-office,
 * collecte d'une vraie requête, passage par Redis, et rien d'une donnée
 * d'utilisateur dans ce qui sort.
 */
describe('Flux en direct de la console (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let baseUrl: string;
  const watcherEmail = `e2e-flux-${randomUUID()}@carlys.test`;
  const supportEmail = `e2e-flux-support-${randomUUID()}@carlys.test`;
  const watcherRole = `e2e-flux-${randomUUID()}`;
  const supportRole = `e2e-flux-support-${randomUUID()}`;
  const server = () => request(app.getHttpServer());
  const session = async (email: string) =>
    (await adminSession(server, email, ADMIN_PASSWORD)).accessToken;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app as NestExpressApplication);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    await createAdminAccount(prisma, {
      email: watcherEmail,
      password: ADMIN_PASSWORD,
      roleSlug: watcherRole,
      permissions: ['traffic:read'],
    });
    await createAdminAccount(prisma, {
      email: supportEmail,
      password: ADMIN_PASSWORD,
      roleSlug: supportRole,
      permissions: ['user:read'],
    });
  });

  afterAll(async () => {
    await app.close();
    await prisma.auditLog.deleteMany({
      where: { adminUser: { email: { in: [watcherEmail, supportEmail] } } },
    });
    await prisma.adminUser.deleteMany({ where: { email: { in: [watcherEmail, supportEmail] } } });
    await prisma.adminRole.deleteMany({ where: { slug: { in: [watcherRole, supportRole] } } });
    await prisma.$disconnect();
    if (liveTrafficBefore === undefined) delete process.env.LIVE_TRAFFIC_ENABLED;
    else process.env.LIVE_TRAFFIC_ENABLED = liveTrafficBefore;
  });

  it('refuse sans session (401), et sans la permission `traffic:read` (403)', async () => {
    await server().get(STREAM).expect(401);
    const token = await session(supportEmail);
    await server().get(STREAM).set('Authorization', `Bearer ${token}`).expect(403);
  });

  // `PUBSUB NUMSUB` compte les abonnés de TOUT le serveur Redis : une console
  // `/flux` ouverte en local sur le même Redis ferait échouer ce test.
  it('personne ne regarde : aucun point de mesure ne travaille', async () => {
    await server().get('/health/ready');
    expect(trafficWatched()).toBe(false);
  });

  it("montre une vraie requête de l'appli : son motif de route et son statut, jamais l'identifiant", async () => {
    const token = await session(watcherEmail);
    const stream = await openStream(`${baseUrl}${STREAM}`, token);
    try {
      expect(stream.response.status).toBe(200);
      expect(stream.response.headers.get('content-type')).toContain('text/event-stream');
      await stream.until((event) => event.event === 'ready');

      // Une requête de l'appli, sans session, et la sonde de la base. La
      // mesure démarre quand le collecteur voit le relais abonné (deux
      // secondes au plus) : les requêtes sont rejouées jusqu'à ce qu'un lot
      // les montre, plutôt que de parier sur l'ordre d'arrivée.
      const exerciseId = randomUUID();
      const target = `${baseUrl}/api/v1/exercises/${exerciseId}`;
      const { status } = await fetch(target);
      const poke = setInterval(() => {
        void fetch(target);
        void fetch(`${baseUrl}/health/ready`);
      }, 300);
      let seen: SseEvent;
      let database: SseEvent;
      try {
        seen = await stream.until(
          (event) =>
            event.event === 'batch' &&
            (event.data as TrafficBatch).events.some((traffic) => traffic.route === ROUTE),
        );
        database = await stream.until(
          (event) => event.event === 'batch' && ((event.data as TrafficBatch).counts.db ?? 0) > 0,
        );
      } finally {
        clearInterval(poke);
      }
      expect(trafficWatched()).toBe(true);
      expect(trafficBatchSchema.parse(database.data).events).toContainEqual({
        kind: 'db',
        ms: expect.any(Number) as number,
        ok: true,
      });
      const batch = trafficBatchSchema.parse(seen.data);
      expect(batch.events.find((traffic) => traffic.route === ROUTE)).toEqual({
        kind: 'http',
        ms: expect.any(Number) as number,
        ok: true,
        source: 'mobile',
        method: 'GET',
        route: ROUTE,
        status,
      });
      expect(JSON.stringify(batch)).not.toContain(exerciseId);
      expect(batch.counts.http).toBeGreaterThanOrEqual(1);
    } finally {
      stream.close();
    }
  }, 20_000);
});
