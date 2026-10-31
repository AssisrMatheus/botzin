import { fileURLToPath } from 'node:url';

import { createRoomCredentials, formatRoomFragment } from '../src/room-url.ts';
// T-017 oracle: two headless Chromium processes open the same room URL, each running the shared transport
// contract through the `Transport` interface only, with the Trystero implementation (public Nostr relays).
// Usage: bun run e2e/run.ts [--count N] [--interval MS] [--browser PATH] [--wrong-secret]
// `--wrong-secret` is the negative check: one page presents a wrong secret and the two must never see each other.
import { createBrowser } from './browser.ts';

const TIMEOUT_BASE_MS = 90_000;
const POLL_MS = 500;
/** How long the negative check waits for a peer that must never appear. */
const NEGATIVE_WAIT_MS = 12_000;

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};

/** Runs the oracle and returns its detail lines plus the one-line verdict. */
const main = async () => {
  const count = Number(arg('count') ?? 1000);
  const interval = Number(arg('interval') ?? 2);
  const built = await Bun.build({
    entrypoints: [fileURLToPath(new URL('./page.ts', import.meta.url))],
    target: 'browser'
  });

  if (!built.success || built.outputs[0] === undefined) {
    return {
      detail: built.logs.map((log) => log.message).join('\n'),
      line: 'FAIL transport e2e: page bundle failed'
    };
  }

  const js = await built.outputs[0].text();
  const server = Bun.serve({
    /** Serves the page bundle and an HTML shell. */
    fetch: (request) =>
      new URL(request.url).pathname === '/page.js'
        ? new Response(js, { headers: { 'content-type': 'text/javascript' } })
        : new Response(
            '<!doctype html><script type="module" src="/page.js"></script>',
            { headers: { 'content-type': 'text/html' } }
          ),
    hostname: '127.0.0.1',
    port: 0
  });
  const wrongSecret = process.argv.includes('--wrong-secret');
  const fragment = formatRoomFragment(createRoomCredentials());
  /** Builds the room URL for one page; the fragment holds the credentials. */
  const urlFor = (index: number) =>
    `http://127.0.0.1:${String(server.port)}/?count=${String(count)}&interval=${String(interval)}${wrongSecret ? `&step-timeout=${String(NEGATIVE_WAIT_MS)}${index === 1 ? '&wrong-secret' : ''}` : ''}${fragment}`;
  const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
  const launchArgs = [
    '--args',
    '--disable-features=WebRtcHideLocalIpsWithMdns'
  ];
  if (executablePath !== undefined)
    launchArgs.push('--executable-path', executablePath);
  const browsers = [createBrowser(launchArgs), createBrowser(launchArgs)];
  let detail = '';
  let line = '';

  try {
    await Promise.all(
      browsers.map((browser, index) => browser.run(['open', urlFor(index)]))
    );
    const deadline = Date.now() + TIMEOUT_BASE_MS + count * interval * 2;
    /** Reads each page's published state. */
    const states = async () =>
      Promise.all(
        browsers.map((browser) =>
          browser.evaluate<Window['botzin']>('window.botzin')
        )
      );
    let current = await states();

    while (
      Date.now() < deadline &&
      !current.every((s) => s?.state !== 'running')
    ) {
      await Bun.sleep(POLL_MS);
      current = await states();
    }

    detail = current
      .map((s) => s?.text ?? s?.error ?? `state=${s?.state ?? 'none'}`)
      .join('\n');

    const results = current.map((s) => s?.result);

    if (wrongSecret) {
      const neverJoined =
        results.length === 2 &&
        results.every((r) =>
          r?.checks.some((c) => c.name === 'peer joined' && !c.pass)
        );

      return {
        detail,
        line: `${neverJoined ? 'PASS' : 'FAIL'} transport e2e wrong secret: peers with different secrets never join (trystero/nostr, 2 headless chromium)`
      };
    }

    const initiator = results.find((r) => r?.role === 'initiator');
    const pass =
      results.length === 2 &&
      results.every((r) => r?.ok === true) &&
      initiator !== undefined;

    if (!pass) {
      return {
        detail,
        line: `FAIL transport e2e (trystero/nostr, 2 headless chromium): ${
          detail
            .split('\n')
            .filter((l) => l.includes('FAIL') || l.includes('timeout'))
            .join('; ') || 'did not finish'
        }`
      };
    }

    const u = initiator.metrics.unreliable;
    const r = initiator.metrics.reliable;
    /** Formats a fraction as a percentage. */
    const pct = (x?: number) => `${((x ?? 0) * 100).toFixed(2)}%`;
    /** Formats a possibly missing count. */
    const num = (x?: number) => String(x ?? 0);
    /** Formats milliseconds. */
    const ms = (x?: number) => (x ?? 0).toFixed(2);

    line = `PASS transport e2e (trystero/nostr, 2 headless chromium, one room URL): unreliable sent=${num(u?.sent)} echoed=${num(u?.echoed)} loss(rt)=${pct(u?.loss)} loss(a->b)=${pct(u?.oneWayLoss)} rtt_ms p50=${ms(u?.rtt.p50)} p95=${ms(u?.rtt.p95)} max=${ms(u?.rtt.max)}; reliable sent=${num(r?.sent)} echoed=${num(r?.echoed)} loss=${pct(r?.loss)} rtt_ms p50=${ms(r?.rtt.p50)} p95=${ms(r?.rtt.p95)} max=${ms(r?.rtt.max)}`;

    return { detail, line };
  } catch (error: unknown) {
    return {
      detail,
      line: `FAIL transport e2e: ${error instanceof Error ? error.message : String(error)}`
    };
  } finally {
    await Promise.all(browsers.map((browser) => browser.run(['close'])));
    await server.stop();
  }
};

const { detail, line } = await main();

console.log(line);
console.log(detail);
process.exit(line.startsWith('PASS') ? 0 : 1);
