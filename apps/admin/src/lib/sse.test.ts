import { describe, expect, it } from 'vitest';
import { type SseMessage, sseParser } from './sse';

function feed(...chunks: string[]): SseMessage[] {
  const seen: SseMessage[] = [];
  const push = sseParser((message) => seen.push(message));
  for (const chunk of chunks) push(chunk);
  return seen;
}

describe('sseParser', () => {
  it('rend chaque évènement nommé et ses données', () => {
    expect(feed('event: ready\ndata: {"batchMs":250}\n\nevent: batch\ndata: {"n":1}\n\n')).toEqual([
      { event: 'ready', data: '{"batchMs":250}' },
      { event: 'batch', data: '{"n":1}' },
    ]);
  });

  it('recolle un évènement coupé entre deux morceaux, même au milieu d’une ligne', () => {
    expect(feed('event: ba', 'tch\ndata: {"n', '":2}\n', '\n')).toEqual([
      { event: 'batch', data: '{"n":2}' },
    ]);
  });

  it('ignore les commentaires (battements de cœur) et attend la ligne vide', () => {
    expect(feed(': ping\n\n', 'data: a\n')).toEqual([]);
  });

  it('joint les lignes `data` d’un même bloc, et lit les fins de ligne CRLF', () => {
    expect(feed('data: un\r\ndata: deux\r\n\r\n')).toEqual([
      { event: 'message', data: 'un\ndeux' },
    ]);
  });
});
