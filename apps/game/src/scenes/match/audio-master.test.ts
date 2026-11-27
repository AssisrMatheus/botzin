// The master volume is a factor of every sound's gain. The table's own master is 1, so a test with it alone cannot see a
// dropped factor: this one stands in a master of 0.5 for the table.
// spec: docs/specs/game/engine/audio.md#engine
import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test';

import {
  devicePreferences,
  writePreferences
} from '../../engine/device-preferences.ts';

const real = { ...(await import('./data/audio-table.ts')) };

void mock.module('./data/audio-table.ts', () => ({
  ...real,
  MASTER_VOLUME: 0.5
}));

const { soundOf } = await import('./audio.ts');

/** The original's mix, so the device's 25% fresh start does not scale the table's gains. */
const startingPreferences = devicePreferences();
beforeAll(() => {
  writePreferences({ master: 100, music: 60, sim: 100 });
});

afterAll(() => {
  writePreferences(startingPreferences);
  void mock.module('./data/audio-table.ts', () => real);
});

describe('soundOf with a master volume of 0.5', () => {
  test('the gain is volume times channel times master, for 2D and 3D, on both channels', () => {
    expect(
      soundOf({
        channel: 'music',
        cite: 'test',
        isLooping: true,
        positional: false,
        volume: 0.5
      }).volume
    ).toBeCloseTo(0.5 * 0.6 * 0.5, 12);
    expect(
      soundOf({
        channel: 'sim',
        cite: 'test',
        isLooping: false,
        maxDistance: 30,
        positional: true,
        referenceDistance: 10,
        volume: 0.8
      }).volume
    ).toBeCloseTo(0.8 * 1 * 0.5, 12);
  });
});
