// spec: docs/specs/ui/classic-menu.md#credits
import { expect, test } from 'bun:test';

import { creditsScroll } from './credits.ts';

test('a pass moves rowCount × 20 + 350 up, 80 s the first time and 50 s after', () => {
  expect(creditsScroll(117)).toEqual({
    distance: 2690,
    firstMs: 80_000,
    loopMs: 50_000
  });
});
