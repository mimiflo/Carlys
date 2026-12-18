import { z } from 'zod';

/**
 * Flux en direct (`GET /api/v1/admin/traffic/stream`, ADR 0018) : ce que
 * l'API laisse voir de son trafic à la console d'administration.
 *
 * Rien qui permette de reconnaître quelqu'un : ni identifiant, ni adresse,
 * ni chemin réel (le MOTIF de route seulement), ni hôte d'un service tiers.
 */

/** Ce que l'évènement mesure : une requête entrante, ou un appel de l'API. */
export const TRAFFIC_KINDS = [
  'http',
  'db',
  'cache',
  'storage',
  'llm',
  'payment',
  'push',
  'email',
  'food',
  'identity',
] as const;
export const trafficKindSchema = z.enum(TRAFFIC_KINDS);
export type TrafficKind = z.infer<typeof trafficKindSchema>;

/**
 * D'où vient une requête entrante : l'appli mobile, la console, une page web
 * publique (ouverte depuis un e-mail), ou un webhook d'un service tiers.
 */
export const TRAFFIC_SOURCES = ['mobile', 'admin', 'web', 'webhook'] as const;
export const trafficSourceSchema = z.enum(TRAFFIC_SOURCES);
export type TrafficSource = z.infer<typeof trafficSourceSchema>;

/**
 * Méthodes HTTP montrées telles quelles ; toute autre (Node en accepte une
 * trentaine, `UNSUBSCRIBE` compris) devient `OTHER` : une méthode exotique
 * envoyée par n'importe qui ne doit pas rendre un lot illisible.
 */
export const TRAFFIC_METHODS = [
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
  'OTHER',
] as const;
export const trafficMethodSchema = z.enum(TRAFFIC_METHODS);
export type TrafficMethod = z.infer<typeof trafficMethodSchema>;

/** Évènements détaillés par lot, au plus (le serveur en envoie 40) : une borne pour qui lit le canal. */
export const MAX_TRAFFIC_EVENTS = 100;

export const trafficEventSchema = z.object({
  kind: trafficKindSchema,
  /** Durée en millisecondes (jusqu'aux en-têtes de la réponse pour un appel sortant). */
  ms: z.number().nonnegative(),
  ok: z.boolean(),
  /** Requêtes entrantes seulement. */
  source: trafficSourceSchema.optional(),
  method: trafficMethodSchema.optional(),
  /** Motif de la route (`/api/v1/users/:id`), jamais le chemin réel. */
  route: z.string().max(200).optional(),
  status: z.number().int().optional(),
});
export type TrafficEvent = z.infer<typeof trafficEventSchema>;

const countsSchema = z.partialRecord(trafficKindSchema, z.number().int().nonnegative());

/**
 * Un lot : ce qu'UN exemplaire de l'API a vu pendant une fenêtre.
 * `counts` et `errors` sont exacts ; `events` en est un échantillon, et
 * `dropped` dit combien d'évènements n'y figurent pas.
 */
export const trafficBatchSchema = z.object({
  at: z.number(),
  windowMs: z.number().int().positive(),
  counts: countsSchema,
  errors: countsSchema,
  events: z.array(trafficEventSchema).max(MAX_TRAFFIC_EVENTS),
  dropped: z.number().int().nonnegative(),
});
export type TrafficBatch = z.infer<typeof trafficBatchSchema>;
