import { describe, expect, test } from 'bun:test';

import { createFetchQueue, isAbortError } from './fetch-queue.ts';

/** A fake network: each URL answers from a script of responses; requests can be held until released. */
const fakeNetwork = () => {
  const calls: string[] = [];
  const scripts = new Map<string, (() => Promise<Response>)[]>();
  const held: (() => void)[] = [];
  let holding = false;

  /** The fake `fetch`. */
  const fetch = (
    url: string,
    init: { signal: AbortSignal }
  ): Promise<Response> => {
    calls.push(url);

    const next =
      scripts.get(url)?.shift() ??
      (() => Promise.resolve(new Response('missing', { status: 404 })));

    if (!holding) return next();

    return new Promise<Response>((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        reject(new DOMException('aborted', 'AbortError'));
      });
      held.push(() => {
        next().then(resolve, reject);
      });
    });
  };

  return {
    calls,
    fetch,
    /** Holds every later request until `release`. */
    hold: () => {
      holding = true;
    },
    /** Releases held requests in arrival order. */
    release: () => {
      holding = false;

      for (const resume of held.splice(0)) resume();
    },
    /** Queues responses for `url`. */
    script: (url: string, ...responses: (() => Promise<Response>)[]) => {
      scripts.set(url, [...(scripts.get(url) ?? []), ...responses]);
    }
  };
};

/** Lets every pending promise callback run. */
const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** A response with `text` as its body. */
const ok = (text: string) => () => Promise.resolve(new Response(text));

/** A response with `status`. */
const status = (code: number) => () =>
  Promise.resolve(new Response('x', { status: code }));

/** A network error, as `fetch` rejects with. */
const networkError = () => () => Promise.reject(new TypeError('network down'));

/** The error a promise rejects with, or undefined when it resolves. */
const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error
  );

// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
describe('createFetchQueue', () => {
  test('de-duplicates requests in flight for one URL', async () => {
    const network = fakeNetwork();
    const queue = createFetchQueue({ fetch: network.fetch });

    network.script('a', ok('abc'));

    const [first, second] = await Promise.all([
      queue.fetchBytes('a', { priority: 'high' }),
      queue.fetchBytes('a', { priority: 'low' })
    ]);

    expect(network.calls).toEqual(['a']);
    expect(new TextDecoder().decode(first)).toBe('abc');
    expect(second).toBe(first);
  });

  test('starts high before low when capacity frees', async () => {
    const network = fakeNetwork();
    const queue = createFetchQueue({ concurrency: 1, fetch: network.fetch });

    network.script('busy', ok('1'));
    network.script('low', ok('2'));
    network.script('high', ok('3'));
    network.hold();

    const busy = queue.fetchBytes('busy', { priority: 'low' });
    const low = queue.fetchBytes('low', { priority: 'low' });
    const high = queue.fetchBytes('high', { priority: 'high' });

    network.release();
    await Promise.all([busy, low, high]);

    expect(network.calls).toEqual(['busy', 'high', 'low']);
  });

  test('retries a transient failure once, and only once', async () => {
    const network = fakeNetwork();
    const queue = createFetchQueue({ fetch: network.fetch });

    network.script('5xx', status(503), ok('fine'));
    network.script('net', networkError(), ok('fine'));
    network.script('twice', status(500), status(502), ok('never'));

    expect(
      new TextDecoder().decode(
        await queue.fetchBytes('5xx', { priority: 'high' })
      )
    ).toBe('fine');
    expect(
      new TextDecoder().decode(
        await queue.fetchBytes('net', { priority: 'high' })
      )
    ).toBe('fine');
    expect(
      String(await failureOf(queue.fetchBytes('twice', { priority: 'high' })))
    ).toContain('HTTP 502');
    expect(network.calls.filter((url) => url === 'twice')).toHaveLength(2);
  });

  test('never retries a 4xx', async () => {
    const network = fakeNetwork();
    const queue = createFetchQueue({ fetch: network.fetch });

    network.script('gone', status(404), ok('never'));

    expect(
      String(await failureOf(queue.fetchBytes('gone', { priority: 'high' })))
    ).toContain('HTTP 404');
    expect(network.calls).toEqual(['gone']);
  });

  test('an aborted request never retries', async () => {
    const network = fakeNetwork();
    const queue = createFetchQueue({ fetch: network.fetch });
    const controller = new AbortController();

    network.script('slow', networkError(), ok('never'));
    network.hold();

    const request = queue.fetchBytes('slow', {
      priority: 'high',
      signal: controller.signal
    });

    await settle();
    expect(network.calls).toEqual(['slow']);
    controller.abort();
    network.release();

    expect(await request.catch((error: unknown) => isAbortError(error))).toBe(
      true
    );
    await settle();
    expect(network.calls).toEqual(['slow']);
    expect(queue.inFlight()).toBe(0);
  });

  test('one caller aborting leaves the shared request to the others; the last one aborts it', async () => {
    const network = fakeNetwork();
    const queue = createFetchQueue({ fetch: network.fetch });
    const first = new AbortController();
    const second = new AbortController();

    network.script('shared', ok('data'));
    network.hold();

    const a = queue.fetchBytes('shared', {
      priority: 'high',
      signal: first.signal
    });
    const b = queue.fetchBytes('shared', {
      priority: 'high',
      signal: second.signal
    });

    first.abort();
    network.release();

    expect(await a.catch((error: unknown) => isAbortError(error))).toBe(true);
    expect(new TextDecoder().decode(await b)).toBe('data');

    const third = new AbortController();

    network.script('lonely', ok('data'));
    network.hold();

    const c = queue.fetchBytes('lonely', {
      priority: 'high',
      signal: third.signal
    });

    third.abort();

    expect(await c.catch((error: unknown) => isAbortError(error))).toBe(true);
    network.release();
    await settle();
    expect(queue.inFlight()).toBe(0);
  });

  test('an aborted request still queued settles and frees its slot', async () => {
    const network = fakeNetwork();
    const queue = createFetchQueue({ concurrency: 1, fetch: network.fetch });
    const controller = new AbortController();

    network.script('busy', ok('1'));
    network.script('queued', ok('2'));
    network.hold();

    const busy = queue.fetchBytes('busy', { priority: 'high' });
    const queued = queue.fetchBytes('queued', {
      priority: 'low',
      signal: controller.signal
    });

    controller.abort();

    expect(await queued.catch((error: unknown) => isAbortError(error))).toBe(
      true
    );
    network.release();
    await busy;
    expect(network.calls).toEqual(['busy']);
    expect(queue.inFlight()).toBe(0);
  });

  test('checks the size as the file arrives', async () => {
    const network = fakeNetwork();
    const queue = createFetchQueue({ fetch: network.fetch });
    const chunks: number[] = [];

    network.script('long', ok('123456'));
    network.script('short', ok('12'));
    network.script('exact', ok('1234'));

    expect(
      String(
        await failureOf(
          queue.fetchBytes('long', { expectedBytes: 4, priority: 'high' })
        )
      )
    ).toContain('expected 4');
    expect(
      String(
        await failureOf(
          queue.fetchBytes('short', { expectedBytes: 4, priority: 'high' })
        )
      )
    ).toContain('expected 4');

    const bytes = await queue.fetchBytes('exact', {
      expectedBytes: 4,
      /** Records each chunk size. */
      onProgress: (delta) => chunks.push(delta),
      priority: 'high'
    });

    expect(bytes.byteLength).toBe(4);
    expect(chunks.reduce((sum, delta) => sum + delta, 0)).toBe(4);
  });

  test('a caller arriving after the last one aborted starts a fresh request, never joins the aborted one', async () => {
    const network = fakeNetwork();
    const queue = createFetchQueue({ fetch: network.fetch });
    const first = new AbortController();

    network.script('map', ok('old'), ok('new'));
    network.hold();

    const aborted = queue.fetchBytes('map', {
      priority: 'high',
      signal: first.signal
    });

    await settle();
    first.abort();

    const rejoined = queue.fetchBytes('map', { priority: 'high' });

    network.release();

    expect(await aborted.catch((error: unknown) => isAbortError(error))).toBe(
      true
    );
    expect(new TextDecoder().decode(await rejoined)).toBe('new');
    expect(network.calls).toEqual(['map', 'map']);
  });
});
