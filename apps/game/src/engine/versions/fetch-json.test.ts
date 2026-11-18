import { describe, expect, test } from 'bun:test';

import { type Fetcher, fetchJson } from './fetch-json.ts';

/** A fetcher answering every request with `status` and `body`, keeping the requests it saw. */
const answering = (status: number, body: string) => {
  const seen: { init: RequestInit; url: string }[] = [];
  /** Answers one request and keeps it. */
  const fetcher: Fetcher = (url, init) => {
    seen.push({ init, url });

    return Promise.resolve(new Response(body, { status }));
  };

  return { fetcher, seen };
};

/** What a read rejected with, or `'resolved'`. */
const failure = (read: Promise<unknown>) =>
  read.then(
    () => 'resolved',
    (error: unknown) =>
      error instanceof Error ? error.message : 'not an Error'
  );

// spec: docs/specs/release/versions.md#serving
describe('reading a release document', () => {
  test('asks past the HTTP cache, once, for the URL it was given, and returns the parsed JSON', async () => {
    const server = answering(
      200,
      '{"clients":["2026-11-17-22.5.0"],"format":1}'
    );

    expect(await fetchJson('/client/releases.json', server.fetcher)).toEqual({
      clients: ['2026-11-17-22.5.0'],
      format: 1
    });
    expect(server.seen).toEqual([
      { init: { cache: 'no-cache' }, url: '/client/releases.json' }
    ]);
  });

  test('an HTTP error rejects, naming the URL and the status, even with a JSON body', async () => {
    for (const status of [404, 500]) {
      const server = answering(status, '{"clients":[],"format":1}');

      expect(
        await failure(fetchJson('/assets/x/index.json', server.fetcher))
      ).toBe(`/assets/x/index.json: HTTP ${String(status)}`);
    }
  });

  test('a body that is not JSON rejects', async () => {
    expect(
      await failure(
        fetchJson('/client.json', answering(200, 'not json').fetcher)
      )
    ).not.toBe('resolved');
  });
});
