import { expect, test } from 'bun:test';

import { encodedAdditive } from '../../../render-kit/effects/particle-layer.ts';
import { effectsLevers } from './effects-params.ts';

test('the additive particles are summed as the original sums them: encoded, on by default (T-154)', () => {
  expect(effectsLevers.defaults.encodedAdditive).toBe(true);
  expect(encodedAdditive.value).toBe(1);
});
