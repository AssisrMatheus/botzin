// The one lever group L1 ships (ADR 0019 Decision 7): a test group over a plain object, so the registry, the panel and
// the console commands are exercised before any renderer group exists (L2-L5 add those). It tunes nothing in the game.
import { defineLevers } from '@botzin/levers/schema';

/** The test group: one lever of each kind the panel draws. */
export const testLevers = defineLevers(
  'test',
  {
    gain: [1, 0, 4, 0.25],
    mode: { options: ['linear', 'square'], value: 'linear' },
    muted: false,
    tint: { colour: '#336699' }
  },
  { source: 'apps/game/src/debug/test-levers.ts' }
);

/** Creates the test group's backing state, copied from the source defaults. */
export const createTestState = () => ({ ...testLevers.defaults });
