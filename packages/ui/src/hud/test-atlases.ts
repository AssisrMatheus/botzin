// spec: docs/specs/ui/testing.md#rendering-tests
// Test-only atlases for the HUD elements' tests: a manifest with every cell the elements ask for, and a data URL that
// is never fetched (the test DOM loads no images). No entry exports this file.
import type { HudAtlases } from '../lib/atlases.ts';

/** The general and weapons atlases with the cells the HUD names. */
export const TEST_ATLASES: HudAtlases = {
  general: {
    manifest: {
      cells: {
        angle: [0, 0, 7, 7],
        direction: [8, 0, 7, 7],
        'score-separator': [16, 0, 14, 14],
        stopwatch: [31, 0, 15, 17]
      },
      size: [64, 32]
    },
    url: 'data:image/png;base64,general'
  },
  weapons: {
    manifest: {
      cells: {
        'singlecannon-idle': [0, 0, 33, 27],
        'singlecannon-mounted': [34, 0, 33, 27]
      },
      size: [128, 32]
    },
    url: 'data:image/png;base64,weapons'
  }
};
