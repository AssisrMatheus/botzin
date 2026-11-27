// The drone mounts read from the content (`data/drone-mounts.ts`), `script:base/server/player.cs:737-740`, `830-831`.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { DroneMount } from './drone-mounts.ts';

import { droneModelUrl, droneMountsOf } from './drone-mounts.ts';

/** Wraps a bot's drone mounts in a content pack. */
const packOf = (droneMounts: unknown) => ({
  bots: { Bot01Shape: { droneMounts } }
});

describe('droneModelUrl', () => {
  test('names the converted model of each generation', () => {
    expect(
      droneModelUrl('~/data/shapes/weapons/drones/repairdrone.dts')
    ).toMatch(/weapons\/drones\/repairdrone\.ktx2\.glb$/);
    expect(
      droneModelUrl('~/data/shapes/weapons/drones_g2/shielddrone.dts')
    ).toMatch(/weapons\/drones_g2\/shielddrone\.ktx2\.glb$/);
  });

  test('refuses a shape that is not a drone or tries to leave its folder', () => {
    expect(
      droneModelUrl('~/data/shapes/player/bot01/player.dts')
    ).toBeUndefined();
    expect(
      droneModelUrl('~/data/shapes/weapons/drones/../x/y.dts')
    ).toBeUndefined();
  });
});

describe('droneMountsOf', () => {
  test('reads the imported fixture: both slots, the first generation at one metre', () => {
    const fixture: unknown = JSON.parse(
      readFileSync(
        join(
          import.meta.dir,
          '../../../../../../packages/game-schema/fixtures/content.mvp.json'
        ),
        'utf8'
      )
    );
    const bots = Object.keys(
      (fixture as { bots: Record<string, unknown> }).bots
    );
    const mounts = droneMountsOf(fixture, bots[0] ?? '');

    expect(mounts.map((mount) => mount.slot)).toEqual([0, 1]);
    expect(mounts[0]?.offset[0]).toBeGreaterThan(0);
    expect(mounts[1]?.offset[0]).toBeLessThan(0);
  });

  test('keeps a valid mount and drops malformed ones and duplicate slots', () => {
    const good: DroneMount = {
      offset: [1, 0, 2],
      shape: '~/data/shapes/weapons/drones/repairdrone.dts',
      slot: 0
    };

    expect(
      droneMountsOf(
        packOf([
          good,
          { ...good, slot: 0 },
          { ...good, slot: 9 },
          { ...good, offset: [1, 2] },
          { ...good, shape: 'x.dts', slot: 1 },
          null
        ]),
        'Bot01Shape'
      )
    ).toEqual([good]);
  });

  test('gives none for an older pack, an unknown bot or no content', () => {
    expect(droneMountsOf({ bots: { Bot01Shape: {} } }, 'Bot01Shape')).toEqual(
      []
    );
    expect(droneMountsOf(packOf([]), 'Nobody')).toEqual([]);
    expect(droneMountsOf(undefined, 'Bot01Shape')).toEqual([]);
  });
});
