import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { encodedAdditive } from '../../../render-kit/effects/particle-layer.ts';
import { effectsLevers } from './effects-params.ts';

test('the additive particles are summed as the original sums them: encoded, on by default (T-154)', () => {
  expect(effectsLevers.defaults.encodedAdditive).toBe(true);
  expect(encodedAdditive.value).toBe(1);
});

// The lever group names the file it lives in; a move that forgets it leaves the Inspector pointing nowhere (T-386 rule 8).
// spec: docs/architecture/levers.md
test('the effects lever group names a source file that exists', () => {
  const repo = join(import.meta.dir, '../../../../../..');

  expect(existsSync(join(repo, effectsLevers.source))).toBe(true);
});
