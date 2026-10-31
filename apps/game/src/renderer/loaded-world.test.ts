import { expect, test } from 'bun:test';

import { createBrowser } from '../../e2e/browser.ts';
import { materialChecks } from '../../e2e/materials.ts';

test('loaded world_1 and a live projectile use only node materials with TSL colour graphs, sky and river included', async () => {
  const socket = Bun.serve({
    /** Reserves a port until the dev server starts. */
    fetch: () => new Response(),
    port: 0
  });
  const port = socket.port;
  void socket.stop(true);
  const server = Bun.spawn(
    [
      'bun',
      'run',
      'dev',
      '--host',
      '127.0.0.1',
      '--ignore-lock',
      '--port',
      String(port)
    ],
    {
      env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
      stderr: 'ignore',
      stdout: 'ignore'
    }
  );
  const browser = createBrowser();
  const url = `http://127.0.0.1:${String(port)}/`;
  try {
    const deadline = Date.now() + 60_000;
    let ready = false;
    while (Date.now() < deadline && !ready) {
      try {
        ready = (await fetch(url)).ok;
      } catch {
        await Bun.sleep(150);
      }
    }
    expect(ready).toBe(true);
    const checks = await materialChecks(browser, url);
    expect(checks.length).toBeGreaterThan(0);
    // Every check must pass; the failing ones are named in the diff.
    expect(checks.filter((check) => !check.ok)).toEqual([]);

    // T-087: the sky (box and fog bans) and the river exist in the loaded world, each as a node material.
    for (const owner of ['sky:box', 'sky:bans', 'water:River']) {
      expect(
        checks.some(
          (check) => check.ok && check.name.includes(`${owner} exists`)
        )
      ).toBe(true);
    }
  } finally {
    await browser.run(['close']);
    server.kill();
  }
}, 120_000);
