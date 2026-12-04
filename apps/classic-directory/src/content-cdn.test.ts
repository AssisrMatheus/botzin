import { describe, expect, test } from 'bun:test';

import cdn from './content-cdn.ts';
const game = 'https://botzin.assisr.com';
const path = 'https://assets.assisr.com/botzin/assets/2026-12-3-16.45.0/';
const contents = 'texture payload';
const calls: string[] = [];
const env = {
  BOTZIN_CONTENT_METADATA_TOKEN: 'test-token',
  CONTENT: {
    /** Read a deterministic object with the same range semantics as R2. */
    get(key: string, options?: { range: { length: number; offset: number } }) {
      calls.push('get ' + key);
      const range = options?.range;
      const body = new Blob([
        range
          ? contents.slice(range.offset, range.offset + range.length)
          : contents
      ]).stream();
      return Promise.resolve({ ...object, body, range });
    },
    /** Return metadata without fetching the payload. */
    head(key: string) {
      calls.push('head ' + key);
      return Promise.resolve(object);
    }
  },
  GAME_ORIGIN: game
};
const object = {
  httpEtag: '"v1"',
  size: contents.length,
  uploaded: new Date(0),
  /** Supply the metadata the workstation set during the upload. */
  writeHttpMetadata(headers: Headers) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  }
};
const writes: Promise<unknown>[] = [];
const ctx = {
  /** Tests use a synchronous in-memory cache. */
  waitUntil(work: Promise<unknown>) {
    writes.push(work);
  }
};

/** Mail clients send no Origin or Referer, so only the four hashed e-mail pictures are public. */
// spec: docs/specs/networking/accounts.md#password-reset
describe('public e-mail art', () => {
  const art = 'https://assets.assisr.com/botzin/email/0123456789abcdef/';
  test('serves each picture to a bare GET and HEAD', async () => {
    for (const name of ['logo', 'mascot', 'backdrop', 'steel']) {
      for (const method of ['GET', 'HEAD']) {
        const response = await cdn.fetch(
          new Request(art + name + '.png', { method }),
          env,
          ctx,
          edgeCache()
        );
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toContain('immutable');
      }
    }
  });
  test('refuses every other key without game headers', async () => {
    for (const [url, method] of [
      [art + 'other.png', 'GET'],
      [art + 'logo.png/extra', 'GET'],
      ['https://assets.assisr.com/botzin/email/xyz/logo.png', 'GET'],
      ['https://assets.assisr.com/botzin/email/0123456789abcdef/', 'GET'],
      [art + 'logo.png', 'OPTIONS'],
      [art + 'logo.png', 'PUT']
    ] as const) {
      const response = await cdn.fetch(new Request(url, { method }), env, ctx);
      expect(response.status).toBe(403);
    }
  });
});

/** Denial must precede both cache and bucket access, including for a cached texture. */
// spec: docs/specs/release/versions.md#serving
describe('private game content', () => {
  for (const headers of Array<HeadersInit>(
    {},
    { Origin: 'null' },
    { Origin: game + '.example' },
    { Referer: game + '.example/play', 'Sec-Fetch-Dest': 'image' },
    { Referer: game + '/en/game', 'Sec-Fetch-Dest': 'document' },
    { Origin: 'https://unrelated.test', Referer: game },
    { Origin: game, 'Sec-Fetch-Mode': 'navigate' },
    { Authorization: 'Bearer test-token' }
  )) {
    test(
      'rejects untrusted texture request ' + JSON.stringify(headers),
      async () => {
        const response = await cdn.fetch(
          new Request(path + 'image.ktx2', { headers }),
          env,
          ctx
        );
        expect(response.status).toBe(403);
        expect(response.headers.get('Cache-Control')).toContain('no-store');
        expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
      }
    );
  }
  test('accepts game CORS and game-origin browser image embeds', async () => {
    for (const headers of Array<HeadersInit>(
      { Origin: game },
      { Referer: game + '/en/game/', 'Sec-Fetch-Dest': 'image' },
      { Referer: game + '/en/game/', 'Sec-Fetch-Dest': 'audio' },
      { Referer: game + '/en/game/', 'Sec-Fetch-Dest': 'video' }
    )) {
      const response = await cdn.fetch(
        new Request(path + 'image.ktx2', {
          headers,
          method: 'OPTIONS'
        }),
        env,
        ctx
      );
      expect(response.status).toBe(204);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(game);
    }
  });
  test('limits publisher credentials to dated metadata and read methods', async () => {
    for (const [file, status] of [
      ['index.json', 405],
      ['anything.json', 403]
    ] as const) {
      const response = await cdn.fetch(
        new Request(path + file, {
          headers: { Authorization: 'Bearer test-token' },
          method: 'PUT'
        }),
        env,
        ctx
      );
      expect(response.status).toBe(status);
    }
  });
});

/** Store complete representations as the local edge would for a second request. */
const edgeCache = () => {
  const entries = new Map<string, Response>();
  return {
    /** Observe lookups and clone the cached stream for each reader. */
    match(request: RequestInfo | URL) {
      calls.push('cache match');
      return Promise.resolve(entries.get(new Request(request).url)?.clone());
    },
    /** Retain an independent response after the client starts reading. */
    put(request: RequestInfo | URL, response: Response) {
      entries.set(new Request(request).url, response);
      return Promise.resolve();
    }
  };
};

describe('private bucket delivery', () => {
  test('shares immutable bytes across authorized requests and refuses unauthorized cache hits', async () => {
    const cache = edgeCache();
    const file = path + 'image.ktx2';
    const first = await cdn.fetch(
      new Request(file, { headers: { Origin: game } }),
      env,
      ctx,
      cache
    );
    expect(await first.text()).toBe(contents);
    expect(first.headers.get('X-Botzin-Cache')).toBe('MISS');
    expect(first.headers.get('Access-Control-Allow-Origin')).toBe(game);
    await Promise.all(writes);
    const hit = await cdn.fetch(
      new Request(file, {
        headers: { Referer: game, 'Sec-Fetch-Dest': 'image' }
      }),
      env,
      ctx,
      cache
    );
    expect(hit.headers.get('X-Botzin-Cache')).toBe('HIT');
    expect(await hit.text()).toBe(contents);
    const reads = calls.length;
    const denied = await cdn.fetch(new Request(file), env, ctx, cache);
    expect(denied.status).toBe(403);
    expect(calls.length).toBe(reads);
  });

  test('uses R2 metadata for HEAD and conditional responses', async () => {
    const cache = edgeCache();
    for (const [tag, status] of [
      ['"different"', 200],
      ['W/"v1"', 304]
    ] as const) {
      const response = await cdn.fetch(
        new Request(path + 'image.ktx2', {
          headers: { 'If-None-Match': tag, Origin: game },
          method: 'HEAD'
        }),
        env,
        ctx,
        cache
      );
      expect(response.status).toBe(status);
      expect(response.body).toBeNull();
      expect(response.headers.get('ETag')).toBe('"v1"');
      expect(calls.at(-1)).toBe(
        'head botzin/assets/2026-12-3-16.45.0/image.ktx2'
      );
    }
  });

  test('reads only requested byte intervals and rejects unsatisfiable ranges', async () => {
    const cache = edgeCache();
    for (const [range, status, body, interval] of [
      ['2-5', 206, 'xtur', '2-5/15'],
      ['-4', 206, 'load', '11-14/15'],
      ['12-', 206, 'oad', '12-14/15'],
      ['99-', 416, '', '*/15']
    ] as const) {
      const response = await cdn.fetch(
        new Request(path + 'audio.ogg', {
          headers: {
            Range: 'bytes=' + range,
            Referer: game,
            'Sec-Fetch-Dest': 'audio'
          }
        }),
        env,
        ctx,
        cache
      );
      expect(response.status).toBe(status);
      expect(response.headers.get('Content-Range')).toBe('bytes ' + interval);
      expect(await response.text()).toBe(body);
    }
  });
  test('permits only four explicit publisher metadata routes', async () => {
    const stamp = '2026-12-3-16.45.0';
    for (const [suffix, status] of [
      ['assets/' + stamp + '/index.json', 200],
      ['sim/' + stamp + '/release.json', 200],
      ['offline/' + stamp + '/' + stamp + '.json', 200],
      ['bootstrap-clients.sha256', 200],
      ['assets/' + stamp + '/image.ktx2', 403],
      ['assets/next/index.json', 403],
      ['validation/content/hash.json', 403],
      ['sim/channels/stable.json', 403]
    ] as const) {
      const response = await cdn.fetch(
        new Request('https://assets.assisr.com/botzin/' + suffix, {
          headers: { Authorization: 'Bearer test-token' }
        }),
        env,
        ctx,
        edgeCache()
      );
      expect(response.status).toBe(status);
    }
  });
});
