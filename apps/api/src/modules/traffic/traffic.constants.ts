/**
 * Réglages du flux en direct (ADR 0018). Des constantes, pas de la
 * configuration : ils règlent l'affichage, pas l'exploitation.
 */

/** Canal Redis où chaque exemplaire publie ses lots (distinct du canal interne). */
export const TRAFFIC_REDIS_CHANNEL = 'carlys:trafic:lots';
/** Une fenêtre par quart de seconde : assez vif pour la ville, assez rare pour Redis. */
export const TRAFFIC_BATCH_MS = 250;
/**
 * Durée de vie d'un flux. À son terme la connexion se ferme et la console se
 * reconnecte avec son jeton du moment : les gardes ne jouent qu'à
 * l'ouverture, une session révoquée ne garde donc pas le flux plus de deux
 * minutes.
 */
export const TRAFFIC_STREAM_LIFETIME_MS = 2 * 60 * 1000;
/** Nginx coupe après 60 s sans octet : un commentaire SSE toutes les 15 s. */
export const TRAFFIC_KEEPALIVE_MS = 15_000;
/** Flux ouverts en même temps sur UN exemplaire (une poignée d'administrateurs). */
export const TRAFFIC_MAX_STREAMS = 20;
/** Un lot pèse quelques kilo-octets : au-delà, ce n'est pas un des nôtres. */
export const TRAFFIC_MAX_MESSAGE_BYTES = 64 * 1024;
