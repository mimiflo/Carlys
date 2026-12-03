import { z } from 'zod';

/**
 * Enveloppes de réponse communes à toute l'API Carlys.
 *
 * Succès : { data, meta, requestId }
 * Erreur  : { error: { code, message, details, requestId } }
 */

export const apiErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  /** Code-barres inconnu d'Open Food Facts (ou sans énergie) : saisir à la main. */
  'PRODUCT_NOT_FOUND',
  'CONFLICT',
  /**
   * Identifiant né sur l'appareil déjà porté par un AUTRE contenu : renvoyer
   * ne servira à rien, contrairement à un `CONFLICT` d'état qui passe.
   */
  'IDENTIFIER_CONFLICT',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
  /** Service debout mais saturé (file du coach pleine) : réessayer bientôt. */
  'SERVICE_BUSY',
  /**
   * Posé par Nginx (snippets/carlys-api-surcharge.conf) : l'API a reçu la
   * requête mais n'a pas répondu à temps. Elle a pu aboutir — vérifier avant
   * de recommencer, jamais de nouvel essai automatique.
   */
  'GATEWAY_TIMEOUT',
]);

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorDetailSchema = z.object({
  field: z.string().optional(),
  message: z.string(),
});

export type ApiErrorDetail = z.infer<typeof apiErrorDetailSchema>;

export const apiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: apiErrorCodeSchema,
    message: z.string(),
    details: z.array(apiErrorDetailSchema),
    requestId: z.string(),
  }),
});

export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;

export interface ApiSuccessEnvelope<TData, TMeta extends object = Record<string, never>> {
  data: TData;
  meta: TMeta;
  requestId: string;
}

/** Métadonnées de pagination par curseur. */
export const cursorPaginationMetaSchema = z.object({
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
  /**
   * Nombre total d'éléments que les filtres retiennent, toutes pages
   * confondues. FACULTATIF : seules les listes qui savent le calculer sans
   * frais déraisonnables le renseignent. Sans lui, un écran ne peut annoncer
   * que « 12+ » — ce que faisait la bibliothèque, qui en affichait « 12+ »
   * pour un groupe de trente-huit mouvements.
   */
  total: z.number().int().nonnegative().optional(),
});

export type CursorPaginationMeta = z.infer<typeof cursorPaginationMetaSchema>;
