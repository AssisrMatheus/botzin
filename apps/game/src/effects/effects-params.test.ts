import { expect, test } from 'bun:test';

import { effectsLevers } from './effects-params.ts';
import { encodedAdditive } from './particle-layer.ts';

test('the additive particles are summed as the original sums them: encoded, on by default (T-154)', () => {
  expect(effectsLevers.defaults.encodedAdditive).toBe(true);
  expect(encodedAdditive.value).toBe(1);
});
