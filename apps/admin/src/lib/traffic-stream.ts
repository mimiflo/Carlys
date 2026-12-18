import { type TrafficBatch, trafficBatchSchema } from '@carlys/api-contracts';
import { apiUrl } from './api-transport';
import { sseParser } from './sse';

/**
 * `connecting` : première connexion ; `live` : le serveur a dit `ready` ;
 * `reconnecting` : coupure, nouvel essai sous peu ; `forbidden` (403),
 * `disabled` (404, flux coupé sur cet environnement) et `expired` (401) sont
 * définitifs : rien ne sert de réessayer.
 */
export type TrafficStreamStatus =
  'connecting' | 'live' | 'reconnecting' | 'forbidden' | 'disabled' | 'expired';

export interface TrafficStreamOptions {
  token: () => string | null;
  onBatch: (batch: TrafficBatch) => void;
  onStatus: (status: TrafficStreamStatus) => void;
  /** La session a expiré (401) : le client l'oublie, la coquille renvoie vers la connexion. */
  onExpired: () => void;
  /** Attente entre deux essais (remplaçable par les tests). */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const MAX_BACKOFF_MS = 15_000;
/**
 * Un flux qui se ferme moins de cinq secondes après `ready` n'a pas vécu ses
 * deux minutes : un relais en panne ou un exemplaire qui s'arrête. On attend
 * avant de revenir, plutôt que de boucler contre lui.
 */
const SHORT_STREAM_MS = 5_000;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Ouvre le flux en direct (`GET /admin/traffic/stream`, ADR 0018) et le garde
 * ouvert : le serveur le ferme toutes les deux minutes, la console se
 * reconnecte aussitôt avec son jeton du moment ; une coupure réessaie après
 * 1 s, 2 s, 4 s… jusqu'à 15 s. Rend la fonction qui ferme tout.
 */
export function openTrafficStream(options: TrafficStreamOptions): () => void {
  const aborter = new AbortController();
  void run(options, aborter.signal);
  return () => aborter.abort();
}

async function run(options: TrafficStreamOptions, signal: AbortSignal): Promise<void> {
  const wait = options.wait ?? sleep;
  let failures = 0;
  options.onStatus('connecting');
  while (!signal.aborted) {
    const token = options.token();
    if (token === null) {
      options.onStatus('expired');
      return;
    }
    try {
      const response = await fetch(apiUrl('/admin/traffic/stream'), {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
        cache: 'no-store',
        signal,
      });
      if (response.status === 401) {
        options.onExpired();
        options.onStatus('expired');
        return;
      }
      if (response.status === 403 || response.status === 404) {
        options.onStatus(response.status === 403 ? 'forbidden' : 'disabled');
        return;
      }
      if (!response.ok || response.body === null) {
        throw new Error(`Flux en direct : HTTP ${response.status}`);
      }
      const readyAt = await consume(response.body, options);
      // Fermé avant `ready`, ou juste après : une panne, pas la fin normale du flux.
      if (readyAt === null || Date.now() - readyAt < SHORT_STREAM_MS) {
        throw new Error('Flux en direct fermé trop tôt');
      }
      failures = 0;
    } catch (error) {
      if (signal.aborted) return;
      failures += 1;
      console.warn('Flux en direct interrompu, nouvel essai', error);
      options.onStatus('reconnecting');
      await wait(Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (failures - 1)), signal);
    }
  }
}

/**
 * Lit le flux jusqu'à sa fin ; rend l'instant de `ready`, ou `null` si le
 * serveur ne l'a jamais dit. Le lecteur est toujours annulé en sortant : une
 * erreur ne laisse pas la réponse ouverte côté serveur, où elle compterait
 * parmi les flux permis.
 */
async function consume(
  body: ReadableStream<Uint8Array>,
  options: TrafficStreamOptions,
): Promise<number | null> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let readyAt: number | null = null;
  const feed = sseParser(({ event, data }) => {
    if (event === 'ready') {
      readyAt = Date.now();
      options.onStatus('live');
      return;
    }
    if (event !== 'batch') return;
    const batch = trafficBatchSchema.safeParse(parseJson(data));
    if (batch.success) options.onBatch(batch.data);
    else console.warn('Flux en direct : lot illisible ignoré');
  });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return readyAt;
      feed(decoder.decode(value, { stream: true }));
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
