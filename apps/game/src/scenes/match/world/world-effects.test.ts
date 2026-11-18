// T-110: world_1's sun flare read from the content equals the mission's cited constant (`world_1.mis:808`). The kit reads
// the flare (`readMapEnvironment`); the constant is the match's scenery data, so the pairing is checked on the match's side.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { readMapEnvironment } from '../../../render-kit/world/map-environment.ts';
import { WORLD_1_SUN_FLARE } from './world-effects.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');

// spec: docs/specs/game/scenes/match.md#the-scene
test('world_1 read from the content has the cited sun flare', () => {
  const environment = readMapEnvironment(
    JSON.parse(readFileSync(CONTENT, 'utf8')) as unknown,
    'world_1'
  );

  if (environment instanceof Error) throw environment;
  expect(environment.flare).toEqual(WORLD_1_SUN_FLARE);
});
