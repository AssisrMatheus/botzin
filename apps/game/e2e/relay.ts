// T-085 and T-088: the configured relay plays a match; an untrusted relay link is refused before any socket opens.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createBrowser } from './browser.ts';
import { netChecks } from './net.ts';

/** Checks a crafted match link with a WebSocket constructor spy installed before page scripts run. */
const refusalCheck = async (url: string, launchArgs: string[]) => {
  const directory = await mkdtemp(join(tmpdir(), 'botzin-relay-check-'));
  const script = join(directory, 'socket-spy.js');
  await writeFile(
    script,
    `(() => {
    const Original = window.WebSocket;
    window.socketAttempts = [];
    window.WebSocket = class extends Original {
      constructor(url, protocols) {
        window.socketAttempts.push(String(url));
        super(url, protocols);
      }
    };
  })();`
  );
  const browser = createBrowser({
    launchArgs: [...launchArgs, '--init-script', script]
  });

  try {
    await browser.run([
      'open',
      `${url}?match&host&relay=${encodeURIComponent('wss://foreign.invalid/')}`
    ]);
    await browser.run(['wait', '--text', 'Relay URL is not allowed']);
    const observed = await browser.evaluate<{
      attempts: string[];
      visible: boolean;
    }>(`({
      attempts: window.socketAttempts,
      visible: [...document.querySelectorAll('*')].some((element) => element.textContent.includes('Relay URL is not allowed') && element.getClientRects().length > 0)
    })`);

    return {
      detail: JSON.stringify(observed),
      name: 'untrusted relay is visibly refused before a foreign socket attempt',
      ok:
        observed?.visible === true &&
        !observed.attempts.some(
          (attempt) => new URL(attempt).hostname === 'foreign.invalid'
        )
    };
  } finally {
    await browser.run(['close']).catch(() => undefined);
    await rm(directory, { force: true, recursive: true });
  }
};

/** Runs the match through the configured relay and checks refusal of an untrusted URL. */
export const relayChecks = async (
  url: string,
  launchArgs: string[],
  relayUrl: string
) => [
  ...(await netChecks(url, launchArgs, relayUrl)),
  await refusalCheck(url, launchArgs)
];
