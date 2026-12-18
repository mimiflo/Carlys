/** Un évènement Server-Sent Events : son nom (`message` par défaut) et ses données. */
export interface SseMessage {
  event: string;
  data: string;
}

/**
 * Découpe un flux SSE au fil des morceaux reçus, comme `EventSource` — que la
 * console ne peut pas utiliser : il n'envoie pas d'en-tête `Authorization`.
 * Un bloc se termine par une ligne vide ; une ligne qui commence par `:` est
 * un commentaire (les battements de cœur du serveur).
 */
export function sseParser(onMessage: (message: SseMessage) => void): (chunk: string) => void {
  let buffer = '';
  return (chunk) => {
    buffer += chunk.replace(/\r\n?/g, '\n');
    let cut = buffer.indexOf('\n\n');
    while (cut >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line === '' || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
      }
      if (data.length > 0) onMessage({ event, data: data.join('\n') });
      cut = buffer.indexOf('\n\n');
    }
  };
}
