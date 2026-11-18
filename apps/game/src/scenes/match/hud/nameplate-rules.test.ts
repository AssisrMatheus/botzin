// The nameplates' cited world constant against the content the renderer reads (T-193's case, moved here by T-388: the
// render kit's tests do not import `scenes/`).
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { readMapEnvironment } from '../../../render-kit/world/map-environment.ts';
import { WORLD_1_VISIBLE_DISTANCE } from './nameplate-rules.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');

// spec: docs/specs/game/scenes/match.md#the-scene
test('world_1 reads its visible distance from the content as the plates cite it', () => {
  const environment = readMapEnvironment(
    JSON.parse(readFileSync(CONTENT, 'utf8')) as unknown,
    'world_1'
  );

  if (environment instanceof Error) throw environment;

  expect(environment.sky.visibleDistance).toBe(WORLD_1_VISIBLE_DISTANCE);
});
