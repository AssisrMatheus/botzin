// The dev manifest read: a host with no `/__dev/` routes (a production build) reports every group missing, so the match
// stops at its boot with the reason instead of crashing (T-392, Q17).
// spec: docs/specs/game/shell.md#simulation-loop
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { devManifest } from './dev-assets.ts';

const realFetch = globalThis.fetch;

/** Replaces the page's `fetch` with one answering `respond`. */
const answer = (respond: () => Promise<Response> | Response) => {
  globalThis.fetch = (() =>
    Promise.resolve(respond())) as unknown as typeof fetch;
};

describe('the dev manifest', () => {
  beforeAll(() => undefined);
  afterAll(() => {
    globalThis.fetch = realFetch;
  });

  test('reads each group the server reports', async () => {
    answer(
      () =>
        new Response(
          JSON.stringify({
            environment: true,
            lightmaps: ['world_1', 3],
            match: true,
            terrain: false,
            weapons: true
          })
        )
    );
    expect(await devManifest()).toEqual({
      environment: true,
      lightmaps: ['world_1'],
      match: true,
      terrain: false,
      weapons: true
    });
  });

  test('reports every group missing for an HTTP error, a page that is not JSON, or a failed request', async () => {
    const none = {
      environment: false,
      lightmaps: [],
      match: false,
      terrain: false,
      weapons: false
    };

    answer(() => new Response('{"match":true}', { status: 404 }));
    expect(await devManifest()).toEqual(none);
    answer(() => new Response('<!doctype html>'));
    expect(await devManifest()).toEqual(none);
    answer(() => {
      throw new Error('offline');
    });
    expect(await devManifest()).toEqual(none);
  });
});
