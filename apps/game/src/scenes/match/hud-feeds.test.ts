import { createMemoryHub } from '@botzin/transport/memory';
import { expect, test } from 'bun:test';

import { aimTargetShare, crosshairFeed, laggingFeed } from './hud-feeds.ts';
import { createNetLink } from './net/net-link.ts';

test('the lag icon shows past 400 ms since the last packet and never for a local match', () => {
  expect(laggingFeed(false, 401)).toBe(true);
  expect(laggingFeed(false, 400)).toBe(false);
  expect(laggingFeed(true, 5000)).toBe(false);
  expect(laggingFeed(false, null)).toBe(false);
});

test('the crosshair feed carries first person, the T mode and the aimed health share', () => {
  expect(crosshairFeed(true, 1, 0.5)).toEqual({
    firstPerson: true,
    mode: 1,
    targetHealth: 0.5
  });
});

test('the aim ray hits the nearest bot box, and terrain in front of it gives no bar', () => {
  const box = [1, 1, 2] as const;
  const near = { box, position: [0, 10, 0] as const, share: 0.75, yaw: 0 };
  const far = { box, position: [0, 20, 0] as const, share: 0.25, yaw: 0 };
  const side = { box, position: [10, 10, 0] as const, share: 1, yaw: 0 };
  /** A ray cast that meets no terrain. */
  const clear = () => -1;

  expect(
    aimTargetShare([0, 0, 1], [0, 1, 0], 100, [far, near, side], clear)
  ).toBe(0.75);
  expect(aimTargetShare([0, 0, 1], [0, -1, 0], 100, [near], clear)).toBeNull();
  expect(aimTargetShare([0, 0, 1], [0, 1, 0], 5, [near], clear)).toBeNull();
  // Terrain at a tenth of the 100-unit ray (distance 10 less the bot's 9.5 front face: terrain is first at 5).
  expect(
    aimTargetShare([0, 0, 1], [0, 1, 0], 100, [near], () => 0.05)
  ).toBeNull();
  expect(aimTargetShare([0, 0, 1], [0, 1, 0], 100, [near], () => 0.2)).toBe(
    0.75
  );
});

test('the net link reports the age of the opponent last packet on either channel', async () => {
  const hub = createMemoryHub();
  let clock = 0;
  const link = createNetLink({
    /** Supplies now to the match layer. */
    now: () => clock,
    /** Unused. */
    onFailure: () => undefined,
    /** Unused. */
    onJoin: () => undefined,
    /** Unused. */
    onLeave: () => undefined,
    /** Unused. */
    onMessage: () => undefined,
    transport: hub.join('a')
  });

  expect(link.sinceLastReceivedMs()).toBeNull();

  const peer = hub.join('b');

  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  clock = 450;
  expect(link.sinceLastReceivedMs()).toBe(450);
  peer.send('a', 'reliable', new Uint8Array([1]));
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  expect(link.sinceLastReceivedMs()).toBe(0);
  await link.dispose();
});
